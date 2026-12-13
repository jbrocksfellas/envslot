import { Hono } from "hono";
import type { Context } from "hono";
import { AppError, projectPath, type Actor, type Core, type Role, type Scope } from "./core";
import { b64decode, b64encode } from "./crypto";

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

export function apiRoutes() {
  const api = new Hono<ApiEnv>();

  api.get("/health", (c) => c.json({ ok: true }));

  api.post("/login", async (c) => {
    const b = await body(c);
    const res = await c.var.core.login(str(b.username, "username"), str(b.password, "password"), "cli", str(b.name, "name", false), c.var.ip);
    return c.json({ token: res.token, user: { username: res.user.username, is_admin: !!res.user.is_admin } });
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
    return c.json({ status: "approved", token: res.token, user: { username: res.user.username, is_admin: !!res.user.is_admin } });
  });

  api.use("*", async (c, next) => {
    const actor = await c.var.core.authenticate(bearer(c), c.var.ip);
    if (!actor) throw new AppError(401, "not logged in or token expired; run `envslot login`");
    c.set("actor", actor);
    await next();
  });

  api.post("/logout", async (c) => {
    await c.var.core.logout(c.var.actor);
    return c.json({ ok: true });
  });

  api.get("/me", (c) => {
    const { user, token } = c.var.actor;
    return c.json({ username: user.username, is_admin: !!user.is_admin, token: { kind: token.kind, name: token.name } });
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
    await c.var.core.createEnv(c.var.actor, q(c, "project"), str(b.slug, "slug"), str(b.name, "name", false), b.protected === true);
    return c.json({ ok: true }, 201);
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
    return c.json(files.map((f) => ({ name: f.name, version: f.current_version, size: f.size, updated_at: f.updated_at, updated_by: f.updated_by })));
  });
  api.get("/pull", async (c) => {
    const { role, files } = await c.var.core.pull(c.var.actor, q(c, "project"), q(c, "env"));
    return c.json({ role, files: files.map((f) => ({ name: f.name, version: f.version, content: b64encode(f.content) })) });
  });
  api.get("/file", async (c) => {
    const v = c.req.query("version");
    const f = await c.var.core.readFile(c.var.actor, q(c, "project"), q(c, "env"), q(c, "name"), v ? Number(v) : undefined);
    return c.json({ name: f.name, version: f.version, current_version: f.current_version, content: b64encode(f.content) });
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
    const res = await c.var.core.putFile(c.var.actor, q(c, "project"), q(c, "env"), q(c, "name"), content, base, str(b.message, "message", false));
    return c.json(res);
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
