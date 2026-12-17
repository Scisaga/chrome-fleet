import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentError, CookieSchema, FenceGate, type Cookie } from './model.js';
import {
  cookieKey,
  filterCookies,
  importCookies,
  normalizeNative,
  type CookieStore,
} from './cookie-transfer.js';
const original = CookieSchema.parse({ domain: 'a.test', name: 'site', value: 'original' });
const second = CookieSchema.parse({ ...original, path: '/two', value: 'second' });

test('Chrome native cookies preserve host, expiry, SameSite defaults and partition variants', () => {
  const host = { ...original, hostOnly: true, session: true, sameSite: 'unspecified' };
  const item = normalizeNative(host);
  assert.equal(item.domain, 'a.test');
  assert.equal(item.expires, -1);
  assert.equal(item.sameSite, 'Lax');
  const chips = (hasCrossSiteAncestor: boolean) =>
    normalizeNative({
      ...host,
      session: false,
      expirationDate: 2e9,
      hostOnly: false,
      sameSite: 'no_restriction',
      secure: true,
      partitionKey: { topLevelSite: 'https://top.test', hasCrossSiteAncestor },
    });
  assert.equal(chips(false).sameSite, 'None');
  assert.equal(chips(false).domain, '.a.test');
  assert.equal(chips(false).expires, 2e9);
  assert.equal(new Set([item, second, chips(true), chips(false)].map(cookieKey)).size, 4);
  assert.throws(() => normalizeNative({ ...host, session: false }));
});
test('domain, secure, path and URL filtering follows legacy browser context rules', () => {
  const secure = { ...original, domain: '.a.test', secure: true };
  const all = [original, second, secure];
  assert.deepEqual(filterCookies(all, { urls: ['http://b.a.test/two-more'] }), [original, second]);
  assert.deepEqual(filterCookies(all, { urls: ['https://a.test/one'], domains: ['a.test'] }), [
    original,
    secure,
  ]);
  assert.deepEqual(filterCookies(all, { urls: ['https://bada.test/'] }), []);
  assert.deepEqual(filterCookies(all, { domains: [] }), []);
  assert.deepEqual(filterCookies(all, { urls: [] }), all);
  assert.equal(
    filterCookies([{ ...secure, domain: 'localhost' }], { urls: ['http://localhost/'] }).length,
    1,
  );
});

for (const fault of ['recover', 'lost', 'silent'] as const)
  test('scoped Cookie replacement handles ' + fault + ' without retrying unknown writes', async () => {
    const gate = new FenceGate();
    await gate.advance(1);
    const state = new Map([[cookieKey(original), original]]);
    let count = 0;
    const store: CookieStore = {
      read: async () => [...state.values()],
      write: async (c: Cookie, remove: boolean) => {
        count++;
        if (remove) state.delete(cookieKey(c));
        else if (c === original || c.path === '/') state.set(cookieKey(c), c);
        else if (fault !== 'silent')
          throw new AgentError(fault === 'lost' ? 'EXTENSION_INTERRUPTED' : 'COOKIE_WRITE_FAILED', 'failed');
      },
    };
    const base = {
      fencingToken: 1,
      document: [second],
      domains: ['a.test'],
      mode: 'replace_domains' as const,
    };
    await importCookies({ ...base, dryRun: true }, store, gate);
    assert.equal(count, 0);
    await assert.rejects(importCookies({ ...base, dryRun: false }, store, gate), (err: AgentError) => {
      assert.equal(err.code, 'COOKIE_IMPORT_FAILED');
      assert.equal((err.details as any).outcomeUnknown, fault === 'lost');
      assert.equal((err.details as any).rollbackSucceeded, fault !== 'lost');
      return true;
    });
    if (fault === 'lost') assert.equal(count, 2);
    else assert.deepEqual([...state.values()], [original]);
  });
