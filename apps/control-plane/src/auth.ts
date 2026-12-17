import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Store, hash, id, now } from "@chrome-fleet/core";
import { FleetError, type Scope } from "@chrome-fleet/contracts";
import type { FastifyRequest } from "fastify";
export interface Principal {
  id: string;
  scopes: string[];
  profiles: string[];
  expiresAt?: string;
  revoked?: boolean;
  csrfToken?: string;
  sessionId?: string;
}
export class Auth {
  constructor(
    public db: Store,
    private readonly tokenFile: string,
  ) {
    const token = readFileSync(tokenFile, "utf8").trim();
    if (token.length < 32) throw new Error("平台凭证长度不足32");
    if (!db.get("credentials", "bootstrap"))
      db.set("credentials", "bootstrap", {
        id: "bootstrap",
        hash: hash(token),
        scopes: ["admin"],
        profiles: ["*"],
        createdAt: now(),
      });
  }
  token(token: string): Principal {
    const digest = hash(token);
    const c = this.db
      .list<any>("credentials")
      .find(
        (c) =>
          c.hash === digest &&
          !c.revoked &&
          (!c.expiresAt || Date.parse(c.expiresAt) > Date.now()),
      );
    if (!c) throw new FleetError("UNAUTHORIZED", "平台凭证无效或已过期", 401);
    return {
      id: c.id,
      scopes: c.scopes,
      profiles: c.profiles,
      expiresAt: c.expiresAt,
    };
  }
  authenticate(req: FastifyRequest): Principal {
    const bearer = req.headers.authorization;
    if (bearer?.startsWith("Bearer ")) return this.token(bearer.slice(7));
    const sid = (req as any).cookies?.fleet_session;
    if (sid) {
      const s = this.db.get<any>("sessions", hash(sid));
      if (s && Date.parse(s.expiresAt) > Date.now()) {
        const c = this.db.get<any>("credentials", s.credentialId);
        if (
          c &&
          !c.revoked &&
          (!c.expiresAt || Date.parse(c.expiresAt) > Date.now())
        )
          return { ...c, sessionId: hash(sid), csrfToken: s.csrfToken };
      }
    }
    throw new FleetError("UNAUTHORIZED", "请先登录 Chrome Fleet", 401);
  }
  require(p: Principal, scope: Scope, profileId?: string) {
    if (!p.scopes.includes("admin") && !p.scopes.includes(scope))
      throw new FleetError("SCOPE_DENIED", `缺少 ${scope} 权限`, 403);
    if (
      profileId &&
      !p.profiles.includes("*") &&
      !p.profiles.includes(profileId)
    )
      throw new FleetError("PROFILE_DENIED", "无权访问此实例", 403);
  }
  canRevealToken(p: Principal) {
    return !!p.sessionId && p.id === "bootstrap" && p.scopes.includes("admin") && p.profiles.includes("*");
  }
  revealToken(p: Principal) {
    if (!this.canRevealToken(p))
      throw new FleetError("TOKEN_REVEAL_DENIED", "仅使用初始管理员令牌登录的会话可查看该令牌", 403);
    // The mounted file may have changed independently of the active credential.
    let token: string;
    try {
      token = readFileSync(this.tokenFile, "utf8").trim();
    } catch {
      throw new FleetError("TOKEN_UNAVAILABLE", "无法读取平台令牌，请检查服务器配置", 409);
    }
    if (hash(token) !== this.db.get<{ hash: string }>("credentials", p.id)?.hash)
      throw new FleetError("TOKEN_UNAVAILABLE", "令牌文件与当前登录凭证不匹配，请检查服务器配置", 409);
    return token;
  }
  login(token: string) {
    const c = this.token(token),
      sid = randomBytes(32).toString("base64url"),
      sessionId = hash(sid),
      csrfToken = randomBytes(24).toString("base64url");
    this.db.set("sessions", sessionId, {
      id: sessionId,
      credentialId: c.id,
      csrfToken,
      expiresAt: new Date(Date.now() + 8 * 3600000).toISOString(),
    });
    return { sid, csrfToken, canRevealToken: this.canRevealToken({ ...c, sessionId }) };
  }
  issue(scopes: string[], profiles: string[], expiresAt: string) {
    const token = randomBytes(32).toString("base64url"),
      cid = id("cred");
    this.db.set("credentials", cid, {
      id: cid,
      hash: hash(token),
      scopes,
      profiles,
      expiresAt,
      createdAt: now(),
      revoked: false,
    });
    return { id: cid, token, scopes, profiles, expiresAt };
  }
  csrf(req: FastifyRequest, p: Principal) {
    if (p.sessionId && !["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      const provided = req.headers["x-csrf-token"];
      if (typeof provided !== "string" || provided !== p.csrfToken)
        throw new FleetError("CSRF_REJECTED", "CSRF 校验失败，请重新登录", 403);
    }
  }
}
