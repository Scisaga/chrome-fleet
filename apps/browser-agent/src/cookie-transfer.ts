import { z } from 'zod';
import {
  AgentError,
  CookieSchema,
  domainMatches,
  parseCookies,
  type Cookie,
  type FenceGate,
} from './model.js';
import type { Binding, Extension } from './extension.js';

export const Filter = z.object({
  domains: z
    .array(
      z
        .string()
        .min(1)
        .max(253)
        .regex(/^\.?[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/i),
    )
    .max(100)
    .optional(),
  urls: z
    .array(
      z
        .string()
        .url()
        .max(8000)
        .refine((s) => /^https?:\/\//i.test(s)),
    )
    .max(100)
    .optional(),
});
type Filter = z.infer<typeof Filter>;
export const ImportSchema = z
  .object({
    fencingToken: z.number().int().positive(),
    document: z.unknown(),
    mode: z.enum(['merge', 'replace', 'replace_domains']).default('merge'),
    domains: Filter.shape.domains,
    dryRun: z.boolean().default(false),
  })
  .strict();
export type CookieImport = z.infer<typeof ImportSchema>;
export function cookieKey(c: Cookie) {
  return JSON.stringify([
    c.domain,
    c.path,
    c.name,
    c.partitionKey,
    c.partitionKey ? (c._crHasCrossSiteAncestor ?? true) : undefined,
  ]);
}
// Match the historical browser context's URL filtering, including the path
// prefix and secure-localhost exceptions. This differs from cookies.get({url}).
export function filterCookies(cookies: Cookie[], filter: Filter) {
  const urls = filter.urls?.map((s) => new URL(s)) ?? [];
  return cookies.filter(
    (cookie) =>
      (!filter.domains || domainMatches(cookie.domain, filter.domains)) &&
      (!urls.length ||
        urls.some((url) => {
          const local = /^(?:127\.\d+\.\d+\.\d+|\[::1\]|(?:.*\.)?localhost)$/.test(url.hostname);
          return (
            domainMatches(url.hostname, [cookie.domain]) &&
            url.pathname.startsWith(cookie.path) &&
            (!cookie.secure || local || url.protocol === 'https:')
          );
        })),
  );
}
export function cookieDocument(cookies: Cookie[]) {
  return {
    document: { format: 'chrome-fleet.cookies', version: 1, exportedAt: new Date().toISOString(), cookies },
    count: cookies.length,
    scope: 'cookies_only',
  };
}
const NativeCookie = z.object({
  name: z.string(),
  value: z.string(),
  domain: z.string(),
  hostOnly: z.boolean(),
  path: z.string(),
  session: z.boolean(),
  expirationDate: z.number().optional(),
  secure: z.boolean(),
  httpOnly: z.boolean(),
  sameSite: z.enum(['lax', 'strict', 'unspecified', 'no_restriction']),
  partitionKey: z.object({ topLevelSite: z.string().url(), hasCrossSiteAncestor: z.boolean() }).optional(),
});
export function normalizeNative(raw: unknown): Cookie {
  const c = NativeCookie.parse(raw);
  return CookieSchema.parse({
    name: c.name,
    value: c.value,
    domain: (c.hostOnly ? '' : '.') + c.domain.replace(/^\./, ''),
    path: c.path,
    expires: c.session ? -1 : (c.expirationDate ?? null),
    httpOnly: c.httpOnly,
    secure: c.secure,
    sameSite: c.sameSite === 'no_restriction' ? 'None' : c.sameSite === 'strict' ? 'Strict' : 'Lax',
    partitionKey: c.partitionKey?.topLevelSite,
    _crHasCrossSiteAncestor: c.partitionKey?.hasCrossSiteAncestor,
  });
}
export function nativeStore(ext: Extension, binding: Binding, scope: string[]) {
  return {
    async read(filter: Filter) {
      const result = await ext.call<{ cookies: unknown[] }>(binding, 'cookies.read', { scope, filter });
      if (!Array.isArray(result.cookies) || result.cookies.length > 10000)
        throw new AgentError('COOKIE_READ_INCOMPLETE', '无法完整读取 Cookie', 409);
      return filterCookies(result.cookies.map(normalizeNative), filter);
    },
    async write(cookie: Cookie, remove: boolean) {
      const result = await ext.call<{ cookie?: unknown }>(binding, 'cookies.write', {
        scope,
        cookie,
        remove,
      });
      if (!remove) {
        const saved = normalizeNative(result.cookie);
        if (cookieKey(saved) !== cookieKey(cookie) || cookie.value !== saved.value)
          throw new AgentError('COOKIE_WRITE_FAILED', '写入后核对 Cookie 失败', 409);
      }
    },
  };
}
export interface CookieStore {
  read(filter: Filter): Promise<Cookie[]>;
  write(cookie: Cookie, remove: boolean): Promise<void>;
}
export async function importCookies(body: CookieImport, store: CookieStore, gate: FenceGate) {
  const cookies = parseCookies(body.document);
  const replace = body.mode !== 'merge';
  if (replace && !body.domains?.length) throw new AgentError('DOMAINS_REQUIRED', '替换必须指定域名');
  if (body.domains && cookies.some((c) => !domainMatches(c.domain, body.domains!)))
    throw new AgentError('COOKIE_SCOPE_MISMATCH', 'Cookie 超出所选域名范围');
  const domains = body.domains ?? [...new Set(cookies.map((c) => c.domain))];
  const before = domains.length ? await store.read({ domains }) : [];
  if (body.dryRun)
    return { valid: true, count: cookies.length, dryRun: true, loginStatus: 'unknown', unsupported: [] };
  const previous = new Map(before.map((c) => [cookieKey(c), c]));
  const touched = new Map<string, Cookie>();
  const verify = async (expected: Map<string, Cookie>) => {
    const current = new Map((await store.read({ domains })).map((c) => [cookieKey(c), c]));
    for (const key of touched.keys()) {
      const actual = current.get(key),
        wanted = expected.get(key);
      if (!wanted && !actual) continue;
      if (
        !actual ||
        !wanted ||
        actual.value !== wanted.value ||
        actual.httpOnly !== wanted.httpOnly ||
        actual.secure !== wanted.secure ||
        actual.sameSite !== wanted.sameSite ||
        (actual.expires === -1) !== (wanted.expires === -1)
      )
        throw new AgentError('COOKIE_WRITE_FAILED', 'Cookie 写入后核验失败', 409);
    }
  };
  const results = cookies.map((_c, index) => ({ index, status: 'not_attempted' }));
  let failedIndex: number | undefined;
  const write = async (cookie: Cookie, remove: boolean) => {
    gate.assert(body.fencingToken);
    touched.set(cookieKey(cookie), cookie);
    await store.write(cookie, remove);
    gate.assert(body.fencingToken);
  };
  try {
    if (replace) for (const old of before) await write(old, true);
    for (const [index, cookie] of cookies.entries()) {
      failedIndex = index;
      await write(cookie, false);
      results[index]!.status = 'imported';
    }
    if (touched.size) await verify(new Map(cookies.map((c) => [cookieKey(c), c])));
    gate.assert(body.fencingToken);
    return {
      imported: cookies.length,
      results,
      loginStatus: 'unknown',
      message: 'Cookie 写入成功，请在桌面自行确认登录情况',
      unsupported: [],
    };
  } catch (error) {
    if (failedIndex !== undefined) results[failedIndex]!.status = 'failed';
    let rollbackSucceeded = !(
      error instanceof AgentError && ['EXTENSION_INTERRUPTED', 'AGENT_CONNECTION_LOST'].includes(error.code)
    );
    // Never replay a write whose completion is unknown, or clear unrelated sites.
    if (rollbackSucceeded) {
      for (const [key, c] of [...touched].reverse()) {
        try {
          await store.write(previous.get(key) ?? c, !previous.has(key));
        } catch {
          rollbackSucceeded = false;
        }
      }
      if (rollbackSucceeded)
        try {
          await verify(previous);
        } catch {
          rollbackSucceeded = false;
        }
    }
    throw new AgentError(
      'COOKIE_IMPORT_FAILED',
      rollbackSucceeded ? 'Cookie 导入失败，已恢复导入前状态' : '无法确认 Cookie 写入结果，请人工核对',
      409,
      {
        cause: error instanceof AgentError ? error.code : 'COOKIE_INVALID',
        results,
        failedIndex,
        appliedCount: results.filter((r) => r.status === 'imported').length,
        rollbackSucceeded,
        outcomeUnknown: !rollbackSucceeded,
      },
    );
  }
}
