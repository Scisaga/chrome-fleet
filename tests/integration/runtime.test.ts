import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import Fastify from 'fastify';
import { FleetError } from '@chrome-fleet/contracts';
import { modelConfig } from '../../apps/control-plane/src/config.js';
import { fixture, eventually } from './helpers/fleet.js';

const site = 'https://example.test';
const origins = [site];
const ttl = () => new Date(Date.now() + 120_000).toISOString();
const png = 'iVBORw0KGgo=';
async function runtime() {
  const model = Fastify();
  const responses: unknown[] = [];
  const calls: any[] = [];
  let wait: Promise<void> | undefined;
  model.post('/api/show', () => ({ capabilities: ['vision'] }));
  model.post('/api/generate', async (request) => {
    calls.push({
      body: request.body,
      auth: request.headers.authorization,
      custom: request.headers['x-test'],
    });
    const reply = responses.shift();
    if (wait) await wait;
    return { response: JSON.stringify(reply), done: true };
  });
  const url = await model.listen({ host: '127.0.0.1', port: 0 });
  const f = await fixture({
    llm: modelConfig({
      LLM_URL: url + '/api/generate',
      LLM_API_KEY: 'fixture-llm-key',
      LLM_OLLAMA_NUM_CTX: '131072',
      LLM_HEADERS_JSON: '{"X-Test":"fixture-llm-header"}',
    }),
  });
  const p = (await f.request('POST', '/api/v1/profiles', { name: 'native' })).json().data;
  const pid = p.id,
    base = '/api/v1/profiles/' + pid;
  const profile = f.service.profile(pid);
  profile.state = 'running';
  profile.health = {
    browserMode: 'vnc',
    ready: true,
    extension: {
      ready: true,
      origins: ['http://*/*', 'https://*/*'],
      cookies: true,
      tabs: true,
      vision: true,
    },
  };
  f.service.saveProfile(profile);
  const agentCalls: any[] = [];
  f.service.agent = async (p, path, body, token) => {
    assert.equal(p.id, pid);
    agentCalls.push({ path, body, token });
    if (path === '/health') return profile.health;
    if (path === '/cookies/export')
      return {
        document: {
          format: 'chrome-fleet.cookies',
          version: 1,
          cookies: [{ value: 'synthetic-secret-cookie' }],
        },
        count: 1,
      };
    if (path === '/desktop/observe')
      return {
        base64: png,
        frameId: randomUUID(),
        expiresAt: ttl(),
        width: 800,
        height: 600,
        mimeType: 'image/png',
      };
    return { applied: true };
  };
  const post = async (path: string, body: object = {}, token?: string) =>
    f.request('POST', base + path, body, token);
  const policy = (extra: object = {}) =>
    f.request('PUT', base + '/runtime-access', {
      visionOrigins: origins,
      visionInput: true,
      externalRead: true,
      externalControl: true,
      ...extra,
    });
  const done = async (jid: string) => {
    await f.service.tick();
    await eventually(() => !f.service.active.has(pid), 'worker blocked');
    return f.service.job(jid);
  };
  return {
    ...f,
    pid,
    base,
    post,
    policy,
    done,
    agentCalls,
    responses,
    calls,
    block: (value: Promise<void> | undefined) => {
      wait = value;
    },
    async close() {
      await f.close();
      await model.close();
    },
  };
}

test('VNC full export defaults to all sites, preserves caller scopes, and checks before decryption', async () => {
  const f = await runtime();
  try {
    const allowed = f.auth.issue(['read', 'session:read'], [f.pid], ttl());
    const reader = f.auth.issue(['read'], [f.pid], ttl());
    const foreign = f.auth.issue(['read', 'session:read'], ['other'], ttl());
    const detail = (await f.request('GET', f.base)).json().data;
    assert.equal(detail.capabilities.cookiesRead.available, true);
    assert.equal(detail.runtimeAccess.cookieSites, '*');
    assert.equal(detail.capabilities.desktopRead.available, false);
    for (const who of [reader, foreign])
      assert.equal((await f.post('/cookies/export', {}, who.token)).statusCode, 403);
    const submit = await f.post('/cookies/export', { idempotencyKey: 'once' }, allowed.token);
    assert.equal(submit.statusCode, 202);
    const j = await f.done(submit.json().data.jobId);
    assert.equal(j.status, 'succeeded');
    assert.equal(j.result.scope, 'profile');
    assert.deepEqual(f.agentCalls.find((c) => c.path === '/cookies/export').body.scope, ['*']);
    assert.equal(
      JSON.stringify([j, f.service.db.list('events'), f.service.db.list('audit')]).includes(
        'synthetic-secret-cookie',
      ),
      false,
    );
    const aid = j.result.artifactId;
    assert.equal((await readFile(join(f.root, 'artifacts', aid))).includes('synthetic-secret-cookie'), false);
    const path = '/api/v1/artifacts/' + aid + '/download';
    let decrypted = 0;
    const read = f.service.readArtifact.bind(f.service);
    f.service.readArtifact = (id) => {
      decrypted++;
      return read(id);
    };
    for (const who of [reader, foreign])
      assert.equal((await f.request('GET', path, undefined, who.token)).statusCode, 403);
    assert.equal(decrypted, 0);
    const doc = (await f.request('GET', path, undefined, allowed.token)).json();
    assert.equal(doc.cookies[0].value, 'synthetic-secret-cookie');
    assert.deepEqual(doc.scope, { profileId: f.pid });
    const meta = f.service.artifactMeta(aid);
    f.service.db.set('artifacts', aid, { ...meta, expiresAt: new Date(0).toISOString() });
    assert.equal((await f.request('GET', path, undefined, allowed.token)).statusCode, 410);
    const queued = await f.post('/cookies/export', {}, allowed.token);
    await f.request('DELETE', '/api/v1/credentials/' + allowed.id);
    assert.equal((await f.done(queued.json().data.jobId)).error.code, 'SCOPE_DENIED');
    assert.equal((await f.request('GET', path, undefined, allowed.token)).statusCode, 401);
    assert.equal(f.agentCalls.filter((c) => c.path === '/cookies/export').length, 1);
    assert.equal((await f.request('PUT', f.base + '/runtime-access', {}, reader.token)).statusCode, 403);
    await f.policy({ cookieSites: ['example.test'], cookieWrite: false });
    for (const params of [
      {},
      { urls: [] },
      { domains: ['badexample.test'] },
      { domains: ['example.test', 'another.test'] },
    ]) {
      assert.equal((await f.post('/cookies/export', params)).json().code, 'COOKIE_PERMISSION_DENIED');
    }
    assert.equal((await f.post('/cookies/export', { urls: [site + '/path'] })).statusCode, 202);
    assert.equal((await f.post('/cookies/export', { scope: ['*'] })).statusCode, 400);
  } finally {
    await f.close();
  }
});

test('desktop control is opt-in, caller-bound, exclusive and single-use even on failed steps', async () => {
  const f = await runtime();
  try {
    const input = { origins, allowedActions: ['click', 'input'], inputs: { known: 'hello' } };
    const owner = f.auth.issue(['desktop:read', 'desktop:control'], [f.pid], ttl()).token;
    const other = f.auth.issue(['desktop:read', 'desktop:control'], [f.pid], ttl()).token;
    const read = f.auth.issue(['desktop:read'], [f.pid], ttl()).token;
    const open = () => f.post('/desktop/control/open', input, owner);
    assert.equal((await open()).statusCode, 403);
    await f.policy();
    assert.equal(
      (await f.post('/desktop/observe', { origins: ['https://bad.example'] }, read)).statusCode,
      403,
    );
    assert.equal((await f.post('/desktop/control/open', input, read)).statusCode, 403);
    const readonly = await f.post('/desktop/observe', { origins }, read);
    assert.equal(readonly.json().data.base64, png);
    const { controlId } = (await open()).json().data;
    assert.equal((await open()).statusCode, 409);
    assert.equal((await f.post('/desktop/observe', { controlId }, other)).statusCode, 403);
    const obs = await f.post('/desktop/observe', { controlId }, owner);
    const { frameId } = obs.json().data;
    const args = { frameId, controlId, action: { action: 'click', x: 23, y: 51 } };
    assert.equal((await f.post('/desktop/step', args, owner)).json().code, 'IDEMPOTENCY_REQUIRED');
    for (let i = 0; i < 2; i++)
      assert.equal(
        (await f.post('/desktop/step', { ...args, idempotencyKey: 'unique' }, owner)).statusCode,
        200,
      );
    assert.equal(
      (await f.post('/desktop/step', { ...args, idempotencyKey: 'retry' }, owner)).json().code,
      'FRAME_STALE',
    );
    assert.equal(f.agentCalls.filter((c) => c.path === '/desktop/step').length, 1);
    const manual = await f.post('/manual-sessions', {});
    assert.equal(manual.statusCode, 201);
    assert.equal((await f.post('/desktop/observe', { controlId }, owner)).statusCode, 403);
    assert.equal((await open()).statusCode, 409);
    assert.equal((await f.post('/desktop/observe', { origins }, read)).statusCode, 409);
  } finally {
    await f.close();
  }
});

test('Ollama uses trusted configuration, only validated inputs and a protected result outside progress events', async () => {
  const f = await runtime();
  try {
    await f.policy();
    const body = {
      origins,
      goal: 'preview',
      acceptance: 'visible',
      allowedActions: ['input'],
      inputs: { field: 'private-text' },
    };
    f.responses.push({ action: 'input', input: 'field' }, { action: 'done', evidence: 'synthetic-preview' });
    assert.equal((await f.post('/vision/run', { ...body, url: 'http://other.test' })).statusCode, 400);
    const who = f.auth.issue(['read', 'automate'], [f.pid], ttl());
    assert.equal((await f.post('/vision/run', body, who.token)).statusCode, 403);
    const j = await f.done((await f.post('/vision/run', body)).json().data.jobId);
    assert.equal(j.status, 'succeeded', JSON.stringify(j.error));
    assert.equal(f.calls.length, 2);
    assert.equal(f.calls[0].body.stream, false);
    assert.equal(f.calls[0].body.options.num_ctx, 131072);
    assert.equal(f.calls[0].auth, 'Bearer fixture-llm-key');
    assert.equal(f.calls[0].custom, 'fixture-llm-header');
    assert.deepEqual(f.calls[0].body.images, [png]);
    assert.equal(JSON.stringify(f.calls).includes('private-text'), false);
    assert.equal(f.agentCalls.find((c) => c.path === '/desktop/step').body.action.text, 'private-text');
    const path = '/api/v1/jobs/' + j.id;
    assert.equal((await f.request('GET', path, undefined, who.token)).statusCode, 403);
    assert.equal((await f.request('GET', path)).json().data.result.evidence, 'synthetic-preview');
    const publicData = JSON.stringify([
      f.service.db.list('events'),
      f.service.db.list('audit'),
      f.service.db.list('jobs'),
      (await f.request('GET', '/api/v1/jobs')).json(),
    ]);
    assert.doesNotMatch(publicData, /synthetic-preview|fixture-llm|private-text|iVBOR/);
    f.responses.push({ action: 'click', x: 45, y: 100 });
    const denied = await f.done((await f.post('/vision/run', body)).json().data.jobId);
    assert.equal(denied.status, 'waiting_for_human');
    assert.equal(f.agentCalls.filter((c) => c.path === '/desktop/step').length, 1);
  } finally {
    await f.close();
  }
});

for (const cancel of [true, false])
  test('late model reply discarded on ' + (cancel ? 'cancel' : 'manual takeover'), async () => {
    const f = await runtime();
    let release!: () => void;
    try {
      await f.policy();
      f.block(
        new Promise((resolve) => {
          release = resolve;
        }),
      );
      f.responses.push({ action: 'click', x: 30, y: 40 });
      const jobId = (
        await f.post('/vision/run', { origins, goal: 'edit', acceptance: 'ok', allowedActions: ['click'] })
      ).json().data.jobId;
      await f.service.tick();
      await eventually(() => !!f.calls.length, 'no inference');
      const response = cancel
        ? await f.request('POST', '/api/v1/jobs/' + jobId + '/cancel', {})
        : await f.post('/manual-sessions', {});
      assert.equal(response.statusCode, cancel ? 200 : 201, response.body);
      release();
      await eventually(() => !f.service.active.has(f.pid), 'lease not released');
      assert.equal(f.service.job(jobId).status, cancel ? 'cancelled' : 'waiting_for_human');
      assert.equal(
        f.agentCalls.some((c) => c.path === '/desktop/step'),
        false,
      );
    } finally {
      release?.();
      await f.close();
    }
  });

test('partial settings preserve prior restrictions and queued VNC operations recheck grants', async () => {
  const f = await runtime();
  try {
    await f.policy({ cookieSites: ['a.test'], tabs: false });
    const edited = await f.request('PUT', f.base + '/runtime-access', { visionInput: false });
    assert.deepEqual(edited.json().data.runtimeAccess.cookieSites, ['a.test']);
    assert.equal(edited.json().data.capabilities.tabs.available, false);
    const grant = f.auth.issue(['session:read'], [f.pid], ttl());
    const job = await f.post('/cookies/export', { domains: ['a.test'] }, grant.token);
    const c = f.service.db.get('credentials', grant.id);
    f.service.db.set('credentials', grant.id, { ...c, expiresAt: new Date(0).toISOString() });
    assert.equal((await f.done(job.json().data.jobId)).error.code, 'SCOPE_DENIED');
    const next = await f.post('/cookies/export', { domains: ['a.test'] });
    await f.policy({ cookieSites: [] });
    assert.equal((await f.done(next.json().data.jobId)).error.code, 'COOKIE_PERMISSION_DENIED');
    assert.equal(
      f.agentCalls.some((c) => c.path === '/cookies/export'),
      false,
    );
  } finally {
    await f.close();
  }
});

test('a revoked or disconnected controller cannot block the next operator or reuse a frame', async () => {
  const f = await runtime();
  try {
    await f.policy();
    const owner = f.auth.issue(['desktop:read', 'desktop:control'], [f.pid], ttl());
    const input = { origins, allowedActions: ['click'] };
    const opened = (await f.post('/desktop/control/open', input, owner.token)).json().data;
    await f.request('DELETE', '/api/v1/credentials/' + owner.id);
    f.service.vision.expire();
    assert.equal((await f.post('/desktop/observe', { controlId: opened.controlId })).statusCode, 403);
    const { controlId } = (await f.post('/desktop/control/open', input)).json().data;
    const { frameId } = (await f.post('/desktop/observe', { controlId })).json().data;
    const agent = f.service.agent;
    f.service.agent = async (...args) => {
      if (args[1] === '/desktop/step') throw new FleetError('AGENT_CONNECTION_LOST', 'lost', 502);
      return agent(...args);
    };
    const result = await f.post('/desktop/step', {
      controlId,
      frameId,
      action: { action: 'click', x: 12, y: 13 },
      idempotencyKey: 'lost',
    });
    assert.equal(result.json().code, 'OUTCOME_UNKNOWN');
    assert.equal((await f.post('/desktop/observe', { controlId })).statusCode, 403);
    assert.equal((await f.post('/desktop/control/open', input)).statusCode, 201);
    f.service.db.db.prepare('UPDATE leases SET expires_at=0 WHERE profile_id=?').run(f.pid);
    f.service.vision.expire();
    assert.equal((await f.post('/desktop/control/open', input)).statusCode, 201);
  } finally {
    await f.close();
  }
});

test('vision re-observes stale frames, checks bounded coordinates, and pauses on malformed inference', async () => {
  const f = await runtime();
  try {
    await f.policy();
    const agent = f.service.agent;
    const seen: string[] = [];
    f.service.agent = async (...args) => {
      if (args[1] === '/desktop/step') {
        seen.push(args[2].frameId);
        if (seen.length === 1) throw new FleetError('FRAME_STALE', 'stale', 409);
      }
      return agent(...args);
    };
    const run = async () =>
      f.done(
        (
          await f.post('/vision/run', {
            origins,
            goal: 'preview',
            acceptance: 'ok',
            allowedActions: ['click'],
          })
        ).json().data.jobId,
      );
    const click = { action: 'click', x: 500, y: 500 };
    f.responses.push(click, click, { action: 'done', evidence: 'ok' });
    assert.equal((await run()).status, 'succeeded');
    assert.equal(new Set(seen).size, 2);
    assert.deepEqual(f.agentCalls.find((c) => c.path === '/desktop/step').body.action, {
      action: 'click',
      x: 400,
      y: 300,
    });
    f.responses.push({ action: 'click', x: 1000, y: 10 });
    assert.equal((await run()).status, 'waiting_for_human');
    f.responses.push({ action: 'script' });
    assert.equal((await run()).status, 'waiting_for_human');
    assert.equal(seen.length, 2);
  } finally {
    await f.close();
  }
});

test('timed-out inference never dispatches input or keeps the desktop lease', async () => {
  const f = await runtime();
  let release!: () => void;
  try {
    await f.policy();
    f.responses.push({ action: 'click', x: 250, y: 300 });
    f.block(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    const submitted = await f.post('/vision/run', {
      origins,
      goal: 'preview',
      acceptance: 'visible',
      allowedActions: ['click'],
      timeoutMs: 1000,
    });
    const j = await f.done(submitted.json().data.jobId);
    assert.equal(j.status, 'timed_out');
    assert.equal(j.error.code, 'TASK_TIMEOUT');
    assert.equal(
      f.agentCalls.some((c) => c.path === '/desktop/step'),
      false,
    );
    assert.equal((await f.post('/manual-sessions', {})).statusCode, 201);
  } finally {
    release?.();
    await f.close();
  }
});
