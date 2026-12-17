'use strict';
const api = 'com.chrome_fleet.agent';
let port,
  identity,
  fence = 0;
const cache = new Map();
function open() {
  if (port) return;
  const connection = chrome.runtime.connectNative(api);
  port = connection;
  connection.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    port = undefined;
    setTimeout(open, 1000);
  });
  connection.onMessage.addListener((message) => {
    if (message.v !== 1) return;
    if (message.op === 'hello') {
      identity = message.instance;
      connection.postMessage({
        v: 1,
        op: 'ready',
        instance: identity,
        id: chrome.runtime.id,
        version: chrome.runtime.getManifest().version,
      });
      return;
    }
    if (
      !identity ||
      message.instance !== identity ||
      !Number.isSafeInteger(message.fence) ||
      message.fence < fence ||
      !message.task ||
      !message.id
    )
      return;
    fence = message.fence;
    const key = [identity, fence, message.task, message.id].join('/');
    if (!cache.has(key)) {
      if (cache.size >= 4) cache.delete(cache.keys().next().value);
      cache.set(
        key,
        dispatch(message).catch((error) => ({ error: error.code || 'EXTENSION_OPERATION_FAILED' })),
      );
      setTimeout(() => cache.delete(key), 60000);
    }
    cache
      .get(key)
      .then((result) => {
        if (port !== connection) return;
        const body = JSON.stringify(result);
        const length = body.length;
        for (let i = 0; i < length; i += 120000) {
          connection.postMessage({
            v: 1,
            instance: identity,
            id: message.id,
            task: message.task,
            fence: message.fence,
            offset: i,
            length,
            data: body.slice(i, i + 120000),
          });
        }
      })
      .catch(() => connection.disconnect());
  });
}
chrome.runtime.onUpdateAvailable.addListener(() => chrome.runtime.reload());
chrome.runtime.onStartup.addListener(open);
chrome.runtime.onInstalled.addListener(open);
chrome.alarms.onAlarm.addListener(open);
chrome.alarms.create('reconnect', { periodInMinutes: 0.5 });
open();
function fail(code) {
  throw Object.assign(new Error(), { code });
}
const domain = (s) => s.toLowerCase().replace(/^\./, '');
const matches = (host, allowed) =>
  allowed.some(
    (item) => item === '*' || domain(host) === domain(item) || domain(host).endsWith('.' + domain(item)),
  );

async function cookieAccess(scope, hosts) {
  if (!scope.length || (!hosts.length && !scope.includes('*')) || hosts.some((host) => !matches(host, scope)))
    fail('COOKIE_PERMISSION_DENIED');
  const origins = (hosts.length ? hosts : ['*']).flatMap((host) => {
    const pattern = host === '*' ? '*' : /^\d+(\.\d+){3}$/.test(host) ? host : '*.' + domain(host);
    return ['http://' + pattern + '/*', 'https://' + pattern + '/*'];
  });
  if (!(await chrome.permissions.contains({ permissions: ['cookies'], origins })))
    fail('COOKIE_PERMISSION_DENIED');
  const stores = await chrome.cookies.getAllCookieStores();
  // This extension cannot run in incognito. Verify the regular store also
  // owns a normal tab rather than taking the first returned store.
  const store = stores.find((s) => s.id === '0');
  const tabs = await chrome.tabs.query({});
  if (!store || !tabs.some((t) => !t.incognito && store.tabIds.includes(t.id)))
    fail('COOKIE_STORE_UNAVAILABLE');
  return store.id;
}
async function read({ scope, filter }) {
  const hosts = filter.domains?.length
    ? filter.domains
    : (filter.urls || []).map((url) => new URL(url).hostname);
  const storeId = await cookieAccess(scope, hosts);
  const cookies = [];
  // An empty partitionKey is required for BOTH plain and CHIPS cookies.
  const urls = (filter.urls || []).map((raw) => new URL(raw));
  const onlyUrls = !filter.domains?.length && urls.length;
  // A URL also selects matching cookies on parent domains. Never present a
  // partial result as an empty or complete URL export.
  const selected = filter.domains?.length ? filter.domains : [undefined];
  const seen = new Set();
  for (const site of selected) {
    const query = { storeId, partitionKey: {} };
    if (site) query.domain = domain(site);
    for (const c of await chrome.cookies.getAll(query)) {
      if (c.storeId !== storeId) fail('COOKIE_STORE_UNAVAILABLE');
      if (
        urls.length &&
        !urls.some(
          (url) =>
            matches(url.hostname, [c.domain]) &&
            url.pathname.startsWith(c.path) &&
            (!c.secure ||
              url.protocol === 'https:' ||
              /^(?:127\.\d+\.\d+\.\d+|\[::1\]|(?:.*\.)?localhost)$/.test(url.hostname)),
        )
      )
        continue;
      if (!matches(c.domain, scope)) {
        if (onlyUrls) fail('COOKIE_PERMISSION_DENIED');
        continue;
      }
      const key = JSON.stringify([c.name, c.domain, c.path, c.partitionKey]);
      if (!seen.has(key)) cookies.push(c);
      seen.add(key);
    }
  }
  await cookieAccess(scope, hosts);
  return { cookies };
}
async function write({ scope, cookie: c, remove }) {
  const storeId = await cookieAccess(scope, [c.domain]);
  const details = {
    storeId,
    name: c.name,
    value: c.value,
    path: c.path,
    url: 'https://' + domain(c.domain) + c.path,
    secure: c.secure,
    httpOnly: c.httpOnly,
    sameSite: { None: 'no_restriction', Strict: 'strict', Lax: 'lax' }[c.sameSite],
  };
  if (c.domain.startsWith('.')) details.domain = c.domain;
  if (remove || c.expires !== -1) details.expirationDate = remove ? 1 : c.expires;
  if (c.partitionKey)
    details.partitionKey = {
      topLevelSite: c.partitionKey,
      hasCrossSiteAncestor: c._crHasCrossSiteAncestor ?? true,
    };
  const cookie = await chrome.cookies.set(details);
  if (!remove && !cookie) fail('COOKIE_WRITE_FAILED');
  return { cookie };
}
const page = (tab) => ({
  id: tab.id,
  windowId: tab.windowId,
  url: tab.url || '',
  title: tab.title || '',
  active: tab.active,
});
async function tabOperation({ action, id, url, timeout }) {
  const tabs = (await chrome.tabs.query({ windowType: 'normal' })).filter((t) => !t.incognito);
  const focused = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
  const tab = tabs.find((t) => (id === undefined ? t.active && t.windowId === focused.id : t.id === id));
  if (action === 'pages')
    return tabs.map((t) => ({ ...page(t), active: t.active && t.windowId === focused.id }));
  if (!tab) fail('PAGE_NOT_FOUND');
  if (url && url !== 'about:blank' && !/^https?:\/\//i.test(url)) fail('NAVIGATION_FAILED');
  if (action === 'switchPage') {
    await chrome.windows.update(tab.windowId, { focused: true });
    return page(await chrome.tabs.update(tab.id, { active: true }));
  }
  if (action === 'closePage') {
    if (id === undefined || tabs.length <= 1) fail('WINDOW_AMBIGUOUS');
    await chrome.tabs.remove(tab.id);
    return page(tab);
  }
  if (action !== 'goto' && action !== 'newPage') fail('NAVIGATION_FAILED');
  const target =
    action === 'newPage'
      ? await chrome.tabs.create({ windowId: tab.windowId, active: true, url: 'about:blank' })
      : tab;
  if (!url) return page(target);
  return new Promise((resolve, reject) => {
    const finish = (error, value) => {
      clearTimeout(timer);
      chrome.webNavigation.onCompleted.removeListener(completed);
      chrome.webNavigation.onErrorOccurred.removeListener(failed);
      if (error) reject({ code: error });
      else resolve(value);
    };
    const timer = setTimeout(() => finish('BROWSER_TIMEOUT'), timeout);
    const isTarget = (e) => e.tabId === target.id && e.frameId === 0;
    const completed = async (e) => {
      if (!isTarget(e) || (url !== 'about:blank' && e.url === 'about:blank')) return;
      try {
        finish(null, page(await chrome.tabs.get(target.id)));
      } catch {
        finish('PAGE_NOT_FOUND');
      }
    };
    const failed = (e) => {
      if (isTarget(e)) finish('NAVIGATION_FAILED');
    };
    chrome.webNavigation.onCompleted.addListener(completed);
    chrome.webNavigation.onErrorOccurred.addListener(failed);
    chrome.tabs.update(target.id, { url }).catch(() => finish('NAVIGATION_FAILED'));
  });
}
async function dispatch({ op, args }) {
  if (op === 'status') {
    const { permissions, origins } = await chrome.permissions.getAll();
    return {
      cookies: permissions.includes('cookies'),
      tabs: permissions.includes('tabs'),
      vision: permissions.includes('scripting'),
      origins,
    };
  }
  if (op === 'cookies.read') return read(args);
  if (op === 'cookies.write') return write(args);
  if (op === 'tab') return tabOperation(args);
  if (op === 'view') return inspectView(args);
  fail('EXTENSION_OPERATION_FAILED');
}

// This fixed isolated-world check returns geometry and permission decisions.
// It never returns page text, field contents, storage or script results.
async function inspectView({ origins, action }) {
  const wins = await chrome.windows.getAll({ windowTypes: ['normal', 'popup'] });
  const focused = wins.find((w) => w.focused && w.type === 'normal' && !w.incognito);
  if (!focused) fail('WINDOW_AMBIGUOUS');
  const [tab] = await chrome.tabs.query({ windowId: focused.id, active: true });
  if (!tab || tab.incognito || tab.status !== 'complete' || tab.pendingUrl) fail('FRAME_STALE');
  const url = new URL(tab.url);
  if (!origins.includes(url.origin) || !['http:', 'https:'].includes(url.protocol)) fail('ORIGIN_DENIED');
  if (
    /accounts\.google\.|(?:login|sign[-_]?in|auth|challenge|captcha|verify|checkout|payment|passkey|otp)/i.test(
      url.hostname + url.pathname,
    )
  )
    fail('HUMAN_REQUIRED');
  const [state] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    world: 'ISOLATED',
    args: [action ?? null],
    func: (action) => {
      if (
        !document.hasFocus() ||
        document.visibilityState !== 'visible' ||
        window.devicePixelRatio !== 1 ||
        document.fullscreenElement ||
        window.visualViewport?.scale !== 1
      )
        return { error: 'FRAME_STALE' };
      if (
        document.querySelector(
          'iframe,object,embed,input[type=password],input[autocomplete="one-time-code"],input[autocomplete^="cc-"],[id*="captcha" i]',
        ) ||
        /验证码|登录验证|二次验证|两步验证|登录|登入|注册|密码|sign[ -]in|log[ -]in|one.time (code|password)|verify your|captcha|authentication code/i.test(
          document.body.innerText,
        )
      )
        return { error: 'HUMAN_REQUIRED' };
      const editable = (el) =>
        el?.matches('textarea,input:is([type=text],[type=search],:not([type]))') &&
        !el.disabled &&
        !el.readOnly &&
        !/(password|otp|token|secret|pin|auth|card|verification)/i.test(
          [el.name, el.id, el.autocomplete].join(' '),
        );
      if (action?.action === 'click') {
        const target = document.elementFromPoint(action.x, action.y)?.closest('button,input,textarea');
        if (
          !editable(target) &&
          !(
            target?.matches('button[type=button],input[type=button]') &&
            /^(?:preview|预览|查看预览|show preview)$/i.test((target.innerText || target.value || '').trim())
          )
        )
          return { error: 'HUMAN_REQUIRED' };
      }
      if (action?.action === 'input' && !editable(document.activeElement)) return { error: 'HUMAN_REQUIRED' };
      return {
        origin: location.origin,
        width: innerWidth,
        height: innerHeight,
        left: screenX + Math.floor((outerWidth - innerWidth) / 2),
        top: screenY + outerHeight - innerHeight,
        scrollX,
        scrollY,
      };
    },
  });
  const view = state?.result;
  if (!view || view.error) fail(view?.error || 'FRAME_STALE');
  if (view.origin !== url.origin || !state.documentId) fail('FRAME_STALE');
  return { ...view, documentId: state.documentId, tabId: tab.id, windowId: focused.id };
}
