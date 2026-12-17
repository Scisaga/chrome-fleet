import { EventEmitter } from 'node:events';
import { isDeepStrictEqual } from 'node:util';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { AgentError, CookieSchema, domainMatches, type Cookie, type LocatorSpec } from './model.js';
import { CdpPipe, timeout, type Event } from './cdp-pipe.js';
import { Locator } from './locator.js';
import { siteStorage, type OriginState } from './site-storage.js';
import { cookieKey, filterCookies, type CookieStore } from './cookie-transfer.js';
import { startVncProxy, type VncProxyConfig } from './vnc-proxy.js';

type Launch = {
  locale: string;
  timezoneId: string;
  viewport: { width: number; height: number };
  headless: boolean;
  proxy?: VncProxyConfig;
};
type State = { cookies: Cookie[]; origins: OriginState[] };
const validation = 'https://fleet-validation.invalid';
const partition = (c: Cookie) =>
  c.partitionKey
    ? { topLevelSite: c.partitionKey, hasCrossSiteAncestor: c._crHasCrossSiteAncestor ?? true }
    : undefined;
export class Browser extends EventEmitter implements CookieStore {
  private targets = new Map<string, Page>();
  private downloads = new Map<string, Download>();
  private origins = new Set<string>();
  private closing?: Promise<void>;
  version = '';
  constructor(
    readonly pipe: CdpPipe,
    readonly config: Launch,
    readonly folder: string,
    readonly guard: (url: string) => Promise<void>,
  ) {
    super();
    pipe.on('event', (e: Event) => this.event(e));
    pipe.on('close', () => this.emit('close'));
  }
  static async launch(root: string, config: Launch, guard: (url: string) => Promise<void>) {
    const proxy = await startVncProxy(config.proxy);
    const pipe = new CdpPipe(
      [
        '--user-data-dir=' + join(root, 'chrome'),
        '--remote-debugging-pipe',
        '--password-store=gnome-libsecret',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-background-networking',
        '--disable-popup-blocking',
        '--disable-extensions',
        '--lang=' + config.locale,
        '--proxy-server=' + proxy.server,
        '--proxy-bypass-list=<-loopback>',
        '--window-size=' + config.viewport.width + ',' + config.viewport.height,
        ...(config.headless ? ['--headless=new'] : []),
        'about:blank',
      ],
      config.timezoneId,
    );
    const context = new Browser(pipe, config, join(root, 'downloads'), guard);
    pipe.once('close', () => void proxy.close());
    try {
      context.version = (await pipe.send('Browser.getVersion')).product.split('/').at(-1);
      await pipe.send('Browser.setDownloadBehavior', {
        behavior: 'allowAndName',
        downloadPath: context.folder,
        eventsEnabled: true,
      });
      await pipe.send('Target.setDiscoverTargets', { discover: true });
      if (!context.pages().length) await context.newPage();
      await Promise.all(context.pages().map((p) => p.ready));
      return context;
    } catch (error) {
      await context.close().catch(() => {});
      throw error;
    }
  }
  get activeDownloads() {
    return this.downloads.size;
  }
  private event(e: Event) {
    const { method, params } = e;
    if (method === 'Target.targetCreated') {
      const info = params.targetInfo;
      if (info.type !== 'page' || this.targets.has(info.targetId)) return;
      const page = new Page(this, info.targetId, info.url);
      this.targets.set(page.id, page);
      this.emit('page', page);
      page.ready.then(() => this.targets.get(info.openerId)?.emit('popup', page)).catch(() => {});
    } else if (method === 'Target.targetDestroyed') {
      const page = this.targets.get(params.targetId);
      if (page) {
        page.closed = true;
        this.targets.delete(page.id);
        page.emit('closed');
      }
    } else if (method === 'Target.targetInfoChanged') {
      const page = this.targets.get(params.targetInfo.targetId);
      if (page) page.href = params.targetInfo.url;
    } else if (method === 'Browser.downloadWillBegin') {
      const download = new Download(this, params.guid, params.suggestedFilename);
      this.downloads.set(params.guid, download);
      const page = this.pages().find((p) => p.frames.has(params.frameId));
      if (!page?.emit('download', download)) download.discard = true;
    } else if (method === 'Browser.downloadProgress' && params.state !== 'inProgress') {
      const item = this.downloads.get(params.guid);
      this.downloads.delete(params.guid);
      item?.finish(params.state === 'completed');
    } else {
      for (const page of this.targets.values()) if (page.session === e.sessionId) page.event(e);
    }
  }
  pages() {
    return [...this.targets.values()].filter((page) => !page.closed);
  }
  async newPage() {
    const { targetId } = await this.pipe.send('Target.createTarget', { url: 'about:blank' });
    const page = this.targets.get(targetId);
    if (!page) throw new AgentError('PAGE_NOT_FOUND', '无法创建页面');
    await page.ready;
    return page;
  }
  visited(url: string) {
    if (/^https?:\/\//i.test(url)) this.origins.add(new URL(url).origin);
  }
  async read(filter: { domains?: string[]; urls?: string[] } = {}): Promise<Cookie[]> {
    const { cookies } = await this.pipe.send('Storage.getCookies');
    const normalized = cookies.map((c: any) =>
      CookieSchema.parse({
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: c.path,
        expires: c.expires,
        httpOnly: c.httpOnly,
        secure: c.secure,
        sameSite: c.sameSite ?? 'Lax',
        partitionKey: c.partitionKey?.topLevelSite,
        _crHasCrossSiteAncestor: c.partitionKey?.hasCrossSiteAncestor,
      }),
    );
    return filterCookies(normalized, filter);
  }
  async cookies(url?: string | string[]) {
    return this.read({ urls: typeof url === 'string' ? [url] : url });
  }
  async addCookies(cookies: Cookie[]) {
    if (cookies.length)
      await this.pipe.send('Storage.setCookies', {
        cookies: cookies.map((c) => {
          const { _crHasCrossSiteAncestor, ...rest } = c;
          return { ...rest, partitionKey: partition(c) };
        }),
      });
  }
  async write(c: Cookie, remove: boolean) {
    if (remove)
      await this.pipe.send('Storage.setCookies', {
        cookies: [
          {
            name: c.name,
            domain: c.domain,
            path: c.path,
            secure: c.secure,
            value: '',
            expires: 1,
            partitionKey: partition(c),
          },
        ],
      });
    else await this.addCookies([c]);
  }
  async storageState(
    options: { domains?: string[]; opfs?: boolean; include?: string[] } = {},
  ): Promise<State> {
    const origins: OriginState[] = [];
    for (const origin of new Set([...this.origins, ...(options.include ?? [])])) {
      if (options.domains && !domainMatches(new URL(origin).hostname, options.domains)) continue;
      const result = await this.storagePage(origin, undefined, options.opfs);
      if (result.localStorage.length || result.indexedDB?.length || result.opfs?.length) origins.push(result);
    }
    return { cookies: await this.read({ domains: options.domains }), origins };
  }
  private async storagePage(origin: string, restore?: OriginState, checkFiles = false) {
    if (origin !== validation) await this.guard(origin);
    const page = await this.newPage();
    try {
      await page.localDocument(origin);
      await page.goto(origin + '/', { timeout: 10000 });
      return await page.evaluate(siteStorage, { origin, restore, checkFiles });
    } finally {
      await page.close();
    }
  }
  async setStorageState(state: State, previous: State, force = false) {
    const next = new Map(state.origins.map((o) => [o.origin, o]));
    for (const origin of new Set([...previous.origins.map((o) => o.origin), ...next.keys()])) {
      const old = previous.origins.find((o) => o.origin === origin);
      if (!force && isDeepStrictEqual(old, next.get(origin))) continue;
      await this.storagePage(origin, next.get(origin) ?? { origin, localStorage: [] });
    }
    const incoming = new Map(state.cookies.map((c) => [cookieKey(c), c]));
    for (const c of previous.cookies) if (!incoming.has(cookieKey(c))) await this.write(c, true);
    const before = new Map(previous.cookies.map((c) => [cookieKey(c), JSON.stringify(c)]));
    await this.addCookies(
      state.cookies.filter((c) => force || before.get(cookieKey(c)) !== JSON.stringify(c)),
    );
  }
  close() {
    this.closing ??= (async () => {
      await this.pipe.send('Browser.close', {}, undefined, 10000);
      const code = await Promise.race([this.pipe.exited, delay(20000, null, { ref: false })]);
      if (code !== 0) throw new AgentError('BROWSER_EXIT_UNCONFIRMED', '未确认浏览器正常退出', 409);
    })();
    return this.closing;
  }
}

export class Download {
  private settle!: (file: string | null) => void;
  private result = new Promise<string | null>((done) => {
    this.settle = done;
  });
  readonly file: string;
  discard = false;
  constructor(
    private context: Browser,
    readonly guid: string,
    private name: string,
  ) {
    if (!/^[a-f0-9-]+$/i.test(guid)) throw Error();
    this.file = join(context.folder, guid);
  }
  suggestedFilename() {
    return this.name;
  }
  path() {
    return this.result;
  }
  finish(success: boolean) {
    this.settle(success ? this.file : null);
    if (this.discard || !success) void this.delete().catch(() => {});
  }
  async cancel() {
    await this.context.pipe.send('Browser.cancelDownload', { guid: this.guid }).catch(() => {});
  }
  async delete() {
    await rm(this.file, { force: true });
    await rm(this.file + '.crdownload', { force: true });
  }
}

export class Page extends EventEmitter {
  session = '';
  frameId = '';
  frames = new Set<string>();
  children = new Map<string, string>();
  ready: Promise<void>;
  closed = false;
  private loaded = new Set<string>();
  private statuses = new Map<string, number>();
  private local?: string;
  constructor(
    readonly context: Browser,
    readonly id: string,
    public href: string,
  ) {
    super();
    this.ready = this.attach();
  }
  private async attach() {
    const { sessionId } = await this.context.pipe.send('Target.attachToTarget', {
      targetId: this.id,
      flatten: true,
    });
    this.session = sessionId;
    await this.send('Page.enable');
    await this.send('Network.enable');
    await this.send('Page.setLifecycleEventsEnabled', { enabled: true });
    await this.send('Target.setAutoAttach', {
      autoAttach: true,
      flatten: true,
      waitForDebuggerOnStart: false,
    });
    const { frameTree } = await this.send('Page.getFrameTree');
    this.frameId = frameTree.frame.id;
    this.frames.add(this.frameId);
    const config = this.context.config;
    // A popup can share its opener's renderer and locale override.
    await this.send('Emulation.setLocaleOverride', { locale: config.locale }).catch(() => {});
    await this.send('Emulation.setDeviceMetricsOverride', {
      ...config.viewport,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await this.send('Fetch.enable', {
      patterns: [{ urlPattern: 'http://*/*' }, { urlPattern: 'https://*/*' }],
    });
  }
  send(method: string, params: object = {}, session = this.session, ms?: number) {
    return this.context.pipe.send(method, params, session, ms);
  }
  event({ method, params }: Event) {
    switch (method) {
      case 'Target.attachedToTarget':
        if (params.targetInfo.type === 'iframe') {
          this.children.set(params.targetInfo.targetId, params.sessionId);
          this.frames.add(params.targetInfo.targetId);
        }
        break;
      case 'Page.frameAttached':
        this.frames.add(params.frameId);
        break;
      case 'Page.frameDetached':
        this.frames.delete(params.frameId);
        break;
      case 'Page.frameNavigated':
        this.frames.add(params.frame.id);
        if (!params.frame.parentId) {
          this.frameId = params.frame.id;
          this.href = params.frame.url;
          if (!params.frame.unreachableUrl) this.context.visited(this.href);
        }
        break;
      case 'Page.lifecycleEvent':
        if (params.name === 'DOMContentLoaded') {
          if (this.loaded.size > 512) this.loaded.clear();
          this.loaded.add(params.loaderId);
        }
        break;
      case 'Network.responseReceived':
        if (params.type === 'Document') {
          if (this.statuses.size > 512) this.statuses.clear();
          this.statuses.set(params.loaderId, params.response.status);
        }
        break;
      case 'Fetch.requestPaused':
        void this.request(params).catch(() => {});
        break;
    }
  }
  private async request(params: any) {
    const { requestId, request } = params;
    if (this.local && request.url === this.local + '/')
      return this.send('Fetch.fulfillRequest', {
        requestId,
        responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'text/html' }],
        body: Buffer.from('<!doctype html><title>Chrome Fleet</title><body></body>').toString('base64'),
      });
    try {
      if (this.local) throw Error();
      await this.context.guard(request.url);
      await this.send('Fetch.continueRequest', { requestId });
    } catch {
      await this.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
    }
  }
  async localDocument(origin: string) {
    this.local = origin;
    await this.send('Network.setBypassServiceWorker', { bypass: true });
    await this.send('Network.setCacheDisabled', { cacheDisabled: true });
  }
  async goto(url: string, { timeout: ms = 30000 }: { timeout?: number; waitUntil?: string } = {}) {
    const deadline = Date.now() + ms;
    const { loaderId, errorText } = await this.send('Page.navigate', { url }, this.session, ms);
    if (errorText) throw new Error(errorText);
    while (loaderId && !this.loaded.has(loaderId)) {
      if (this.closed || Date.now() >= deadline) throw timeout();
      await delay(25);
    }
    const status = this.statuses.get(loaderId) ?? 0;
    return { ok: () => status >= 200 && status < 300, status: () => status };
  }
  reload(options: { timeout: number }) {
    return this.goto(this.href, options);
  }
  url() {
    return this.href;
  }
  title() {
    return this.evaluate(() => document.title);
  }
  isClosed() {
    return this.closed;
  }
  locator(css: string) {
    return new Locator(this, { css });
  }
  locate(spec: LocatorSpec) {
    return new Locator(this, spec);
  }
  async world(frameId = this.frameId, session = this.session) {
    return (await this.send('Page.createIsolatedWorld', { frameId, worldName: 'fleet' }, session))
      .executionContextId as number;
  }
  async evaluate<T, A = undefined>(fn: (arg: A) => T, arg?: A): Promise<Awaited<T>> {
    const { result, exceptionDetails } = await this.send('Runtime.callFunctionOn', {
      functionDeclaration: fn.toString(),
      executionContextId: await this.world(),
      arguments: [{ value: arg }],
      returnByValue: true,
      awaitPromise: true,
    });
    if (exceptionDetails) throw Error('Page function failed');
    return result.value;
  }
  async screenshot(options: { type: 'png'; fullPage: boolean; timeout: number }) {
    const { cssContentSize: size } = await this.send('Page.getLayoutMetrics');
    if (options.fullPage && size.width * size.height > 64000000)
      throw new AgentError('ARTIFACT_TOO_LARGE', '页面截图过大');
    const { data } = await this.send(
      'Page.captureScreenshot',
      {
        format: 'png',
        fromSurface: true,
        captureBeyondViewport: options.fullPage,
        ...(options.fullPage
          ? { clip: { x: 0, y: 0, width: Math.ceil(size.width), height: Math.ceil(size.height), scale: 1 } }
          : {}),
      },
      this.session,
      options.timeout,
    );
    return Buffer.from(data, 'base64');
  }
  async bringToFront() {
    await this.send('Page.bringToFront');
  }
  async close() {
    if (!this.closed) await this.context.pipe.send('Target.closeTarget', { targetId: this.id });
    this.closed = true;
  }
  waitForEvent(name: 'popup', ms: number, trigger: () => Promise<void>): Promise<Page>;
  waitForEvent(name: 'download', ms: number, trigger: () => Promise<void>): Promise<Download>;
  async waitForEvent(name: string, ms: number, trigger: () => Promise<void>) {
    let received: Page | Download | undefined;
    let timer: NodeJS.Timeout;
    let resolveEvent: (value: Page | Download) => void;
    let fail: () => void;
    const event = new Promise<Page | Download>((resolve, reject) => {
      resolveEvent = (value) => {
        received = value;
        resolve(value);
      };
      fail = () => reject(timeout());
      timer = setTimeout(fail, ms);
      this.once(name, resolveEvent);
      this.once('closed', fail);
    });
    try {
      const [item] = await Promise.all([event, trigger()]);
      return item;
    } catch (error) {
      if (received instanceof Download) {
        received.discard = true;
        await received.cancel();
        await received.delete().catch(() => {});
      }
      throw error;
    } finally {
      clearTimeout(timer!);
      this.removeListener(name, resolveEvent!);
      this.removeListener('closed', fail!);
    }
  }
}
