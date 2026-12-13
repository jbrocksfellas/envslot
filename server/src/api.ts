import { Hono } from "hono";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { AppError, projectPath, type Actor, type Core, type FileKind, type Role, type Scope } from "./core";
import { b64decode, b64encode } from "./crypto";

const SESSION_COOKIE = "envslot_session";
const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export type ApiEnv = { Variables: { core: Core; actor: Actor; ip: string } };

const str = (v: unknown, field: string, required = true): string => {
  if (typeof v === "string") return v.trim();
  if (!required && (v === undefined || v === null)) return "";
  throw new AppError(400, `"${field}" must be a string`);
};

async function body(c: Context): Promise<Record<string, unknown>> {
  try {
    const j = await c.req.json();
    if (j && typeof j === "object") return j as Record<string, unknown>;
  } catch {}
  throw new AppError(400, "invalid JSON body");
}

const q = (c: Context, key: string) => {
  const v = c.req.query(key);
  if (!v) throw new AppError(400, `missing ?${key}=`);
  return v;
};

export function bearer(c: Context): string {
  const h = c.req.header("authorization") ?? "";
  return h.toLowerCase().startsWith("bearer ") ? h.slice(7).trim() : "";
}

function sameOrigin(c: Context): boolean | null {
  const origin = c.req.header("origin");
  if (!origin) return c.req.header("sec-fetch-site") === "cross-site" ? false : null;
  const host = c.req.header("x-forwarded-host") ?? c.req.header("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

const isHttps = (c: Context) => new URL(c.req.url).protocol === "https:" || c.req.header("x-forwarded-proto") === "https";

function startSession(c: Context, token: string) {
  setCookie(c, SESSION_COOKIE, token, { httpOnly: true, secure: isHttps(c), sameSite: "Strict", path: "/", maxAge: 7 * 86400 });
}

const publicUser = (u: { username: string; is_admin: number }) => ({ username: u.username, is_admin: !!u.is_admin });

export function apiRoutes() {
  const api = new Hono<ApiEnv>();

  api.use("*", async (c, next) => {
    if (UNSAFE.has(c.req.method) && sameOrigin(c) === false) throw new AppError(403, "cross-origin request blocked");
    await next();
  });

  api.get("/health", (c) => c.json({ ok: true, features: ["mcp", "personal-envs"] }));

  api.get("/setup", async (c) => c.json({ needs_setup: await c.var.core.needsSetup(), setup_enabled: !!c.var.core.opts.setupToken }));

  api.post("/setup", async (c) => {
    const b = await body(c);
    const username = str(b.username, "username");
    const password = str(b.password, "password", false);
    await c.var.core.setup(str(b.setup_token, "setup_token"), username, password);
    const res = await c.var.core.login(username, password, "session", "web", c.var.ip);
    startSession(c, res.token);
    return c.json(publicUser(res.user), 201);
  });

  api.post("/session", async (c) => {
    const b = await body(c);
    const res = await c.var.core.login(str(b.username, "username"), str(b.password, "password", false), "session", "web", c.var.ip);
    startSession(c, res.token);
    return c.json(publicUser(res.user));
  });

  api.post("/login", async (c) => {
    const b = await body(c);
    const res = await c.var.core.login(str(b.username, "username"), str(b.password, "password"), "cli", str(b.name, "name", false), c.var.ip);
    return c.json({ token: res.token, user: publicUser(res.user) });
  });

  api.post("/device/start", async (c) => {
    const b = await body(c);
    const res = await c.var.core.startDeviceLogin(str(b.name, "name", false), c.var.ip);
    return c.json({
      device_code: res.deviceCode,
      user_code: res.userCode,
      verification_path: "/device",
      expires_in: res.expiresIn,
      interval: res.interval,
    });
  });

  api.post("/device/poll", async (c) => {
    const b = await body(c);
    const res = await c.var.core.pollDeviceLogin(str(b.device_code, "device_code"), c.var.ip);
    if (res.status === "pending") return c.json({ status: "pending" });
    return c.json({ status: "approved", token: res.token, user: publicUser(res.user) });
  });

  api.use("*", async (c, next) => {
    let raw = bearer(c);
    const viaCookie = !raw;
    if (viaCookie) raw = getCookie(c, SESSION_COOKIE) ?? "";
    const actor = await c.var.core.authenticate(raw, c.var.ip);
    if (!actor || (viaCookie && actor.token.kind !== "session")) {
      throw new AppError(401, viaCookie && raw ? "your session has expired; log in again" : "not logged in or token expired; run `envslot login`");
    }
    if (viaCookie && UNSAFE.has(c.req.method) && sameOrigin(c) !== true) throw new AppError(403, "cross-origin request blocked");
    c.set("actor", actor);
    await next();
  });

  api.post("/logout", async (c) => {
    await c.var.core.logout(c.var.actor);
    return c.json({ ok: true });
  });

  api.delete("/session", async (c) => {
    await c.var.core.logout(c.var.actor);
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.json({ ok: true });
  });

  api.get("/me", (c) => {
    const { user, token } = c.var.actor;
    return c.json({ ...publicUser(user), token: { id: token.id, kind: token.kind, name: token.name } });
  });

  api.get("/device", async (c) => {
    const r = await c.var.core.deviceRequest(c.var.actor, q(c, "code"));
    return c.json({ user_code: r.user_code, client_name: r.client_name, client_ip: r.client_ip, created_at: r.created_at, expires_at: r.expires_at });
  });
  api.post("/device/answer", async (c) => {
    const b = await body(c);
    const r = await c.var.core.answerDeviceRequest(c.var.actor, str(b.code, "code"), b.approve === true);
    return c.json({ client_name: r.client_name, approved: b.approve === true });
  });

  // users
  api.get("/users", async (c) => c.json(await c.var.core.listUsers(c.var.actor)));
  api.post("/users", async (c) => {
    const b = await body(c);
    const u = await c.var.core.createUser(c.var.actor, str(b.username, "username"), str(b.password, "password"), b.is_admin === true);
    return c.json(u, 201);
  });
  api.patch("/users/:username", async (c) => {
    const b = await body(c);
    const username = c.req.param("username");
    if (typeof b.password === "string") {
      await c.var.core.setPassword(c.var.actor, username, b.password, typeof b.current_password === "string" ? b.current_password : undefined);
    }
    const changes = {
      isAdmin: typeof b.is_admin === "boolean" ? b.is_admin : undefined,
      disabled: typeof b.disabled === "boolean" ? b.disabled : undefined,
    };
    if (changes.isAdmin !== undefined || changes.disabled !== undefined) await c.var.core.updateUser(c.var.actor, username, changes);
    return c.json({ ok: true });
  });

  // groups
  api.get("/groups", async (c) => c.json(await c.var.core.listGroups(c.var.actor)));
  api.post("/groups", async (c) => {
    const b = await body(c);
    return c.json(await c.var.core.createGroup(c.var.actor, str(b.slug, "slug"), str(b.name, "name", false), str(b.description, "description", false)), 201);
  });
  api.get("/groups/:slug", async (c) => {
    const core = c.var.core;
    const g = await core.getGroup(c.var.actor, c.req.param("slug"));
    return c.json({ ...g, role: await core.roleOnGroup(c.var.actor, g.id) });
  });
  api.patch("/groups/:slug", async (c) => {
    const b = await body(c);
    await c.var.core.updateGroup(c.var.actor, c.req.param("slug"), {
      name: typeof b.name === "string" ? b.name.trim() : undefined,
      description: typeof b.description === "string" ? b.description.trim() : undefined,
    });
    return c.json({ ok: true });
  });
  api.delete("/groups/:slug", async (c) => {
    await c.var.core.deleteGroup(c.var.actor, c.req.param("slug"));
    return c.json({ ok: true });
  });

  // projects (identified by ?project=group/slug)
  api.get("/projects", async (c) => {
    const core = c.var.core;
    const group = c.req.query("group");
    const gid = group ? (await core.getGroup(c.var.actor, group)).id : undefined;
    return c.json(await core.listProjects(c.var.actor, gid));
  });
  api.post("/projects", async (c) => {
    const b = await body(c);
    const p = await c.var.core.createProject(c.var.actor, str(b.slug, "slug"), str(b.name, "name", false), str(b.group, "group", false) || null, str(b.description, "description", false));
    return c.json({ ...p, path: projectPath(p) }, 201);
  });
  api.get("/project", async (c) => {
    const core = c.var.core;
    const p = await core.getProject(c.var.actor, q(c, "project"));
    return c.json({ ...p, path: projectPath(p), role: await core.roleOnProject(c.var.actor, p) });
  });
  api.patch("/project", async (c) => {
    const b = await body(c);
    const p = await c.var.core.updateProject(c.var.actor, q(c, "project"), {
      name: typeof b.name === "string" ? b.name : undefined,
      description: typeof b.description === "string" ? b.description : undefined,
      group: b.group === null ? null : typeof b.group === "string" ? b.group : undefined,
    });
    return c.json({ ...p, path: projectPath(p) });
  });
  api.delete("/project", async (c) => {
    await c.var.core.deleteProject(c.var.actor, q(c, "project"));
    return c.json({ ok: true });
  });

  // environments
  api.get("/envs", async (c) => {
    const p = await c.var.core.getProject(c.var.actor, q(c, "project"));
    return c.json(await c.var.core.listEnvs(c.var.actor, p));
  });
  api.post("/envs", async (c) => {
    const b = await body(c);
    await c.var.core.createEnv(c.var.actor, q(c, "project"), str(b.slug, "slug"), str(b.name, "name", false), b.protected !== false);
    return c.json({ ok: true }, 201);
  });
  api.post("/envs/personal", async (c) => {
    const b = await body(c);
    const res = await c.var.core.personalEnv(c.var.actor, q(c, "project"), {
      user: str(b.user, "user", false) || undefined,
      copyFrom: str(b.copy_from, "copy_from", false) || undefined,
    });
    return c.json(res, res.created ? 201 : 200);
  });
  api.patch("/env", async (c) => {
    const b = await body(c);
    await c.var.core.updateEnv(c.var.actor, q(c, "project"), q(c, "env"), {
      name: typeof b.name === "string" ? b.name : undefined,
      protected: typeof b.protected === "boolean" ? b.protected : undefined,
    });
    return c.json({ ok: true });
  });
  api.delete("/env", async (c) => {
    await c.var.core.deleteEnv(c.var.actor, q(c, "project"), q(c, "env"));
    return c.json({ ok: true });
  });

  // files
  api.get("/files", async (c) => {
    const { env } = await c.var.core.getEnv(c.var.actor, q(c, "project"), q(c, "env"));
    const files = await c.var.core.listFiles(env);
    return c.json(files.map((f) => ({ name: f.name, kind: f.kind, version: f.current_version, size: f.size, updated_at: f.updated_at, updated_by: f.updated_by })));
  });
  api.get("/pull", async (c) => {
    const { role, files } = await c.var.core.pull(c.var.actor, q(c, "project"), q(c, "env"));
    return c.json({ role, files: files.map((f) => ({ name: f.name, kind: f.kind, version: f.version, content: b64encode(f.content) })) });
  });
  api.get("/file", async (c) => {
    const v = c.req.query("version");
    const f = await c.var.core.readFile(c.var.actor, q(c, "project"), q(c, "env"), q(c, "name"), v ? Number(v) : undefined);
    return c.json({ name: f.name, kind: f.kind, version: f.version, current_version: f.current_version, content: b64encode(f.content) });
  });
  api.put("/file", async (c) => {
    const b = await body(c);
    let content: Uint8Array<ArrayBuffer>;
    try {
      content = b64decode(str(b.content, "content"));
    } catch {
      throw new AppError(400, "content must be base64");
    }
    const base = b.base_version === null || b.base_version === undefined ? null : Number(b.base_version);
    if (base !== null && !Number.isInteger(base)) throw new AppError(400, "base_version must be an integer or null");
    const res = await c.var.core.putFile(c.var.actor, q(c, "project"), q(c, "env"), q(c, "name"), content, base, str(b.message, "message", false), b.kind === undefined || b.kind === null ? undefined : (str(b.kind, "kind") as FileKind));
    return c.json(res);
  });
  api.post("/file/restore", async (c) => {
    const b = await body(c);
    const version = Number(b.version);
    if (!Number.isInteger(version) || version < 1) throw new AppError(400, "version must be a positive integer");
    return c.json(await c.var.core.restoreVersion(c.var.actor, q(c, "project"), q(c, "env"), q(c, "name"), version));
  });
  api.delete("/file", async (c) => {
    await c.var.core.deleteFile(c.var.actor, q(c, "project"), q(c, "env"), q(c, "name"));
    return c.json({ ok: true });
  });
  api.get("/history", async (c) => c.json(await c.var.core.history(c.var.actor, q(c, "project"), q(c, "env"), q(c, "name"))));

  // grants
  api.get("/grants", async (c) => c.json(await c.var.core.listGrants(c.var.actor, c.req.query("user"))));
  api.post("/grants", async (c) => {
    const b = await body(c);
    await c.var.core.grant(c.var.actor, str(b.user, "user"), str(b.scope, "scope") as Scope, str(b.target, "target"), str(b.role, "role") as Role);
    return c.json({ ok: true }, 201);
  });
  api.delete("/grants", async (c) => {
    const b = await body(c);
    await c.var.core.revoke(c.var.actor, str(b.user, "user"), str(b.scope, "scope") as Scope, str(b.target, "target"));
    return c.json({ ok: true });
  });

  // tokens
  api.get("/tokens", async (c) => c.json(await c.var.core.listTokens(c.var.actor)));
  api.post("/tokens", async (c) => {
    const b = await body(c);
    const ttl = typeof b.ttl_days === "number" ? b.ttl_days : undefined;
    const res = await c.var.core.createMachineToken(c.var.actor, str(b.name, "name"), str(b.project, "project"), str(b.env, "env"), str(b.role, "role") as "read" | "write", ttl);
    return c.json(res, 201);
  });
  api.delete("/tokens/:id", async (c) => {
    await c.var.core.revokeToken(c.var.actor, Number(c.req.param("id")));
    return c.json({ ok: true });
  });

  api.get("/audit", async (c) => c.json(await c.var.core.listAudit(c.var.actor, Number(c.req.query("limit") ?? 200))));

  return api;
}
