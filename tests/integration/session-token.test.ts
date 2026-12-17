import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import test from "node:test";
import { fixture, fixtureToken } from "./helpers/fleet.js";

const path = "/api/v1/session/token/reveal";
const origin = "http://127.0.0.1:8080";

async function webSession(f: Awaited<ReturnType<typeof fixture>>, token: string) {
  const login = await f.request("POST", "/api/v1/session", { token }, "");
  assert.equal(login.statusCode, 200);
  const cookie = login.cookies.find(c => c.name === "fleet_session");
  assert.ok(cookie);
  const headers = { cookie: `fleet_session=${cookie.value}`, origin, "x-csrf-token": login.json().data.csrfToken };
  const restored = await f.request("GET", "/api/v1/session", undefined, "", headers);
  for (const response of [login, restored]) {
    assert.equal(response.json().data.canRevealToken, token === fixtureToken);
    assert.ok(!response.body.includes(token) && !response.body.includes(fixtureToken));
  }
  return headers;
}

test("only a same-origin bootstrap admin Web session with CSRF may reveal the token", async () => {
  const f = await fixture();
  try {
    const headers = await webSession(f, fixtureToken);
    assert.equal((await f.request("POST", path, {}, "")).statusCode, 401);
    assert.equal((await f.request("POST", path, {}, fixtureToken, headers)).statusCode, 403);
    assert.equal((await f.request("POST", path, {}, "", { ...headers, "x-csrf-token": "wrong" })).json().code, "CSRF_REJECTED");
    assert.equal((await f.request("POST", path, {}, "", { cookie: headers.cookie, origin })).json().code, "CSRF_REJECTED");
    assert.equal((await f.request("POST", path, {}, "", { cookie: headers.cookie, "x-csrf-token": headers["x-csrf-token"] })).json().code, "ORIGIN_REJECTED");
    assert.equal((await f.request("POST", path, { credentialId: "bootstrap" }, "", headers)).statusCode, 400);
    for (const scope of ["admin", "read"]) {
      const issued = f.auth.issue([scope], ["*"], new Date(Date.now() + 60_000).toISOString());
      const restricted = await webSession(f, issued.token);
      const denied = await f.request("POST", path, {}, "", restricted);
      assert.equal(denied.statusCode, 403);
      assert.ok(!denied.body.includes(fixtureToken));
    }
    await f.request("DELETE", "/api/v1/credentials/bootstrap");
    assert.equal((await f.request("POST", path, {}, "", headers)).statusCode, 401);
  } finally { await f.close(); }
});

test("token disclosure checks the mounted file each time, never caches or audits plaintext", async () => {
  const f = await fixture();
  try {
    const headers = { ...await webSession(f, fixtureToken), "idempotency-key": "repeated-key" };
    const reveal = () => f.request("POST", path, {}, "", headers);
    const result = await reveal();
    assert.equal(result.statusCode, 200);
    assert.equal(result.headers["cache-control"], "no-store");
    assert.equal(result.json().data.token, fixtureToken);
    const replacement = "unrelated-credential-must-never-be-returned";
    await writeFile(f.config.bootstrapTokenFile, replacement);
    const mismatch = await reveal();
    assert.equal(mismatch.statusCode, 409);
    assert.ok(!mismatch.body.includes(replacement) && !mismatch.body.includes(fixtureToken));
    await rm(f.config.bootstrapTokenFile);
    assert.equal((await reveal()).json().code, "TOKEN_UNAVAILABLE");
    const audit = f.service.db.list<{ action: string; result: string }>("audit");
    assert.deepEqual(audit.filter(row => row.action === "platform_token_reveal").map(row => row.result),
      ["succeeded", "failed", "failed"]);
    assert.ok(!JSON.stringify(audit).includes(fixtureToken) && !JSON.stringify(audit).includes(replacement));
    assert.equal(f.service.db.db.prepare("SELECT * FROM idempotency").all().length, 0);
  } finally { await f.close(); }
});
