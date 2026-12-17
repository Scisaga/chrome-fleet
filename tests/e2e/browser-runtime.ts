/**
 * Networkless real-Chrome migration test. Only generated temporary profiles
 * are mounted. The test forwards Agent requests via Docker stdin, never a
 * published browser port or the deployed control plane.
 */
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { mkdtemp, writeFile, mkdir, chown, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { FleetClient } from '@chrome-fleet/sdk';
import { FleetError } from '@chrome-fleet/contracts';
import { fixture, fixtureToken } from '../integration/helpers/fleet.js';
import { validateExtension } from '../../apps/runner/src/runtime-validation.js';
import { proxyTrust, testProxy, proxyFixture, checkProxy } from './runtime-proxy.js';
import { modelConfig } from '../../apps/control-plane/src/config.js';

const candidate = process.env.FLEET_TEST_IMAGE || 'chrome-fleet/browser:runtime-validation';
const legacy = process.env.FLEET_LEGACY_IMAGE || 'chrome-fleet/browser:google-159.0.8154.107';
const root = await mkdtemp(join(tmpdir(), 'fleet-browser-runtime-'));
const name = 'fleet-test-' + randomUUID();
const secret = randomBytes(32).toString('hex');
const proof = randomBytes(32).toString('hex');
function docker(args: string[], input?: string) {
  const p = spawnSync('docker', args, { input, encoding: 'utf8', timeout: 120000, maxBuffer: 64 << 20 });
  if (p.status !== 0) throw Error('docker ' + args[0] + ' failed ' + p.stderr.slice(0, 160));
  return p.stdout;
}
function request(path: string, body?: any) {
  const result = docker(
    [
      'exec',
      '-i',
      name,
      'sh',
      '-c',
      'curl -sS --max-time 95 -H "Authorization: Bearer $(cat /run/fleet/agent-token)" -H "Content-Type: application/json" "$@"',
      'sh',
      'http://127.0.0.1:8092' + path,
      ...(body ? ['--data-binary', '@-'] : []),
    ],
    body ? JSON.stringify(body) : undefined,
  );
  const parsed = JSON.parse(result);
  if (parsed.code) throw new FleetError(parsed.code, parsed.message, 409, parsed.details);
  return parsed;
}
const call = (path: string, body: any = {}) => request(path, { ...body, fencingToken: 1 });
async function stop() {
  try {
    call('/shutdown');
  } finally {
    docker(['stop', '-t', '35', name]);
    docker(['rm', name]);
  }
}
let mounts: string[] = [];
async function start(image: string, mode: 'automation' | 'vnc', headless = false, proxy?: typeof testProxy) {
  await writeFile(join(root, 'secrets/config.json'), JSON.stringify({ browserMode: mode, headless, proxy }));
  docker([
    'run',
    '-d',
    '--network',
    'none',
    '--hostname',
    profileId,
    '--name',
    name,
    '--init',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '--security-opt',
    'seccomp=' + resolve('docker/browser/seccomp.json'),
    '--read-only',
    '--tmpfs',
    '/tmp:mode=1777',
    '--tmpfs',
    '/home/fleet/.cache:uid=1000,gid=1000',
    '--shm-size',
    '512m',
    ...mounts,
    '-e',
    'FLEET_ALLOWED_PRIVATE_HOSTS=127.0.0.1,api.ipify.org',
    '-v',
    root + '/state:/state',
    '-v',
    root + '/secrets:/run/fleet:ro',
    image,
  ]);
  for (let i = 0; i < 80; i++) {
    await delay(500);
    try {
      const health = request('/health');
      if (!health.ready || (mode === 'vnc' && !health.extension?.ready)) continue;
      assert.equal(health.browserMode, mode);
      request('/fence', { token: 1 });
      return health;
    } catch {}
  }
  throw Error('Browser startup failed for ' + mode);
}
const origin = 'http://127.0.0.1:8899',
  origins = [origin];
const site = () => `require("http").createServer((req,res)=>{
  if(req.url==='/file'){res.setHeader("Content-Disposition","attachment; filename=fixture.txt");res.end("downloaded");return;}
  res.setHeader("Content-Type","text/html");
  if(req.url==='/opfs'){res.end('<body>pending<script>navigator.storage.getDirectory().then(root=>root.getFileHandle("keep",{create:true})).then(()=>document.body.innerText="ready")</script>');return;}
  if(req.url==='/private'){res.end('<body><input type=password></body>');return;}
  res.end(\`<!doctype html><meta charset="utf-8"><title>Trial</title>
  <style>body{font:28px Arial;margin:60px}input,button{font:26px Arial;display:block;width:320px;height:60px;margin:25px 0}button{background:#194cee;color:white}p{color:#036}</style>
  <label>Display name<input id="entry"></label>
  <button type="button" onclick="document.querySelector('p').innerText='Result: '+entry.value">Preview</button><p>Result: pending</p>
  ${mode === 'automation' ? '<select><option value="a">A</option><option value="b">B</option></select><input type="file" id="upload"><a href="/file">Download</a><button id="pop" onclick="window.open(\\\'/popup\\\')">Pop</button><iframe srcdoc="<div id=inner>Frame text</div>"></iframe><div style="height:2000px"></div>' : ''}\`)}).listen(8899,"127.0.0.1")`;
function startSite() {
  docker(['exec', '-d', name, 'node', '-e', site()]);
}
const sorted = (doc: any) =>
  doc.cookies
    .slice()
    .sort((a: any, b: any) =>
      JSON.stringify([a.name, a.path, a.domain, a._crHasCrossSiteAncestor]).localeCompare(
        JSON.stringify([b.name, b.path, b.domain, b._crHasCrossSiteAncestor]),
      ),
    );
const expires = Math.floor(Date.now() / 1000) + 3600;
const cookies = [
  {
    name: 'site',
    value: 'test-only',
    domain: '.example.test',
    httpOnly: true,
    path: '/',
    expires,
    secure: true,
    sameSite: 'Strict',
  },
  { name: 'site', value: 'path-only', domain: 'a.example.test', path: '/shop', expires },
  ...[true, false].map((flag) => ({
    name: 'chips-' + flag,
    value: 'partition',
    domain: 'a.example.test',
    expires,
    path: '/',
    secure: true,
    sameSite: 'None',
    partitionKey: flag ? 'https://top.example' : 'https://example.test',
    _crHasCrossSiteAncestor: flag,
  })),
];
const filters = [
  {},
  { domains: ['example.test'] },
  { domains: ['a.example.test'] },
  { urls: ['http://a.example.test/shop/one'] },
  { urls: ['https://a.example.test/'] },
  { domains: ['a.example.test'], urls: ['https://a.example.test/shop'] },
  { domains: ['empty.test'] },
];
const port = 21000 + Math.floor(Math.random() * 20000);
const baseUrl = 'http://127.0.0.1:' + port;
const live = process.env.FLEET_TEST_OLLAMA === '1';
const f = await fixture({
  publicUrl: baseUrl,
  port,
  webRoot: resolve('apps/web/dist'),
  llm: live ? modelConfig(process.env) : undefined,
});
let profileId = '',
  mode = 'automation',
  worker: NodeJS.Timeout | undefined;
const api = new FleetClient({ baseUrl, token: fixtureToken, timeoutMs: 120000 });
const oldClient: typeof FleetClient = process.env.FLEET_LEGACY_SDK
  ? (await import(resolve(process.env.FLEET_LEGACY_SDK))).FleetClient
  : FleetClient;
const previous = new oldClient({ baseUrl, token: fixtureToken, timeoutMs: 120000 });
async function done(job: { jobId: string }) {
  const result = await api.waitForJob(job.jobId, { intervalMs: 100, timeoutMs: 620000 });
  assert.equal(result.status, 'succeeded', JSON.stringify(result.error ?? result.reason));
  return result.result as any;
}
async function readFile(job: { jobId: string }) {
  const result = await done(job);
  assert.equal(result.encrypted, true);
  return JSON.parse(Buffer.from(await api.downloadArtifact(result.artifactId)).toString());
}
async function automationSteps() {
  const steps = [
    { action: 'goto', url: origin + '/' },
    { action: 'waitFor', locator: { css: '#entry' } },
    { action: 'fill', locator: { label: 'Display name' }, value: 'abc' },
    { action: 'press', locator: { css: '#entry' }, key: 'x' },
    { action: 'click', locator: { role: 'button', name: 'Preview' } },
    { action: 'assertText', locator: { css: 'p' }, text: 'abcx' },
    { action: 'extractText', locator: { text: 'Result: abcx' } },
    { action: 'select', locator: { css: 'select' }, value: 'b' },
    { action: 'extractText', locator: { css: '#inner', iframe: 'iframe' } },
    {
      action: 'upload',
      locator: { css: '#upload' },
      artifactId: 'fixture',
      fileName: 'test.txt',
      base64: 'YWJj',
    },
    { action: 'download', locator: { text: 'Download' } },
    { action: 'screenshot', fullPage: true },
    { action: 'waitPopup', locator: { css: '#pop' } },
    { action: 'pages' },
  ];
  const out = call('/execute', { steps: steps.map((step) => ({ ...step, timeoutMs: 8000 })) });
  assert.equal(out.status, 'succeeded', JSON.stringify(out.error));
  assert.equal(out.results[8].result.text, 'Frame text');
  assert.equal(Buffer.from(out.artifacts[0].base64, 'base64').toString(), 'downloaded');
  assert.ok(Buffer.from(out.artifacts[1].base64, 'base64').readUInt32BE(20) > 1900);
  assert.equal(out.results[13].result.length, 2);
  return out.results.slice(1, 12);
}
async function ui() {
  const browser = await chromium.launch({ executablePath: process.env.FLEET_QA_CHROME, headless: true });
  try {
    const page = await browser.newPage();
    const login = await page.request.post(baseUrl + '/api/v1/session', { data: { token: fixtureToken } });
    assert.equal(login.status(), 200);
    await page.goto(baseUrl + '/profiles/' + profileId + '/sessions');
    const card = page.locator('.capability-card').first();
    await card.getByRole('button', { name: '导出' }).click();
    const link = card.getByRole('link', { name: '下载 JSON' });
    const download = page.waitForEvent('download');
    await link.click();
    const file = await download;
    const stream = await file.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk);
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() =>
        Promise.all(
          document
            .getAnimations()
            .filter((a) => a instanceof CSSTransition)
            .map((a) => a.finished.catch(() => {})),
        ),
      );
      if (width < 760)
        assert.ok(await page.locator('.sidebar').evaluate((nav) => nav.getBoundingClientRect().right < 1));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      if (process.env.FLEET_QA_ARTIFACT_DIR)
        await page.screenshot({
          path: join(process.env.FLEET_QA_ARTIFACT_DIR, 'runtime-' + width + '.png'),
          fullPage: true,
          animations: 'disabled',
        });
    }
    await page.getByRole('button', { name: '实例授权' }).click();
    const form = page.getByRole('dialog');
    assert.equal(await form.locator('input[name=sites]').inputValue(), '*');
    await form.locator('input[name=sites]').fill('example.test');
    await form.getByRole('button', { name: '保存授权' }).click();
    await page.getByText(/Cookie 授权范围为example.test/).waitFor({ timeout: 4000 });
    await api.setRuntimeAccess(profileId, { cookieSites: '*' });
    return JSON.parse(Buffer.concat(chunks).toString());
  } finally {
    await browser.close();
  }
}
try {
  for (const dir of ['secrets', 'state']) {
    await mkdir(join(root, dir), { mode: 0o700 });
    await chown(join(root, dir), 1000, 1000);
  }
  for (const [file, value] of Object.entries({
    'agent-token': secret,
    'keyring-password': randomBytes(32).toString('hex'),
    'vnc-password': 'test1234',
  })) {
    await writeFile(join(root, 'secrets', file), value, { mode: 0o400 });
    await chown(join(root, 'secrets', file), 1000, 1000);
  }
  await f.app.listen({ host: '127.0.0.1', port });
  profileId = (await api.createProfile({ name: 'Synthetic', browserMode: 'vnc' })).id;
  f.service.agent = async (p, path, body, token) => {
    assert.equal(p.id, profileId);
    return request(
      path,
      path === '/health' ? undefined : path === '/fence' ? body : { ...body, fencingToken: token },
    );
  };
  const legacyHealth = await start(legacy, 'automation');
  startSite();
  const baseline = await automationSteps();
  assert.equal(call('/self-test', { mode: 'write', proof }).passed, true);
  call('/cookies/import', { document: cookies });
  const old = filters.map((filter) => call('/cookies/export', filter).document);
  // Round-trip actual legacy binary encoding and an indexed object store.
  const stateFilter = { domains: ['fleet-validation.invalid'] };
  const baselineState = call('/storage-state/export', stateFilter).document;
  baselineState.state.origins[0].indexedDB[0].stores[0].records.push(
    { key: 'bytes', valueEncoded: { ta: { b: 'AQIDBA==', k: 'ui8' } } },
    { key: 'buffer', valueEncoded: { ab: { b: 'AQIDBA==' } } },
  );
  baselineState.state.origins[0].indexedDB[0].stores.push({
    name: 'items',
    keyPath: 'id',
    autoIncrement: false,
    indexes: [{ name: 'name', keyPath: 'name', multiEntry: false, unique: false }],
    records: [{ value: { id: 1, name: 'synthetic' } }],
  });
  call('/storage-state/import', { document: baselineState, mode: 'replace_domains', ...stateFilter });
  const oldState = call('/storage-state/export', stateFilter).document;
  assert.equal(
    oldState.state.origins[0].indexedDB[0].stores.find((s: any) => s.name === 'proofs').records.length,
    3,
  );
  const original = f.service.profile(profileId);
  f.service.saveProfile({
    ...original,
    state: 'running',
    browserMode: 'automation',
    health: legacyHealth,
    chromeVersion: legacyHealth.chromeVersion,
  });
  worker = setInterval(() => void f.service.tick(), 100);
  const priorExport = await previous.exportCookies(profileId, { domains: ['example.test'] });
  const priorResult = await previous.waitForJob(priorExport.jobId, { intervalMs: 100, timeoutMs: 60000 });
  assert.equal(priorResult.status, 'succeeded');
  const priorFile = JSON.parse(
    Buffer.from(await previous.downloadArtifact((priorResult.result as any).artifactId)).toString(),
  );
  assert.deepEqual(sorted(priorFile), sorted(old[1]));
  clearInterval(worker);
  f.service.saveProfile(original);
  await stop();
  console.log('PASS legacy template, session and filter baseline');
  mode = 'vnc';
  const validate = () => validateExtension(async (path, body) => request(path, body), proof, 1);
  const priorVersion = process.env.FLEET_EXTENSION_UPGRADE_IMAGE;
  const firstVnc = await start(priorVersion || candidate, 'vnc');
  await validate();
  await stop();
  const health = await start(candidate, 'vnc');
  await validate();
  console.log('PASS Runner signed extension checks after installation and recreation');
  assert.equal(health.extension.ready, true);
  assert.equal(health.extension.id, firstVnc.extension.id);
  if (priorVersion) assert.notEqual(health.extension.version, firstVnc.extension.version);
  const profile = f.service.profile(profileId);
  Object.assign(profile, { state: 'running', health, chromeVersion: health.chromeVersion });
  f.service.saveProfile(profile);
  worker = setInterval(() => void f.service.tick(), 100);
  const upload = await api.uploadArtifact({
    profileId,
    type: 'import',
    base64: Buffer.from(JSON.stringify(old[0])).toString('base64'),
  });
  assert.equal(
    (await done(await api.importCookies(profileId, { artifactId: upload.id, dryRun: true }))).valid,
    true,
  );
  await done(await api.importCookies(profileId, { artifactId: upload.id }));
  const filteredUpload = await api.uploadArtifact({
    profileId,
    type: 'import',
    base64: Buffer.from(JSON.stringify(old[1])).toString('base64'),
  });
  for (const mode of ['replace', 'replace_domains'] as const)
    await done(
      await api.importCookies(profileId, { artifactId: filteredUpload.id, domains: ['example.test'], mode }),
    );
  let full;
  for (const [index, filter] of filters.entries()) {
    const doc = await readFile(await api.exportCookies(profileId, filter));
    assert.equal(doc.format, 'chrome-fleet.cookies');
    assert.equal(doc.version, 1);
    if (!index) full = doc;
    assert.deepEqual(sorted(doc), sorted(old[index]));
  }
  const fromNew = await previous.exportCookies(profileId, { domains: ['example.test'] });
  const received = await previous.waitForJob(fromNew.jobId, { intervalMs: 100, timeoutMs: 60000 });
  assert.equal(received.status, 'succeeded');
  const saved = JSON.parse(
    Buffer.from(await previous.downloadArtifact((received.result as any).artifactId)).toString(),
  );
  assert.deepEqual(sorted(priorFile), sorted(saved));
  console.log('PASS SDK + REST default automatic export and all filters');
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(baseUrl + '/mcp'), {
      requestInit: { headers: { authorization: 'Bearer ' + fixtureToken } },
    }),
  );
  const result = await client.callTool({
    name: 'cookies_export',
    arguments: { profileId, idempotencyKey: 'test-export' },
  });
  assert.deepEqual(sorted(await readFile((result.structuredContent as any).data)), sorted(full));
  assert.deepEqual(sorted(await ui()), sorted(full));
  console.log('PASS MCP and management UI downloaded matching encrypted export');
  const large = Array.from({ length: 330 }, (_, i) => ({
    name: 'c' + i,
    value: 'x'.repeat(3300),
    domain: 'large' + Math.floor(i / 110) + '.test',
    path: '/',
  }));
  const bulk = await api.uploadArtifact({
    profileId,
    type: 'import',
    base64: Buffer.from(JSON.stringify(large)).toString('base64'),
  });
  await done(await api.importCookies(profileId, { artifactId: bulk.id }));
  assert.equal(
    (await readFile(await api.exportCookies(profileId))).cookies.length,
    full.cookies.length + large.length,
  );
  console.log('PASS >1 MiB Native Messaging response');
  await api.setRuntimeAccess(profileId, {
    cookieSites: ['example.test'],
    tabs: true,
    cookieWrite: true,
    visionOrigins: [origin],
    visionInput: true,
    externalRead: true,
    externalControl: true,
  });
  await assert.rejects(api.exportCookies(profileId), { code: 'COOKIE_PERMISSION_DENIED' });
  assert.equal(
    (await readFile(await api.exportCookies(profileId, { domains: ['example.test'] }))).cookies.length,
    4,
  );
  startSite();
  const pages = await done(await api.submitJob({ profileId, steps: [{ action: 'pages' }] }));
  const opened = await done(
    await api.submitJob({ profileId, steps: [{ action: 'newPage', url: origin + '/' }] }),
  );
  await done(
    await api.submitJob({
      profileId,
      steps: [
        { action: 'switchPage', pageId: pages.results[0].result[0].pageId },
        { action: 'closePage', pageId: opened.results[0].result.pageId },
        { action: 'goto', url: origin + '/' },
      ],
    }),
  );
  console.log('PASS ordinary Chrome tab lifecycle');
  await delay(500);
  // Put focus in the document just as a human leaving the address bar would.
  const win = docker(['exec', name, 'xprop', '-root', '_NET_ACTIVE_WINDOW']).match(/0x[\da-f]+/i)![0];
  docker(['exec', name, '/usr/local/bin/fleet-x11-input', String(Number(win)), 'click', '500', '235']);
  const control = await api.desktopControlOpen(profileId, {
    origins: [origin],
    allowedActions: ['input', 'click'],
    inputs: { text: 'Synthetic' },
  });
  const observe = async () => {
    const result = await client.callTool({
      name: 'desktop_observe',
      arguments: { profileId, controlId: control.controlId },
    });
    assert.equal(
      (result.content as any)[0].type,
      'image',
      JSON.stringify((result.structuredContent as any)?.error),
    );
    assert.equal(JSON.stringify(result.structuredContent).includes('base64'), false);
    return (result.structuredContent as any).data.frameId;
  };
  for (const action of [
    { action: 'click', x: 160, y: 146 },
    { action: 'input', input: 'text' },
    { action: 'click', x: 180, y: 240 },
  ] as const) {
    for (let attempt = 0; ; attempt++) {
      const frameId = await observe(),
        input = { controlId: control.controlId, frameId, action },
        options = { idempotencyKey: randomUUID() };
      try {
        await api.desktopStep(profileId, input, options);
      } catch (error) {
        // Blink or focus changes invalidate a frame before dispatch.
        if ((error as any).code === 'FRAME_STALE' && attempt < 5) {
          await delay(120);
          continue;
        }
        throw error;
      }
      await api.desktopStep(profileId, input, options);
      await assert.rejects(api.desktopStep(profileId, input, { idempotencyKey: randomUUID() }), {
        code: 'FRAME_STALE',
      });
      break;
    }
  }
  await api.desktopControlClose(profileId, control.controlId);
  await client.close();
  console.log('PASS authorized MCP PNG, single-use steps, replay rejection and release');
  if (live) {
    const read = await done(
      await api.visionRead(profileId, {
        origins: [origin],
        prompt: 'Return the exact word shown after Result on this form.',
        fields: ['word'],
        timeoutMs: 600000,
      }),
    );
    assert.match(read.fields.word, /Synthetic/i);
    console.log('PASS live Ollama visual result');
    await done(await api.submitJob({ profileId, steps: [{ action: 'goto', url: origin + '/fresh' }] }));
    await delay(500);
    const run = await done(
      await api.visionRun(profileId, {
        origins,
        goal: '在 Display name 文本框填写授权输入 text，点击 Preview 按钮。先点击空白输入框，再用 input 填写，最后点预览。',
        acceptance: 'Result 显示 Orbit，不能为 pending。',
        inputs: { text: 'Orbit' },
        allowedActions: ['input', 'click'],
        maxSteps: 6,
        timeoutMs: 300000,
      }),
    );
    assert.equal(run.verification, 'visual');
    const verify = await done(
      await api.visionRead(profileId, {
        origins: [origin],
        prompt: 'Return the exact word shown after Result on this form.',
        fields: ['word'],
        timeoutMs: 600000,
      }),
    );
    assert.match(verify.fields.word, /Orbit/i);
    console.log('PASS live Ollama form task with separate verification');
  }
  await done(await api.submitJob({ profileId, steps: [{ action: 'goto', url: origin + '/private' }] }));
  await delay(400);
  await assert.rejects(api.desktopObserve(profileId, { origins }), { code: 'HUMAN_REQUIRED' });
  console.log('PASS observation blocked on sensitive form');
  clearInterval(worker);
  const fence = request('/health').fencingToken;
  request('/shutdown', { fencingToken: fence });
  docker(['stop', '-t', '35', name]);
  docker(['rm', name]);
  mode = 'automation';
  await start(candidate, 'automation', true);
  assert.equal(call('/storage-state/export', stateFilter).document.state.origins.length, 0);
  const conflict = structuredClone(oldState);
  conflict.state.origins[0].indexedDB[0].version++;
  assert.throws(() => call('/storage-state/import', { document: conflict, ...stateFilter }), {
    code: 'INDEXEDDB_MERGE_CONFLICT',
  });
  assert.equal(call('/self-test', { mode: 'read', proof }).passed, true);
  const broken = structuredClone(oldState);
  const database = broken.state.origins[0].indexedDB[0];
  database.stores.push(database.stores[0]);
  assert.throws(
    () => call('/storage-state/import', { document: broken, mode: 'replace', ...stateFilter }),
    (e: any) => e.code === 'STORAGE_IMPORT_FAILED' && e.details?.rollbackSucceeded,
  );
  assert.deepEqual(call('/storage-state/export', stateFilter).document.state.origins, oldState.state.origins);
  console.log('PASS unvisited origins, IndexedDB conflict prevention and rollback');
  call('/storage-state/import', {
    document: oldState,
    mode: 'replace_domains',
    domains: ['fleet-validation.invalid'],
  });
  const newState = call('/storage-state/export', { domains: ['fleet-validation.invalid'] }).document;
  assert.deepEqual(newState.state.origins, oldState.state.origins);
  startSite();
  assert.deepEqual(await automationSteps(), baseline);
  const opfs = call('/execute', {
    steps: [
      { action: 'goto', url: origin + '/opfs' },
      { action: 'assertText', locator: { css: 'body' }, text: 'ready', timeoutMs: 5000 },
    ],
  });
  assert.equal(opfs.status, 'succeeded', JSON.stringify(opfs.error));
  assert.throws(
    () =>
      call('/storage-state/import', {
        document: { origins: [{ origin, localStorage: [] }], cookies: [] },
        mode: 'replace_domains',
        domains: ['127.0.0.1'],
      }),
    { code: 'STORAGE_EXISTING_SCOPE_UNSUPPORTED' },
  );
  assert.equal(call('/proxy/test').success, false);
  const denied = call('/execute', { steps: [{ action: 'goto', url: 'http://169.254.169.254/' }] });
  assert.equal(denied.error.code, 'NETWORK_PRIVATE_DENIED');
  await stop();
  console.log('PASS CDP headless template parity, isolation, persistence and storage');
  await start(legacy, 'automation');
  call('/cookies/import', { document: full, mode: 'merge' });
  call('/storage-state/import', { document: newState, mode: 'merge' });
  assert.deepEqual(sorted(call('/cookies/export', filters[1]).document), sorted(old[1]));
  assert.equal(call('/self-test', { mode: 'read', proof }).passed, true);
  const back = call('/storage-state/export', stateFilter).document;
  assert.deepEqual(back.state.origins, oldState.state.origins);
  console.log('PASS reverse import into legacy runtime and image rollback');
  await stop();
  await start(candidate, 'automation');
  const fresh = randomBytes(32).toString('hex');
  assert.equal(call('/self-test', { mode: 'write', proof: fresh }).passed, true);
  await stop();
  await start(candidate, 'automation');
  assert.equal(call('/self-test', { mode: 'read', proof: fresh }).passed, true);
  await stop();
  console.log('PASS rebuilt candidate self-test with persistent keyring, storage and sandbox');
  if (process.env.FLEET_TEST_PROXY === '1') {
    mounts = await proxyTrust(root);
    for (const proxy of [undefined, testProxy, { ...testProxy, password: 'wrong' }]) {
      await start(candidate, 'automation', true, proxy);
      docker(['exec', '-d', name, 'node', '-e', proxyFixture]);
      await delay(350);
      checkProxy(call('/proxy/test'), !proxy || proxy.password === 'local');
      await stop();
    }
    console.log(
      'PASS real browser HTTP/HTTPS direct, authenticated proxy, rejected authentication and no fallback',
    );
  }
} finally {
  clearInterval(worker);
  await f.close();
  try {
    docker(['rm', '-f', name]);
  } catch {}
  await rm(root, { recursive: true, force: true });
}
