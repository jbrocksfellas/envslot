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
  for (const [slug, prot] of [
    ["development", false],
    ["production", true],
  ] as const) {
    expect((await call("POST", "/api/v1/envs?project=acme/web", admin, { slug, protected: prot })).status).toBe(201);
  }
});

describe("setup", () => {
  test("setup only works once and needs the token", async () => {
    await expect(core.setup(SETUP, "x", "another-password")).rejects.toThrow("already");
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
    expect((await call("POST", "/api/v1/envs?project=acme/api", collab, { slug: "dev" })).status).toBe(201);
    expect((await call("POST", "/api/v1/envs?project=acme/api", collab, { slug: "prod", protected: true })).status).toBe(403);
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
    expect((await call("DELETE", "/api/v1/groups/acme", admin)).status).toBe(200);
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

  test("collaborator cannot mint tokens beyond their access", async () => {
    await call("POST", "/api/v1/grants", admin, { user: "sam", scope: "project", target: "acme/web", role: "read" });
    expect((await call("POST", "/api/v1/tokens", collab, { name: "x", project: "acme/web", env: "production", role: "read" })).status).toBe(404);
    expect((await call("POST", "/api/v1/tokens", collab, { name: "x", project: "acme/web", env: "development", role: "write" })).status).toBe(403);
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
});

describe("browser login for the CLI", () => {
  async function webCookie(username: string, password: string) {
    const res = await app.fetch(
      new Request("http://local/login", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", origin: "http://local", host: "local" },
        body: `username=${username}&password=${password}`,
      }),
    );
    return res.headers.get("set-cookie")!.split(";")[0]!;
  }
  const answer = (cookie: string, code: string, approve: boolean, origin = "http://local") =>
    app.fetch(
      new Request(`http://local/device/answer?code=${code}${approve ? "&approve=1" : ""}`, {
        method: "POST",
        headers: { cookie, origin, host: "local", "content-type": "application/x-www-form-urlencoded" },
        body: "",
      }),
    );

  test("approve in the browser, then the CLI receives a token once", async () => {
    const start = await call("POST", "/api/v1/device/start", undefined, { name: "cli@laptop" });
    expect(start.status).toBe(200);
    const { device_code, user_code } = start.json;
    expect(user_code).toMatch(/^[B-Z]{4}-[B-Z]{4}$/);

    expect((await call("POST", "/api/v1/device/poll", undefined, { device_code })).json).toEqual({ status: "pending" });

    const cookie = await webCookie("sam", "collab-password-1");
    const page = await app.fetch(new Request(`http://local/device?code=${user_code.toLowerCase().replace("-", "")}`, { headers: { cookie } }));
    expect(await page.text()).toContain("cli@laptop");
    expect((await answer(cookie, user_code, true, "https://evil.example")).status).toBe(403);
    expect((await answer(cookie, user_code, true)).status).toBe(200);

    const done = await call("POST", "/api/v1/device/poll", undefined, { device_code });
    expect(done.json.status).toBe("approved");
    expect(done.json.user.username).toBe("sam");
    expect((await call("GET", "/api/v1/me", done.json.token)).json.token).toEqual({ kind: "cli", name: "cli@laptop" });

    expect((await call("POST", "/api/v1/device/poll", undefined, { device_code })).status).toBe(410);
  });

  test("denied and unknown codes", async () => {
    const { device_code, user_code } = (await call("POST", "/api/v1/device/start", undefined, { name: "x" })).json;
    const cookie = await webCookie("owner", "owner-password-1");
    await answer(cookie, user_code, false);
    expect((await call("POST", "/api/v1/device/poll", undefined, { device_code })).status).toBe(403);
    expect((await call("POST", "/api/v1/device/poll", undefined, { device_code: "esd_nope" })).status).toBe(410);
    const bad = await app.fetch(new Request("http://local/device?code=BBBB-BBBB", { headers: { cookie } }));
    expect(await bad.text()).toContain("invalid or has expired");
  });

  test("the approval page requires a browser login", async () => {
    const { user_code } = (await call("POST", "/api/v1/device/start", undefined, { name: "x" })).json;
    const res = await app.fetch(new Request(`http://local/device?code=${user_code}`));
    expect(res.headers.get("location")).toBe(`/login?next=${encodeURIComponent(`/device?code=${user_code}`)}`);
  });
});

describe("web", () => {
  async function webLogin() {
    const res = await app.fetch(
      new Request("http://local/login", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", origin: "http://local", host: "local" },
        body: "username=owner&password=owner-password-1",
      }),
    );
    expect(res.status).toBe(303);
    return res.headers.get("set-cookie")!.split(";")[0]!;
  }

  test("login, browse pages and reveal content", async () => {
    await call("PUT", "/api/v1/file?project=acme/web&env=development&name=root.env", admin, { content: enc("<b>KEY=1</b>"), base_version: 0 });
    const cookie = await webLogin();
    const get = (p: string) => app.fetch(new Request(`http://local${p}`, { headers: { cookie } }));
    for (const p of ["/", "/group?g=acme", "/project?p=acme/web", "/env?p=acme/web&e=development", "/file?p=acme/web&e=development&n=root.env", "/admin/users", "/admin/grants", "/admin/audit", "/tokens", "/account"]) {
      const r = await get(p);
      expect(r.status, p).toBe(200);
    }
    const content = await (await get("/file/content?p=acme/web&e=development&n=root.env")).text();
    expect(content).toContain("&lt;b&gt;KEY=1&lt;/b&gt;");
    expect((await get("/file?p=acme/web&e=development&n=nope")).status).toBe(404);
  });

  test("login only redirects to local paths", async () => {
    for (const [next, want] of [
      ["/project?p=acme/web", "/project?p=acme/web"],
      ["//evil.example", "/"],
      ["/\\evil.example", "/"],
      ["https://evil.example", "/"],
    ]) {
      const res = await app.fetch(
        new Request(`http://local/login?next=${encodeURIComponent(next!)}`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", origin: "http://local", host: "local" },
          body: "username=owner&password=owner-password-1",
        }),
      );
      expect(res.headers.get("location"), next).toBe(want!);
    }
  });

  test("cross-origin form posts are rejected", async () => {
    const cookie = await webLogin();
    const res = await app.fetch(
      new Request("http://local/groups", {
        method: "POST",
        headers: { cookie, "content-type": "application/x-www-form-urlencoded", origin: "https://evil.example", host: "local" },
        body: "slug=pwned",
      }),
    );
    expect(res.status).toBe(403);
  });

  test("redirects to setup when no users exist", async () => {
    sqlite.exec("DELETE FROM tokens; DELETE FROM grants; DELETE FROM users;");
    const res = await app.fetch(new Request("http://local/"));
    expect(res.headers.get("location")).toBe("/setup");
  });
});
