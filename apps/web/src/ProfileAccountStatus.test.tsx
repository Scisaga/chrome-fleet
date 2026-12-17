import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { PlatformAccount, Profile } from "./api";
import { ProfileCardFooter, ProfileConfirmationSummary } from "./ProfileAccountStatus";

const binding = { accountId: "google_fixture", email: "fixture@example.test", confirmationState: "unconfirmed" as const };
const profile = (overrides: Partial<Profile>) => ({ id: "cf_fixture", name: "合成实例", googleBinding: binding, ...overrides }) as Profile;
const entry = (value: Profile) => renderToStaticMarkup(<ProfileCardFooter profile={value} onOpen={() => {}} />);

test("confirmed Google bindings stay accessible as an icon in either browser mode", () => {
  for (const browserMode of ["vnc", "automation"] as const) {
    const html = entry(profile({ browserMode, googleBinding: { ...binding, confirmationState: "confirmed", lastConfirmedAt: "2026-10-18T01:02:00.000Z" } }));
    assert.match(html, /data-confirmation="confirmed"/);
    assert.match(html, /platform-icon-google/);
    assert.match(html, /查看账号状态，Google/);
    assert.doesNotMatch(html, /人工确认|查看详情|platform-pending|Google 登录|兼容入口/);
  }
});

test("automated authentication and old timestamps cannot become manual confirmation", () => {
  for (const browserMode of ["vnc", "automation"] as const) {
    const html = entry(profile({ browserMode,
      googleBinding: { ...binding, lastConfirmedAt: "2026-10-18T01:02:00.000Z" },
      accounts: [{ id: "account_fixture", provider: "google", alias: "fixture", expectedIdentity: binding.email, authState: "authenticated", lastCheckedAt: "2026-10-18T01:03:00.000Z" }],
    }));
    assert.match(html, /data-confirmation="unconfirmed"/);
    assert.match(html, /platform-pending/);
    assert.doesNotMatch(html, /已人工确认登录|已验证登录/);
  }
});

test("metadata access stays available in headless and transitional instances, while missing associations are explicit", () => {
  const pending = entry(profile({ browserMode: "automation", headless: true, state: "updating" }));
  assert.match(pending, /Google（待确认）/);
  assert.doesNotMatch(pending, /disabled/);
  const missing = entry(profile({ googleBinding: undefined }));
  assert.match(missing, /账号关联待完善/);
  assert.match(missing, /查看账号/);
  assert.doesNotMatch(missing, /已人工确认登录|前往确认|platform-icon-google/);
});

test("platform icons use local brands, a custom initial, and a compact overflow count", () => {
  const platforms = ["哔哩哔哩", "GitHub", "X", "示例平台"].map((platformName, index) => ({
    id: String(index), platformName, enabled: index !== 2, confirmationState: "confirmed",
    accountUrl: index === 0 ? "https://account.bilibili.com/settings" : "https://example.test/",
  })) as PlatformAccount[];
  const icons = entry(profile({ platformAccounts: platforms.slice(0, 3) }));
  for (const brand of ["google", "bilibili", "github", "x"]) assert.match(icons, new RegExp(`platform-icon-${brand}`));
  assert.match(icons, /X（已停用）/);
  assert.doesNotMatch(icons, /已人工确认|<img|https:\/\//);
  const crowded = entry(profile({ platformAccounts: platforms }));
  assert.match(crowded, />\+2</);
  assert.match(crowded, /X（已停用）、示例平台/);
  const custom = entry(profile({ platformAccounts: platforms.slice(-1), archived: true }));
  assert.match(custom, /platform-icon-custom"[^>]*>示</);
  assert.doesNotMatch(custom, /<button/);
});

test("the proxy summary only exposes the endpoint and marks unapplied changes", () => {
  const proxy = { enabled: true, scheme: "https", host: "2001:db8::1", port: 8080, version: 2, appliedVersion: 1,
    username: "secret-user", password: "secret-password", bypass: "private.example.test" };
  const html = entry(profile({ proxy }));
  assert.match(html, /https:\/\/\[2001:db8::1\]:8080，待重启生效/);
  assert.match(html, />HTTPS</);
  assert.doesNotMatch(html, /secret|private/);
  const direct = entry(profile({ proxy: { ...proxy, enabled: false, appliedVersion: 2 } }));
  assert.match(direct, />直连</);
  assert.doesNotMatch(direct, /2001:|8080|HTTPS|待重启|secret|private/);
  assert.match(entry(profile({})), />直连</);
});

test("automation details preserve manual confirmation records and guide unconfirmed instances to manual confirmation", () => {
  const render = (value: Profile) => renderToStaticMarkup(<ProfileConfirmationSummary profile={value} onOpenSettings={() => {}} />);
  const confirmed = render(profile({ browserMode: "automation", googleBinding: { ...binding, confirmationState: "confirmed", lastConfirmedAt: "2026-10-18T01:02:00.000Z" } }));
  assert.match(confirmed, /已人工确认登录/);
  assert.match(confirmed, /人工确认时间/);
  assert.match(confirmed, /fixture@example.test/);
  assert.doesNotMatch(confirmed, /前往实例设置|尚未进行人工确认/);
  const pending = render(profile({ browserMode: "automation" }));
  assert.match(pending, /待人工确认登录/);
  assert.match(pending, /桌面完成登录/);
  assert.match(pending, /前往实例设置/);
  assert.doesNotMatch(pending, /人工确认时间/);
});

test("retired account-page results cannot override manual confirmation on any card", () => {
  const value = profile({ browserMode: "automation", googleBinding: { ...binding, confirmationState: "confirmed", lastConfirmedAt: "2026-10-01T01:02:00.000Z" },
    accounts: [{ id: "account_google", provider: "google", alias: "fixture", expectedIdentity: "fixture@example.test", authState: "needs_login", lastVerificationSource: "account_page", lastCheckedAt: "2026-10-22T01:00:00.000Z" }] });
  const html = entry(value);
  assert.match(html, /data-confirmation="confirmed"/);
  assert.doesNotMatch(html, /Google · 需要登录/);
  const history = renderToStaticMarkup(<ProfileConfirmationSummary profile={value} onOpenSettings={() => {}} />);
  assert.match(history, /已人工确认登录/);
  assert.match(history, /人工确认时间/);
});

test("returning to ordinary Chrome displays manual confirmation instead of an old automated failure", () => {
  const html = entry(profile({ browserMode: "vnc", googleBinding: { ...binding, confirmationState: "confirmed", lastConfirmedAt: "2026-10-01T01:02:00.000Z" },
    accounts: [{ id: "account_google", provider: "google", alias: "fixture", expectedIdentity: "fixture@example.test", authState: "needs_login", lastVerificationSource: "account_page", lastCheckedAt: "2026-10-22T01:00:00.000Z" }] }));
  assert.match(html, /data-confirmation="confirmed"/);
  assert.doesNotMatch(html, /Google · 需要登录/);
});
