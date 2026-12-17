import {
  FleetError,
  RuntimeAccessSchema,
  type RuntimeAccess,
  type Profile,
  type Capabilities,
} from '@chrome-fleet/contracts';
import type { Store } from '@chrome-fleet/core';

export function access(p: Profile): RuntimeAccess {
  return RuntimeAccessSchema.parse(p.runtimeAccess ?? {});
}
export function capabilityView(p: Profile, model: boolean): Capabilities {
  const policy = access(p),
    ext =
      p.health?.extension ??
      (p.state !== 'running' && p.runtimeImage ? { tabs: true, cookies: true, vision: true } : undefined);
  const native = p.browserMode === 'vnc';
  const platform = native
    ? !ext
      ? 'VNC_MODE_UNSUPPORTED'
      : p.state === 'running' && !ext.ready
        ? 'EXTENSION_UNAVAILABLE'
        : undefined
    : undefined;
  const cookie =
    platform ||
    (native && (!ext?.cookies || ext.origins?.length === 0 || !policy.cookieSites.length)
      ? 'COOKIE_PERMISSION_DENIED'
      : undefined);
  const vision =
    platform ||
    (!native || p.headless || !ext?.vision || ext.origins?.length === 0
      ? 'VISION_UNAVAILABLE'
      : !policy.visionOrigins.length
        ? 'ORIGIN_DENIED'
        : undefined);
  const desktop = vision || (!policy.externalRead ? 'DESKTOP_DISABLED' : undefined);
  const cap = (reason?: string) => (reason ? { available: false, reason } : { available: true });
  return {
    cookiesRead: cap(cookie),
    cookiesWrite: cap(cookie || (native && !policy.cookieWrite ? 'COOKIE_PERMISSION_DENIED' : undefined)),
    storageState: cap(native ? 'VNC_MODE_UNSUPPORTED' : undefined),
    tabs: cap(platform || (native && (!ext?.tabs || !policy.tabs) ? 'TABS_DISABLED' : undefined)),
    visionRead: cap(vision || (!model ? 'LLM_NOT_CONFIGURED' : undefined)),
    visionWrite: cap(
      vision || (!model ? 'LLM_NOT_CONFIGURED' : !policy.visionInput ? 'VISION_INPUT_DISABLED' : undefined),
    ),
    desktopRead: cap(desktop),
    desktopControl: cap(desktop || (!policy.externalControl ? 'DESKTOP_CONTROL_DISABLED' : undefined)),
  };
}
export function cookieSites(p: Profile) {
  const sites = access(p).cookieSites;
  return sites === '*' ? ['*'] : sites;
}
export function checkCookieScope(p: Profile, body: { domains?: string[]; urls?: string[] }) {
  const granted = cookieSites(p);
  if (granted.includes('*')) return;
  const normalize = (s: string) => s.replace(/^\./, '').toLowerCase();
  const requested = body.domains?.length ? body.domains : body.urls?.map((s) => new URL(s).hostname);
  if (
    !requested?.length ||
    !requested.every((site) => granted.some((g) => ('.' + normalize(site)).endsWith('.' + normalize(g))))
  )
    throw new FleetError(
      'COOKIE_PERMISSION_DENIED',
      '当前授权未覆盖导出范围，请指定已授权域名或调整实例授权',
      403,
    );
}
export function requireCredential(db: Store, principal: string, pid: string, ...required: string[]) {
  const c = db.get('credentials', principal);
  if (
    !c ||
    c.revoked ||
    (c.expiresAt && !(Date.parse(c.expiresAt) > Date.now())) ||
    !(c.profiles.includes('*') || c.profiles.includes(pid)) ||
    !(c.scopes.includes('admin') || required.every((s) => c.scopes.includes(s)))
  )
    throw new FleetError('SCOPE_DENIED', '任务授权已失效或超出实例范围', 403);
}
