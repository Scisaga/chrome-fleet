import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { fixture, fixtureToken, eventually } from "../integration/helpers/fleet.ts";

// Disposable control plane and fake Runner. This test never requests Google or any external platform.
const port = Number(process.env.FLEET_PLATFORM_QA_PORT || 19483);
const origin = `http://127.0.0.1:${port}`;
const output = resolve(process.env.FLEET_PLATFORM_QA_OUTPUT || ".tools/manual-accounts-20261022/e2e");
mkdirSync(output, { recursive: true });
const f = await fixture({ port, publicUrl: origin, allowedOrigins: ["http://127.0.0.1:8080"], webRoot: resolve("apps/web/dist") });
const browser = await chromium.launch({ executablePath: process.env.FLEET_QA_CHROME || "/usr/bin/google-chrome", headless: true });
let page, timer;
const accountRequests = [], externalRequests = [], errors = [];
try {
  const owner = (await f.request("POST", "/api/v1/google-accounts", { email: "manual-owner@example.test", password: "synthetic-only-password" })).json().data;
  const profile = (await f.request("POST", "/api/v1/profiles", { name: "人工确认合成实例", browserMode: "vnc", accountAlias: owner.email })).json().data;
  const autoOwner = (await f.request("POST", "/api/v1/google-accounts", { email: "automation-owner@example.test", password: "synthetic-only-password" })).json().data;
  const automation = (await f.request("POST", "/api/v1/profiles", { name: "自动化人工确认实例", browserMode: "automation", accountAlias: autoOwner.email })).json().data;
  const legacy = f.service.db.list("accounts").find(row => row.profileId === automation.id);
  f.service.db.set("accounts", legacy.id, { ...legacy, authState: "needs_login", lastVerificationSource: "account_page", lastCheckedAt: "2026-10-01T00:00:00Z" });
  const agent = f.service.agent.bind(f.service);
  f.service.agent = async (p, path, body, token, timeout) => {
    if (path.startsWith("/accounts/")) { accountRequests.push(path); throw new Error("account browser access is forbidden"); }
    return agent(p, path, body, token, timeout);
  };
  await f.app.listen({ host: "127.0.0.1", port });
  timer = setInterval(() => void f.service.tick(), 30);
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: "zh-CN", reducedMotion: "reduce" });
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => { if (/^https?:/.test(request.url()) && !request.url().startsWith(origin + "/")) externalRequests.push(new URL(request.url()).origin); });
  await page.goto(`${origin}/platforms`);
  await page.getByLabel("平台访问令牌").fill(fixtureToken);
  await page.getByRole("button", { name: "安全登录", exact: true }).click();
  await page.getByRole("heading", { name: "平台管理", exact: true }).waitFor();
  await page.getByRole("button", { name: "新增平台", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "新增平台" });
  for (const [label, value] of [["平台名称", "合成视频平台"], ["平台首页", "https://platform.example.test/"], ["登录入口", "https://platform.example.test/login"], ["账户设置页", "https://platform.example.test/settings"]])
    await editor.getByLabel(label, { exact: true }).fill(value);
  assert.equal(await editor.getByText("身份读取规则", { exact: true }).count(), 0);
  await editor.getByRole("button", { name: "保存平台", exact: true }).click();
  await editor.waitFor({ state: "hidden" });
  const platform = f.service.platforms.list().find(row => row.name === "合成视频平台"); assert.ok(platform);
  const x = f.service.platforms.create({ name: "X", homeUrl: "https://x.com/", loginUrl: "https://x.com/login", accountUrl: "https://x.com/settings/account", enabled: true });
  await page.goto(`${origin}/profiles/${profile.id}/accounts`);
  await page.getByRole("button", { name: "登记关联平台", exact: true }).click();
  const link = page.getByRole("dialog", { name: "登记关联平台" });
  await link.locator(`option[value="${x.id}"]`).waitFor({ state: "attached" });
  await link.getByLabel("关联平台", { exact: true }).selectOption(platform.id);
  await link.getByRole("checkbox").check();
  await link.getByRole("button", { name: "登记关联", exact: true }).click();
  await link.waitFor({ state: "hidden" });
  const row = page.locator(`.platform-account-row[data-platform-id="${platform.id}"]`);
  await row.getByText("待人工确认", { exact: true }).waitFor();
  await row.getByRole("button", { name: "确认已登录", exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: "人工确认平台登录" });
  await confirmation.getByLabel("平台账号 ID", { exact: true }).fill("uid-123");
  await confirmation.getByLabel("昵称（选填）", { exact: true }).fill("合成用户一");
  await confirmation.getByRole("checkbox").check();
  await confirmation.getByRole("button", { name: "保存人工确认", exact: true }).click();
  await confirmation.waitFor({ state: "hidden" });
  await row.getByText("已人工确认登录", { exact: true }).waitFor();
  await row.getByText("合成用户一", { exact: true }).waitFor();
  assert.equal(await row.getByRole("button", { name: "确认已登录", exact: true }).count(), 0);
  assert.equal(f.service.profile(profile.id).state, "stopped");
  assert.equal(f.service.db.list("jobs").length, 0);
  await row.getByRole("button", { name: "更新登录确认", exact: true }).click();
  await confirmation.waitFor();
  assert.equal(await confirmation.getByLabel("平台账号 ID", { exact: true }).getAttribute("readonly"), "");
  await confirmation.getByLabel("昵称（选填）", { exact: true }).fill("合成用户二");
  await confirmation.getByRole("checkbox").check();
  await confirmation.getByRole("button", { name: "保存人工确认", exact: true }).click();
  await confirmation.waitFor({ state: "hidden" });
  await row.getByText("合成用户二", { exact: true }).waitFor();
  await page.locator(".google-account-panel").getByRole("button", { name: "确认已登录", exact: true }).click();
  await eventually(() => f.service.google.binding(profile.id)?.confirmationState === "confirmed", "Google manually confirmed");
  await page.locator(".google-account-panel").getByRole("button", { name: "更新登录确认", exact: true }).waitFor();
  assert.equal(await page.locator(".google-account-panel").getByRole("button", { name: "确认已登录", exact: true }).count(), 0);
  await page.waitForFunction(() => [...document.querySelectorAll(".google-account-panel button")].some(button => button.textContent === "更新登录确认" && !button.disabled));
  for (const button of [row.getByRole("button", { name: "更新登录确认", exact: true }), page.locator(".google-account-panel").getByRole("button", { name: "更新登录确认", exact: true })]) {
    assert.equal(await button.evaluate(element => element.classList.contains("primary")), false, "confirmed actions are secondary");
    assert.notEqual(await button.evaluate(element => getComputedStyle(element).backgroundColor), "rgb(113, 96, 211)", "confirmed actions lose the primary background");
  }
  await page.screenshot({ path: `${output}/instance-manual-platforms.png`, fullPage: true });
  await page.goto(`${origin}/profiles/${automation.id}/accounts`);
  await page.locator(".google-account-panel").getByRole("button", { name: "确认已登录", exact: true }).click();
  await eventually(() => f.service.google.binding(automation.id)?.confirmationState === "confirmed", "automation also manual");
  assert.equal(f.service.db.get("accounts", legacy.id).historicalVerification.authState, "needs_login");
  await page.goto(`${origin}/accounts`);
  const directory = page.getByRole("article", { name: `账号 ${owner.email}`, exact: true });
  await directory.getByRole("button", { name: "更新登录确认", exact: true }).waitFor();
  assert.equal(await directory.getByRole("button", { name: "确认已登录", exact: true }).count(), 0);
  await directory.locator("summary").click();
  await directory.getByText("合成用户二", { exact: true }).waitFor();
  assert.equal(await directory.locator(".platform-account-row button").count(), 0, "platform confirmation lives only in instance details");
  await page.screenshot({ path: `${output}/directory-readonly-platforms.png`, fullPage: true });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const path of ["/platforms", "/profiles", `/profiles/${profile.id}/accounts`, `/profiles/${automation.id}/accounts`, "/accounts"]) {
      await page.goto(`${origin}${path}`);
      await page.locator("main h1").first().waitFor();
      if (path === "/platforms") {
        const card = page.locator(`.platform-config[data-platform-id="${x.id}"]`);
        await card.getByRole("heading", { name: "X", exact: true }).waitFor();
        await card.locator(".platform-title .platform-icon-x svg").waitFor();
        await page.locator(".platform-title .platform-icon-google svg").waitFor();
        assert.equal(await page.locator(`.platform-config[data-platform-id="${platform.id}"] .platform-icon-custom`).textContent(), "合");
        await page.evaluate(() => document.fonts.ready);
        assert.deepEqual(await card.locator("dd").allTextContents(), [x.homeUrl, x.accountUrl, x.loginUrl]);
        assert.equal(await card.locator(".panel-heading button").count(), 3);
        const { gap, height } = await card.evaluate(element => {
          const box = element.getBoundingClientRect();
          const above = [...element.parentElement.children].map(sibling => sibling.getBoundingClientRect())
            .filter(rect => rect.left === box.left && rect.bottom < box.top);
          return { gap: box.top - Math.max(...above.map(rect => rect.bottom)), height: box.height };
        });
        assert.ok(Math.abs(gap - 12) < 1, "cards should have a single 12px grid gap");
        assert.ok(height < 180, "platform actions should fit in the compact card header");
        await page.screenshot({ path: `${output}/platforms-${width}.png`, fullPage: true });
      }
      assert.equal(await page.getByRole("button", { name: /检测账户登录|重新检测/ }).count(), 0);
      assert.equal(await page.getByText("Google · 需要登录", { exact: true }).count(), 0);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
      assert.equal(overflow, false, `${width}px ${path}`);
      if (path === "/profiles") {
        const card = page.locator(`#profile-card-${profile.id}`);
        await card.locator(".card-account-entry .platform-icon-google").waitFor();
        assert.equal(await page.locator(".profile-card .platform-account-actions button").count(), 0);
        assert.doesNotMatch(await card.innerText(), /已人工确认|查看详情|合成视频平台/);
        assert.equal(await card.locator(".card-proxy").innerText(), "直连");
        await card.locator(".card-account-entry .platform-icon-custom").click();
        await page.waitForURL(`${origin}/profiles/${profile.id}/accounts`);
        await row.getByText("已人工确认登录", { exact: true }).waitFor();
      }
    }
    await page.screenshot({ path: `${output}/accounts-${width}.png`, fullPage: true });
  }
  // Manual confirmation is safe even while the person's desktop lease is active.
  const opened = await f.request("POST", `/api/v1/profiles/${profile.id}/platforms/${platform.id}/login`, {});
  assert.equal(opened.statusCode, 200, opened.body);
  await page.goto(`${origin}/profiles/${profile.id}/accounts`);
  await row.getByRole("button", { name: "更新登录确认", exact: true }).click();
  await confirmation.getByRole("checkbox").check();
  await confirmation.getByRole("button", { name: "保存人工确认", exact: true }).click();
  await confirmation.waitFor({ state: "hidden" });
  assert.equal(f.service.db.get("manual-sessions", opened.json().data.id).closed, false);
  const secondProfile = (await f.request("POST", "/api/v1/profiles", { name: "第二个人工接管实例", browserMode: "vnc" })).json().data;
  const secondOpened = await f.request("POST", `/api/v1/profiles/${secondProfile.id}/manual-sessions`, { explicitStart: true });
  assert.equal(secondOpened.statusCode, 201, secondOpened.body);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(`${origin}/profiles`);
    const panel = page.getByRole("region", { name: "远程桌面工作区", exact: true });
    const tabs = panel.getByRole("tablist", { name: "已打开的桌面" });
    await tabs.getByRole("tab", { name: secondProfile.name, exact: true }).waitFor();
    await tabs.getByRole("tab", { name: profile.name, exact: true }).waitFor();
    assert.equal(await panel.count(), 1);
    assert.equal(await tabs.getByRole("tab").count(), 2);
    assert.equal(await tabs.getByRole("tab", { selected: true }).count(), 0, "restored desktops stay minimized");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, `${width}px grouped takeover panel`);
    await page.screenshot({ path: `${output}/takeover-panel-${width}.png`, fullPage: true });
  }
  await f.request("DELETE", `/api/v1/manual-sessions/${secondOpened.json().data.id}`);
  await f.request("DELETE", `/api/v1/manual-sessions/${opened.json().data.id}`);
  await page.goto(`${origin}/profiles/${profile.id}/accounts`);
  await row.getByRole("button", { name: "解除关联", exact: true }).waitFor();
  assert.equal(await page.locator(".desktop-workspace").count(), 0, "no empty takeover panel after sessions close");
  await row.getByRole("button", { name: "解除关联", exact: true }).click();
  await page.getByText("尚未登记关联平台", { exact: true }).waitFor();
  for (const suffix of ["accounts/check", "google-login/check"]) assert.equal((await f.request("POST", `/api/v1/profiles/${automation.id}/${suffix}`, {})).statusCode, 410);
  assert.equal(f.service.profile(automation.id).state, "stopped");
  assert.equal(f.service.profile(profile.id).browserMode, "vnc");
  assert.equal(f.service.db.list("jobs").length, 0);
  assert.deepEqual(accountRequests, []); assert.deepEqual(externalRequests, []); assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true, scenarios: ["平台手动地址配置", "X 平台与卡片间距", "无检测规则", "VNC 关联登记", "人工填写唯一身份", "昵称更新", "原身份只读", "Google 双模式人工确认", "已确认按钮降级", "不启动浏览器或切换模式", "历史自动结果隔离", "账号目录与实例一致", "平台确认仅在详情页", "卡片无检测按钮", "1440/390px 布局", "人工租约不受确认影响", "多会话共用桌面标签栏", "无会话时隐藏面板", "解除关联", "旧检测接口停用", "零账号页面访问"], screenshots: output }));
} catch (error) {
  if (page) await page.screenshot({ path: `${output}/failure.png`, fullPage: true }).catch(() => {});
  throw error;
} finally {
  clearInterval(timer); await browser.close(); await f.close();
}
