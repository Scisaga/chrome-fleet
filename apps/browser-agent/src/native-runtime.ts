import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AgentError, FenceGate, StepSchema } from './model.js';
import { Extension } from './extension.js';
import { Filter, ImportSchema, cookieDocument, importCookies, nativeStore } from './cookie-transfer.js';

export const RuntimeRequest = z.object({
  fencingToken: z.number().int().positive(),
  task: z.string().regex(/^[\w-]{1,128}$/),
});
const scope = z
  .array(
    z
      .string()
      .regex(/^(?:\*|\.?[a-z0-9_-]+(?:\.[a-z0-9_-]+)*)$/i)
      .max(253),
  )
  .min(1)
  .max(100);
export function binding(body: z.infer<typeof RuntimeRequest>) {
  return { task: body.task, fence: body.fencingToken };
}
type Tab = { id: number; windowId: number; url: string; title: string; active: boolean };
export function installNativeRuntime(
  app: FastifyInstance,
  gate: FenceGate,
  ext: Extension,
  guardUrl: (url: string) => Promise<void>,
) {
  const prefix = 'page_' + randomBytes(12).toString('hex') + '_';
  const page = ({ id, ...metadata }: Tab) => ({ pageId: prefix + id, ...metadata });
  app.addHook('onClose', async () => ext.close());
  app.post('/cancel', async (req) => {
    const { fencingToken } = RuntimeRequest.pick({ fencingToken: true }).parse(req.body);
    gate.cancel(fencingToken);
    return { cancelRequested: true, busy: gate.busy };
  });
  app.post('/cookies/export', async (req) => {
    const {
      task,
      fencingToken,
      scope: allowed,
      ...filter
    } = RuntimeRequest.merge(Filter).extend({ scope }).strict().parse(req.body);
    return gate.run(fencingToken, async () => {
      const cookies = await nativeStore(ext, { task, fence: fencingToken }, allowed).read(filter);
      gate.assert(fencingToken);
      return cookieDocument(cookies);
    });
  });
  app.post('/cookies/import', async (req) => {
    const body = RuntimeRequest.merge(ImportSchema).extend({ scope }).strict().parse(req.body);
    return gate.run(body.fencingToken, () =>
      importCookies(body, nativeStore(ext, binding(body), body.scope), gate),
    );
  });
  app.post('/execute', async (req) => {
    const body = RuntimeRequest.extend({
      steps: z.array(StepSchema).length(1),
      timeoutMs: z.number().int().positive().max(900000),
    })
      .strict()
      .parse(req.body);
    const step = body.steps[0]!,
      { action, url } = step;
    if (!['pages', 'newPage', 'switchPage', 'closePage', 'goto'].includes(action))
      throw new AgentError('VNC_MODE_UNSUPPORTED', '此步骤需要自动化兼容模式', 409);
    const requested = step.pageId ?? (action === 'switchPage' ? step.value : undefined);
    if (
      (['closePage', 'switchPage'].includes(action) && !requested) ||
      (requested !== undefined &&
        (!requested.startsWith(prefix) || !/^\d+$/.test(requested.slice(prefix.length))))
    )
      throw new AgentError('PAGE_NOT_FOUND', '页面不存在或已关闭', 404);
    if (action === 'goto' && !url) throw new AgentError('URL_REQUIRED', '导航需要网页地址');
    return gate.run(body.fencingToken, async () => {
      if (url) await guardUrl(url);
      gate.assert(body.fencingToken);
      const timeout = Math.min(body.timeoutMs, step.timeoutMs ?? 30000);
      const out = await ext.call<Tab | Tab[]>(
        binding(body),
        'tab',
        { action, url, timeout, id: requested ? Number(requested.slice(prefix.length)) : undefined },
        timeout + 2000,
      );
      gate.assert(body.fencingToken);
      if (!Array.isArray(out) && url && out.url) await guardUrl(out.url);
      const result = Array.isArray(out)
        ? out.map(page)
        : { pageId: prefix + out.id, ...(action === 'goto' ? { url: out.url } : {}) };
      return {
        status: 'succeeded',
        results: [{ index: 0, action, result }],
        artifacts: [],
        completedSteps: 1,
      };
    });
  });
}
