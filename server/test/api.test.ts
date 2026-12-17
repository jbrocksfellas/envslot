import { beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { createApp } from "../src/app";
import { Core } from "../src/core";
import { Keyring, b64encode, generateMasterKey } from "../src/crypto";
import { bunDB, migrate, openSqlite } from "../src/db-bun";

const SETUP = "setup-secret-token";
const enc = (s: string) => b64encode(new TextEncoder().encode(s));
const dec = (b: string) => new TextDecoder().decode(Uint8Array.from(atob(b), (c) => c.charCodeAt(0)));

let app: ReturnType<typeof createApp>;
let core: Core;
let sqlite: ReturnType<typeof openSqlite>;

async function call(method: string, path: string, token?: string, body?: unknown) {
  const res = await app.fetch(
    new Request(`http://local${path}`, {
      method,
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text, res };
}

async function login(username: string, password: string) {
  const r = await call("POST", "/api/v1/login", undefined, { username, password, name: "test" });
  expect(r.status).toBe(200);
  return r.json.token as string;
}

let admin: string;
let collab: string;

beforeEach(async () => {
  sqlite = openSqlite(":memory:");
  migrate(sqlite, join(import.meta.dir, "..", "migrations"));
  core = new Core(bunDB(sqlite), new Keyring(generateMasterKey()), { setupToken: SETUP, pbkdf2Iterations: 10_000 });
  app = createApp({ core: () => core, clientIp: () => "127.0.0.1" });

  await core.setup(SETUP, "owner", "owner-password-1");
  admin = await login("owner", "owner-password-1");
  expect((await call("POST", "/api/v1/users", admin, { username: "sam", password: "collab-password-1" })).status).toBe(201);
  collab = await login("sam", "collab-password-1");

  expect((await call("POST", "/api/v1/groups", admin, { slug: "acme", name: "Acme" })).status).toBe(201);
  expect((await call("POST", "/api/v1/projects", admin, { slug: "web", group: "acme" })).status).toBe(201);
  expect((await call("PATCH", "/api/v1/env?project=acme/web&env=development", admin, { protected: false })).status).toBe(200);
});

describe("setup", () => {
  test("setup only works once and needs the token", async () => {
    await expect(core.setup(SETUP, "x", "another-password")).rejects.toThrow("already");
  });
});

describe("default environments", () => {
  test("new projects start with protected development and production", async () => {
    expect((await call("POST", "/api/v1/projects", admin, { slug: "api", group: "acme" })).status).toBe(201);
    const envs = (await call("GET", "/api/v1/envs?project=acme/api", admin)).json;
    expect(envs.map((e: any) => [e.slug, e.protected])).toEqual([
      ["development", 1],
      ["production", 1],
    ]);
    expect((await call("POST", "/api/v1/envs?project=acme/api", admin, { slug: "production" })).status).toBe(409);
  });

  test("projects created before them get them once", async () => {
    sqlite.run("INSERT INTO projects (slug, name, default_envs_pending, created_at) VALUES ('old', 'old', 1, 0)");
    const oldId = sqlite.query<{ id: number }, []>("SELECT id FROM projects WHERE slug = 'old'").get()!.id;
    sqlite.run(`INSERT INTO environments (project_id, slug, name, protected, wrapped_key, created_at) VALUES (${oldId}, 'production', 'Prod', 0, 'x', 0)`);
    core = new Core(bunDB(sqlite), core.keys, core.opts);
    const slugs = async () => (await call("GET", "/api/v1/envs?project=old", admin)).json.map((e: any) => [e.slug, e.name, e.protected]);
    expect(await slugs()).toEqual([
      ["production", "Prod", 0],
      ["development", "Development", 1],
    ]);

    await browser("DELETE", "/api/v1/env?project=old&env=production", await session("owner", "owner-password-1"));
    core = new Core(bunDB(sqlite), core.keys, core.opts);
    expect(await slugs()).toEqual([["development", "Development", 1]]);
  });
});

describe("files", () => {
  test("push, pull, versions and conflicts", async () => {
    const put = (content: string, base: number | null) =>
      call("PUT", "/api/v1/file?project=acme/web&env=development&name=root.env", admin, { content: enc(content), base_version: base });

    expect((await put("A=1\n", 0)).json).toEqual({ version: 1, unchanged: false });
    expect((await put("A=2\n", 1)).json).toEqual({ version: 2, unchanged: false });
    expect((await put("A=2\n", 2)).json).toEqual({ version: 2, unchanged: true });

    const conflict = await put("A=3\n", 1);
    expect(conflict.status).toBe(409);
    expect(conflict.json.current_version).toBe(2);

    expect((await put("A=3\n", null)).json.version).toBe(3);

    const pulled = await call("GET", "/api/v1/pull?project=acme/web&env=development", admin);
    expect(pulled.json.files).toHaveLength(1);
    expect(dec(pulled.json.files[0].content)).toBe("A=3\n");

    const old = await call("GET", "/api/v1/file?project=acme/web&env=development&name=root.env&version=1", admin);
    expect(dec(old.json.content)).toBe("A=1\n");

    const hist = await call("GET", "/api/v1/history?project=acme/web&env=development&name=root.env", admin);
    expect(hist.json.map((v: any) => v.version)).toEqual([3, 2, 1]);
  });

  test("content is encrypted at rest", async () => {
    await call("PUT", "/api/v1/file?project=acme/web&env=development&name=mcp.json", admin, {
      content: enc('{"token":"super-secret-value"}'),
      base_version: 0,
    });
    const rows = sqlite.query("SELECT ciphertext FROM file_versions").all() as { ciphertext: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.ciphertext).not.toContain("super-secret");
    expect(atob(rows[0]!.ciphertext.split(".")[2]!)).not.toContain("super-secret");
  });

  test("rejects bad names", async () => {
    for (const name of ["../x", "/abs", "a/../b", "dir/"]) {
      const r = await call("PUT", `/api/v1/file?project=acme/web&env=development&name=${encodeURIComponent(name)}`, admin, { content: enc("x"), base_version: 0 });
      expect(r.status).toBe(400);
    }
  });
});

describe("mcp files", () => {
  const url = (name: string) => `/api/v1/file?project=acme/web&env=development&name=${name}`;
  const servers = {
    servers: {
      browser: { type: "stdio", command: "npx", args: ["-y", "@playwright/mcp"], env: { TOKEN: "t" } },
      docs: { type: "http", url: "https://example.com/mcp", headers: { Authorization: "Bearer x" } },
    },
  };

  test("kind is set on creation and returned everywhere", async () => {
    const put = await call("PUT", url("mcp"), admin, { content: enc(JSON.stringify(servers)), base_version: 0, kind: "mcp" });
    expect(put.json).toEqual({ version: 1, unchanged: false });
    await call("PUT", url("root.env"), admin, { content: enc("A=1\n"), base_version: 0 });

    const list = await call("GET", "/api/v1/files?project=acme/web&env=development", admin);
    expect(list.json.map((f: any) => [f.name, f.kind])).toEqual([
      ["mcp", "mcp"],
      ["root.env", "file"],
    ]);
    expect((await call("GET", url("mcp"), admin)).json.kind).toBe("mcp");
    const pull = await call("GET", "/api/v1/pull?project=acme/web&env=development", admin);
    expect(pull.json.files.find((f: any) => f.name === "mcp").kind).toBe("mcp");
  });

  test("updates keep the kind and are validated", async () => {
    await call("PUT", url("mcp"), admin, { content: enc(JSON.stringify(servers)), base_version: 0, kind: "mcp" });
    const bad = async (doc: unknown) => (await call("PUT", url("mcp"), admin, { content: enc(JSON.stringify(doc)), base_version: 1 })).json.error;

    expect(await bad({ mcpServers: {} })).toContain('{"servers"');
    expect(await bad({ servers: { "bad name": { type: "stdio", command: "x" } } })).toContain("letters, digits");
    expect(await bad({ servers: { a: { type: "stdio" } } })).toContain("command is required");
    expect(await bad({ servers: { a: { type: "http", url: "ftp://x" } } })).toContain("url");
    expect(await bad({ servers: { a: { type: "stdio", command: "x", url: "https://x" } } })).toContain("unknown field url");
    expect(await bad({ servers: { a: { type: "stdio", command: "x", env: { A: 1 } } } })).toContain("env must be");
    const notJson = await call("PUT", url("mcp"), admin, { content: enc("{"), base_version: 1 });
    expect(notJson.json.error).toContain("valid JSON");

    const ok = await call("PUT", url("mcp"), admin, { content: enc('{"servers":{}}'), base_version: 1 });
    expect(ok.json.version).toBe(2);
  });

  test("the kind of an existing file can't change", async () => {
    await call("PUT", url("root.env"), admin, { content: enc("A=1\n"), base_version: 0 });
    const r = await call("PUT", url("root.env"), admin, { content: enc('{"servers":{}}'), base_version: 1, kind: "mcp" });
    expect(r.status).toBe(400);
    expect((await call("PUT", url("x"), admin, { content: enc("x"), base_version: 0, kind: "nope" })).status).toBe(400);
  });
});

describe("permissions", () => {
  test("collaborator sees nothing without grants", async () => {
    expect((await call("GET", "/api/v1/projects", collab)).json).toEqual([]);
    expect((await call("GET", "/api/v1/pull?project=acme/web&env=development", collab)).status).toBe(404);
  });

  test("project grant covers dev but not protected production", async () => {
    await call("POST", "/api/v1/grants", admin, { user: "sam", scope: "project", target: "acme/web", role: "write" });
    const envs = (await call("GET", "/api/v1/envs?project=acme/web", collab)).json;
    expect(envs.map((e: any) => e.slug)).toEqual(["development"]);

    expect((await call("PUT", "/api/v1/file?project=acme/web&env=development&name=a.env", collab, { content: enc("x"), base_version: 0 })).status).toBe(200);
    expect((await call("GET", "/api/v1/pull?project=acme/web&env=production", collab)).status).toBe(404);
    expect((await call("PUT", "/api/v1/file?project=acme/web&env=production&name=a.env", collab, { content: enc("x"), base_version: 0 })).status).toBe(404);
  });

  test("group grant covers projects in the group", async () => {
    await call("POST", "/api/v1/grants", admin, { user: "sam", scope: "group", target: "acme", role: "read" });
    expect((await call("GET", "/api/v1/projects", collab)).json.map((p: any) => p.path)).toEqual(["acme/web"]);
    expect((await call("GET", "/api/v1/pull?project=acme/web&env=development", collab)).status).toBe(200);
    expect((await call("PUT", "/api/v1/file?project=acme/web&env=development&name=a.env", collab, { content: enc("x"), base_version: 0 })).status).toBe(403);
  });

  test("direct environment grant opens production", async () => {
    await call("POST", "/api/v1/grants", admin, { user: "sam", scope: "environment", target: "acme/web:production", role: "read" });
    expect((await call("GET", "/api/v1/pull?project=acme/web&env=production", collab)).status).toBe(200);
    expect((await call("GET", "/api/v1/pull?project=acme/web&env=development", collab)).status).toBe(404);
  });

  test("group admin can create projects in the group but not elsewhere", async () => {
    await call("POST", "/api/v1/grants", admin, { user: "sam", scope: "group", target: "acme", role: "admin" });
    expect((await call("POST", "/api/v1/projects", collab, { slug: "api", group: "acme" })).status).toBe(201);
    expect((await call("POST", "/api/v1/projects", collab, { slug: "loose" })).status).toBe(403);
    expect((await call("POST", "/api/v1/envs?project=acme/api", collab, { slug: "staging" })).status).toBe(201);
    const envs = (await call("GET", "/api/v1/envs?project=acme/api", collab)).json;
    expect(envs.map((e: any) => [e.slug, e.protected, e.role])).toEqual([
      ["development", 1, "admin"],
      ["production", 1, "admin"],
      ["staging", 1, "admin"],
    ]);
  });

  test("non-admins cannot manage users or grants", async () => {
    expect((await call("GET", "/api/v1/users", collab)).status).toBe(403);
    expect((await call("POST", "/api/v1/grants", collab, { user: "sam", scope: "group", target: "acme", role: "admin" })).status).toBe(403);
  });

  test("moving a project between groups changes its path", async () => {
    await call("POST", "/api/v1/groups", admin, { slug: "other" });
    const r = await call("PATCH", "/api/v1/project?project=acme/web", admin, { group: "other" });
    expect(r.json.path).toBe("other/web");
    expect((await call("GET", "/api/v1/envs?project=other/web", admin)).status).toBe(200);
    expect((await browser("DELETE", "/api/v1/groups/acme", await session("owner", "owner-password-1"))).status).toBe(200);
  });
});

describe("personal environments", () => {
  const personal = (token: string, body: unknown = {}) => call("POST", "/api/v1/envs/personal?project=acme/web", token, body);
  const put = (token: string, env: string, name: string, content: string) =>
    call("PUT", `/api/v1/file?project=acme/web&env=${env}&name=${name}`, token, { content: enc(content), base_version: 0 });

  test("new environments are locked unless created open", async () => {
    expect((await call("POST", "/api/v1/envs?project=acme/web", admin, { slug: "staging" })).status).toBe(201);
    expect((await call("POST", "/api/v1/envs?project=acme/web", admin, { slug: "preview", protected: false })).status).toBe(201);
    await call("POST", "/api/v1/grants", admin, { user: "sam", scope: "project", target: "acme/web", role: "write" });
    const envs = (await call("GET", "/api/v1/envs?project=acme/web", collab)).json;
    expect(envs.map((e: any) => e.slug)).toEqual(["development", "preview"]);
  });

  test("members get a private environment of their own", async () => {
    expect((await personal(collab)).status).toBe(404);
    await call("POST", "/api/v1/grants", admin, { user: "sam", scope: "project", target: "acme/web", role: "read" });
    const r = await personal(collab);
    expect(r.status).toBe(201);
    expect(r.json).toEqual({ slug: "sam", owner: "sam", created: true, copied: 0 });
    expect((await personal(collab)).json.created).toBe(false);

    expect((await put(collab, "sam", "a.env", "MINE=1")).status).toBe(200);
    expect((await put(collab, "development", "a.env", "X=1")).status).toBe(403);
    const mine = (await call("GET", "/api/v1/envs?project=acme/web", collab)).json.find((e: any) => e.slug === "sam");
    expect(mine).toMatchObject({ owner: "sam", mine: true, role: "admin" });

    expect((await call("POST", "/api/v1/users", admin, { username: "Third.Person", password: "third-password-1" })).status).toBe(201);
    await call("POST", "/api/v1/grants", admin, { user: "Third.Person", scope: "project", target: "acme/web", role: "admin" });
    const third = await login("Third.Person", "third-password-1");
    expect((await call("GET", "/api/v1/pull?project=acme/web&env=sam", third)).status).toBe(404);
    expect((await call("GET", "/api/v1/envs?project=acme/web", third)).json.map((e: any) => e.slug)).toEqual(["development", "production"]);
    expect((await personal(third)).json.slug).toBe("third-person");
    expect((await call("GET", "/api/v1/pull?project=acme/web&env=sam", admin)).status).toBe(200);

    await call("DELETE", "/api/v1/grants", admin, { user: "sam", scope: "project", target: "acme/web" });
    expect((await call("GET", "/api/v1/pull?project=acme/web&env=sam", collab)).status).toBe(404);
  });

  test("an admin can set one up for someone, copied from another environment", async () => {
    await put(admin, "development", "a.env", "SHARED=1");
    expect((await personal(admin, { user: "sam", copy_from: "development" })).status).toBe(400);
    await call("POST", "/api/v1/grants", admin, { user: "sam", scope: "project", target: "acme/web", role: "read" });
    const r = await personal(admin, { user: "sam", copy_from: "development" });
    expect(r.json).toEqual({ slug: "sam", owner: "sam", created: true, copied: 1 });
    const pulled = (await call("GET", "/api/v1/pull?project=acme/web&env=sam", collab)).json;
    expect(dec(pulled.files[0].content)).toBe("SHARED=1");
    expect((await personal(admin, { user: "sam", copy_from: "development" })).status).toBe(409);
    expect((await personal(collab, { user: "owner" })).status).toBe(403);
  });

  test("a shared environment with the same name blocks it", async () => {
    await call("POST", "/api/v1/envs?project=acme/web", admin, { slug: "sam" });
    await call("POST", "/api/v1/grants", admin, { user: "sam", scope: "project", target: "acme/web", role: "read" });
    expect((await personal(collab)).status).toBe(409);
  });
});

describe("machine tokens", () => {
  test("scoped to one environment with a role cap", async () => {
    await call("PUT", "/api/v1/file?project=acme/web&env=production&name=root.env", admin, { content: enc("P=1"), base_version: 0 });
    const t = (await call("POST", "/api/v1/tokens", admin, { name: "vm1", project: "acme/web", env: "production", role: "read" })).json.token;
    expect(t).toStartWith("esm_");

    const pulled = await call("GET", "/api/v1/pull?project=acme/web&env=production", t);
    expect(dec(pulled.json.files[0].content)).toBe("P=1");
    expect(pulled.json.role).toBe("read");
    expect((await call("GET", "/api/v1/pull?project=acme/web&env=development", t)).status).toBe(404);
    expect((await call("PUT", "/api/v1/file?project=acme/web&env=production&name=root.env", t, { content: enc("P=2"), base_version: 1 })).status).toBe(403);
    expect((await call("GET", "/api/v1/projects", t)).status).toBe(403);
  });

  const putIn = (token: string, project: string, env: string, content: string) =>
    call("PUT", `/api/v1/file?project=${project}&env=${env}&name=root.env`, token, { content: enc(content), base_version: 0 });
  const pullFrom = (token: string, project: string, env: string) => call("GET", `/api/v1/pull?project=${project}&env=${env}`, token);

  test("personal environments in every project never reach shared ones, even for an admin", async () => {
    await call("POST", "/api/v1/projects", admin, { slug: "api", group: "acme" });
    await call("POST", "/api/v1/envs/personal?project=acme/web", admin, {});
    await putIn(admin, "acme/web", "owner", "MINE=1");
    await putIn(admin, "acme/web", "production", "P=1");
    await call("POST", "/api/v1/grants", admin, { user: "sam", scope: "project", target: "acme/web", role: "read" });
    await call("POST", "/api/v1/envs/personal?project=acme/web", collab, {});

    const r = await call("POST", "/api/v1/tokens", admin, { name: "agent", project: "*", env: "@me", role: "write" });
    expect(r.json).toMatchObject({ project: "*", env: "@me" });
    const t = r.json.token;

    expect(dec((await pullFrom(t, "acme/web", "owner")).json.files[0].content)).toBe("MINE=1");
    expect((await pullFrom(t, "acme/web", "production")).status).toBe(404);
    expect((await pullFrom(t, "acme/web", "development")).status).toBe(404);
    expect((await pullFrom(t, "acme/web", "sam")).status).toBe(404);
    expect((await call("GET", "/api/v1/envs?project=acme/web", t)).json.map((e: any) => e.slug)).toEqual(["owner"]);

    const created = await call("POST", "/api/v1/envs/personal?project=acme/api", t, {});
    expect(created.json).toMatchObject({ slug: "owner", created: true });
    expect((await putIn(t, "acme/api", "owner", "NEW=1")).status).toBe(200);
    expect((await call("POST", "/api/v1/envs/personal?project=acme/web", t, { user: "sam" })).status).toBe(403);
    expect((await call("POST", "/api/v1/envs/personal?project=acme/web", t, { copy_from: "production" })).status).toBe(403);
    expect((await call("GET", "/api/v1/projects", t)).status).toBe(403);
    expect((await call("POST", "/api/v1/tokens", t, { name: "x", project: "*", env: "@me", role: "read" })).status).toBe(403);

    const listed = (await call("GET", "/api/v1/tokens", admin)).json.find((x: any) => x.name === "agent");
    expect(listed).toMatchObject({ target: "*:@me", role_cap: "write" });
  });

  test("a named environment in every project, capped by the creator's own access", async () => {
    await call("POST", "/api/v1/projects", admin, { slug: "api", group: "acme" });
    await call("POST", "/api/v1/projects", admin, { slug: "secret", group: "acme" });
    await putIn(admin, "acme/web", "development", "WEB=1");
    await putIn(admin, "acme/api", "development", "API=1");
    await putIn(admin, "acme/secret", "development", "S=1");
    await call("POST", "/api/v1/grants", admin, { user: "sam", scope: "project", target: "acme/web", role: "write" });
    await call("POST", "/api/v1/grants", admin, { user: "sam", scope: "project", target: "acme/api", role: "read" });
    await call("PATCH", "/api/v1/env?project=acme/api&env=development", admin, { protected: false });
    await call("POST", "/api/v1/envs/personal?project=acme/web", collab, {});

    const t = (await call("POST", "/api/v1/tokens", collab, { name: "ci", project: "*", env: "development", role: "write" })).json.token;
    expect(dec((await pullFrom(t, "acme/web", "development")).json.files[0].content)).toBe("WEB=1");
    expect(dec((await pullFrom(t, "acme/api", "development")).json.files[0].content)).toBe("API=1");
    expect((await call("PUT", "/api/v1/file?project=acme/api&env=development&name=root.env", t, { content: enc("API=2"), base_version: 1 })).status).toBe(403);
    expect((await pullFrom(t, "acme/secret", "development")).status).toBe(404);
    expect((await pullFrom(t, "acme/web", "production")).status).toBe(404);
    expect((await pullFrom(t, "acme/web", "sam")).status).toBe(404);

    const owner = (await call("POST", "/api/v1/tokens", admin, { name: "o", project: "*", env: "sam", role: "read" })).json.token;
    expect((await pullFrom(owner, "acme/web", "sam")).status).toBe(404);
    expect((await call("POST", "/api/v1/tokens", admin, { name: "bad", project: "*", env: "Not A Slug", role: "read" })).status).toBe(400);
  });

  test("@me for a single project resolves to the caller's personal environment", async () => {
    const r = await call("POST", "/api/v1/tokens", admin, { name: "mine", project: "acme/web", env: "@me", role: "read" });
    expect(r.json).toMatchObject({ project: "acme/web", env: "owner" });
    expect((await pullFrom(r.json.token, "acme/web", "owner")).status).toBe(200);
    expect((await pullFrom(r.json.token, "acme/web", "production")).status).toBe(404);
  });

  test("collaborator cannot mint tokens beyond their access", async () => {
    await call("POST", "/api/v1/grants", admin, { user: "sam", scope: "project", target: "acme/web", role: "read" });
    expect((await call("POST", "/api/v1/tokens", collab, { name: "x", project: "acme/web", env: "production", role: "read" })).status).toBe(404);
    expect((await call("POST", "/api/v1/tokens", collab, { name: "x", project: "acme/web", env: "development", role: "write" })).status).toBe(403);
  });
});

describe("deleting", () => {
  test("only works from a browser session, never with a CLI or machine token", async () => {
    await call("PUT", "/api/v1/file?project=acme/web&env=development&name=root.env", admin, { content: enc("A=1"), base_version: 0 });
    const machine = (await call("POST", "/api/v1/tokens", admin, { name: "m", project: "*", env: "development", role: "write" })).json.token;
    for (const token of [admin, machine]) {
      expect((await call("DELETE", "/api/v1/file?project=acme/web&env=development&name=root.env", token)).status).toBe(403);
      expect((await call("DELETE", "/api/v1/env?project=acme/web&env=development", token)).status).toBe(403);
      expect((await call("DELETE", "/api/v1/project?project=acme/web", token)).status).toBe(403);
      expect((await call("DELETE", "/api/v1/groups/acme", token)).status).toBe(403);
    }
    const r = await call("DELETE", "/api/v1/project?project=acme/web", admin);
    expect(r.json.error).toBe("deleting is only possible in the web UI");
    expect((await call("GET", "/api/v1/pull?project=acme/web&env=development", admin)).status).toBe(200);

    const cookie = await session("owner", "owner-password-1");
    expect((await browser("DELETE", "/api/v1/file?project=acme/web&env=development&name=root.env", cookie)).status).toBe(200);
    expect((await browser("DELETE", "/api/v1/project?project=acme/web", cookie)).status).toBe(200);
    expect((await browser("DELETE", "/api/v1/groups/acme", cookie)).status).toBe(200);
  });
});

describe("auth", () => {
  test("wrong password and logout", async () => {
    expect((await call("POST", "/api/v1/login", undefined, { username: "owner", password: "nope-nope-nope" })).status).toBe(401);
    const t = await login("owner", "owner-password-1");
    expect((await call("POST", "/api/v1/logout", t)).status).toBe(200);
    expect((await call("GET", "/api/v1/me", t)).status).toBe(401);
  });

  test("non-admins can change their own password but nobody else's", async () => {
    const r = await call("PATCH", "/api/v1/users/sam", collab, { password: "new-password-123", current_password: "collab-password-1" });
    expect(r.status).toBe(200);
    expect((await call("GET", "/api/v1/me", collab)).status).toBe(200);
    await login("sam", "new-password-123");
    expect((await call("PATCH", "/api/v1/users/owner", collab, { password: "hijacked-password" })).status).toBe(403);
    expect((await call("PATCH", "/api/v1/users/sam", collab, { is_admin: true })).status).toBe(403);
  });

  test("disabled users lose access immediately", async () => {
    await call("PATCH", "/api/v1/users/sam", admin, { disabled: true });
    expect((await call("GET", "/api/v1/me", collab)).status).toBe(401);
  });

  test("environment names can't be used as usernames", async () => {
    for (const username of ["production", "Staging", "dev.", "ME"]) {
      const r = await call("POST", "/api/v1/users", admin, { username, password: "collab-password-1" });
      expect(r.status).toBe(400);
      expect(r.text).toContain("reserved");
    }
    expect((await call("POST", "/api/v1/users", admin, { username: "prod-ops", password: "collab-password-1" })).status).toBe(201);
  });
});

async function session(username: string, password: string) {
  const res = await browser("POST", "/api/v1/session", "", { username, password });
  expect(res.status).toBe(200);
  return res.headers.get("set-cookie")!.split(";")[0]!;
}

function browser(method: string, path: string, cookie: string, body?: unknown, origin: string | null = "http://local") {
  return app.fetch(
    new Request(`http://local${path}`, {
      method,
      headers: { host: "local", "content-type": "application/json", ...(cookie ? { cookie } : {}), ...(origin ? { origin } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

describe("browser sessions", () => {
  test("a session cookie works for the API until logout", async () => {
    const res = await browser("POST", "/api/v1/session", "", { username: "owner", password: "owner-password-1" });
    const setCookie = res.headers.get("set-cookie")!;
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Strict");
    const cookie = setCookie.split(";")[0]!;
    const me = await (await browser("GET", "/api/v1/me", cookie, undefined, null)).json() as any;
    expect(me.username).toBe("owner");
    expect(me.token.kind).toBe("session");
    expect((await browser("DELETE", "/api/v1/session", cookie)).status).toBe(200);
    expect((await browser("GET", "/api/v1/me", cookie)).status).toBe(401);
  });

  test("changes made with a cookie need a same-origin request", async () => {
    const cookie = await session("owner", "owner-password-1");
    expect((await browser("POST", "/api/v1/groups", cookie, { slug: "pwned" }, "https://evil.example")).status).toBe(403);
    expect((await browser("POST", "/api/v1/groups", cookie, { slug: "pwned" }, null)).status).toBe(403);
    expect((await browser("POST", "/api/v1/groups", cookie, { slug: "fine" })).status).toBe(201);
    expect((await browser("POST", "/api/v1/session", "", { username: "owner", password: "owner-password-1" }, "https://evil.example")).status).toBe(403);
  });

  test("only session tokens are accepted as cookies", async () => {
    expect((await browser("GET", "/api/v1/me", `envslot_session=${admin}`)).status).toBe(401);
  });

  test("first-run setup", async () => {
    sqlite.exec("DELETE FROM tokens; DELETE FROM grants; DELETE FROM users;");
    expect((await call("GET", "/api/v1/setup")).json).toEqual({ needs_setup: true, setup_enabled: true });
    expect((await browser("POST", "/api/v1/setup", "", { setup_token: "wrong", username: "root", password: "root-password-1" })).status).toBe(403);
    const res = await browser("POST", "/api/v1/setup", "", { setup_token: SETUP, username: "root", password: "root-password-1" });
    expect(res.status).toBe(201);
    const cookie = res.headers.get("set-cookie")!.split(";")[0]!;
    expect((await (await browser("GET", "/api/v1/me", cookie)).json() as any).is_admin).toBe(true);
    expect((await call("GET", "/api/v1/setup")).json.needs_setup).toBe(false);
  });
});

describe("browser login for the CLI", () => {
  const answer = (cookie: string, code: string, approve: boolean, origin = "http://local") =>
    browser("POST", "/api/v1/device/answer", cookie, { code, approve }, origin);

  test("approve in the browser, then the CLI receives a token once", async () => {
    const start = await call("POST", "/api/v1/device/start", undefined, { name: "cli@laptop" });
    expect(start.status).toBe(200);
    const { device_code, user_code } = start.json;
    expect(user_code).toMatch(/^[B-Z]{4}-[B-Z]{4}$/);

    expect((await call("POST", "/api/v1/device/poll", undefined, { device_code })).json).toEqual({ status: "pending" });

    const cookie = await session("sam", "collab-password-1");
    const info = await browser("GET", `/api/v1/device?code=${user_code.toLowerCase().replace("-", "")}`, cookie);
    expect(((await info.json()) as any).client_name).toBe("cli@laptop");
    expect((await answer(cookie, user_code, true, "https://evil.example")).status).toBe(403);
    expect((await answer(cookie, user_code, true)).status).toBe(200);

    const done = await call("POST", "/api/v1/device/poll", undefined, { device_code });
    expect(done.json.status).toBe("approved");
    expect(done.json.user.username).toBe("sam");
    const me = (await call("GET", "/api/v1/me", done.json.token)).json;
    expect(me.token.kind).toBe("cli");
    expect(me.token.name).toBe("cli@laptop");

    expect((await call("POST", "/api/v1/device/poll", undefined, { device_code })).status).toBe(410);
  });

  test("denied and unknown codes", async () => {
    const { device_code, user_code } = (await call("POST", "/api/v1/device/start", undefined, { name: "x" })).json;
    const cookie = await session("owner", "owner-password-1");
    await answer(cookie, user_code, false);
    expect((await call("POST", "/api/v1/device/poll", undefined, { device_code })).status).toBe(403);
    expect((await call("POST", "/api/v1/device/poll", undefined, { device_code: "esd_nope" })).status).toBe(410);
    const bad = await browser("GET", "/api/v1/device?code=BBBB-BBBB", cookie);
    expect(bad.status).toBe(404);
    expect(((await bad.json()) as any).error).toContain("invalid or has expired");
  });

  test("approving needs a logged-in person, not a machine token", async () => {
    const { user_code } = (await call("POST", "/api/v1/device/start", undefined, { name: "x" })).json;
    expect((await browser("GET", `/api/v1/device?code=${user_code}`, "")).status).toBe(401);
    const t = (await call("POST", "/api/v1/tokens", admin, { name: "vm", project: "acme/web", env: "development", role: "write" })).json.token;
    expect((await call("POST", "/api/v1/device/answer", t, { code: user_code, approve: true })).status).toBe(403);
  });
});

describe("web helpers", () => {
  test("project, group and restore endpoints", async () => {
    const put = (content: string, base: number) => call("PUT", "/api/v1/file?project=acme/web&env=development&name=root.env", admin, { content: enc(content), base_version: base });
    await put("A=1", 0);
    await put("A=2", 1);
    const restored = await call("POST", "/api/v1/file/restore?project=acme/web&env=development&name=root.env", admin, { version: 1 });
    expect(restored.json.version).toBe(3);
    expect(dec((await call("GET", "/api/v1/file?project=acme/web&env=development&name=root.env", admin)).json.content)).toBe("A=1");

    await call("POST", "/api/v1/grants", admin, { user: "sam", scope: "project", target: "acme/web", role: "write" });
    expect((await call("GET", "/api/v1/project?project=acme/web", collab)).json).toMatchObject({ path: "acme/web", role: "write" });
    expect((await call("POST", "/api/v1/file/restore?project=acme/web&env=production&name=root.env", collab, { version: 1 })).status).toBe(404);

    expect((await call("PATCH", "/api/v1/groups/acme", admin, { name: "Acme Inc" })).status).toBe(200);
    expect((await call("GET", "/api/v1/groups/acme", admin)).json).toMatchObject({ name: "Acme Inc", role: "admin" });
    expect((await call("PATCH", "/api/v1/groups/acme", collab, { name: "x" })).status).toBe(403);
  });

  test("unknown paths outside the API are JSON 404s", async () => {
    expect((await call("GET", "/nope")).status).toBe(404);
  });
});
