/** @jsxImportSource hono/jsx */
import { Hono } from "hono";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { AppError, atLeast, projectPath, type Actor, type Core, type Role, type Scope } from "../core";
import { utf8 } from "../crypto";
import { lineDiff } from "./diff";
import { Badge, Layout, fmtSize, fmtTime, qs } from "./layout";

type WebEnv = { Variables: { core: Core; actor: Actor | null; ip: string } };
type Form = Record<string, string | File>;

const COOKIE = "envslot_session";

const f = (form: Form, key: string) => {
  const v = form[key];
  return typeof v === "string" ? v.trim() : "";
};

const isHttps = (c: Context) => new URL(c.req.url).protocol === "https:" || c.req.header("x-forwarded-proto") === "https";

const flash = (c: Context) => ({ msg: c.req.query("msg"), err: c.req.query("err") });

function back(c: Context, path: string, kind: "msg" | "err", text: string) {
  const sep = path.includes("?") ? "&" : "?";
  return c.redirect(`${path}${sep}${kind}=${encodeURIComponent(text)}`, 303);
}

async function attempt(c: Context, onErrorPath: string, fn: () => Promise<Response>) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof AppError) return back(c, onErrorPath, "err", e.message);
    throw e;
  }
}

function decodeText(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

const RoleBadge = ({ role }: { role: Role }) => <Badge kind={role}>{role}</Badge>;

export function webRoutes() {
  const web = new Hono<WebEnv>();

  web.use("*", async (c, next) => {
    const token = getCookie(c, COOKIE);
    c.set("actor", token ? await c.var.core.authenticate(token, c.var.ip) : null);
    const path = c.req.path;
    if (path === "/setup" || path === "/login") return next();
    if (await c.var.core.needsSetup()) return c.redirect("/setup");
    if (!c.var.actor) return c.redirect(`/login${qs({ next: path === "/" ? undefined : c.req.url.slice(new URL(c.req.url).origin.length) })}`);
    if (c.var.actor.token.kind !== "session") return c.redirect("/login");
    await next();
  });

  const actor = (c: Context<WebEnv>) => c.var.actor!;

  // ---------- setup & login ----------

  web.get("/setup", async (c) => {
    if (!(await c.var.core.needsSetup())) return c.redirect("/login");
    return c.html(
      <Layout title="Setup" {...flash(c)}>
        <article>
          <h2>Create the first admin</h2>
          <p class="muted">Enter the setup token configured on the server as ENVSLOT_SETUP_TOKEN.</p>
          <form method="post" action="/setup">
            <input name="setup_token" type="password" placeholder="Setup token" required />
            <input name="username" placeholder="Admin username" autocomplete="username" required />
            <input name="password" type="password" placeholder="Password (min 10 chars)" autocomplete="new-password" minlength={10} required />
            <button type="submit">Create admin</button>
          </form>
        </article>
      </Layout>,
    );
  });

  web.post("/setup", async (c) =>
    attempt(c, "/setup", async () => {
      const form = await c.req.parseBody<Form>();
      await c.var.core.setup(f(form, "setup_token"), f(form, "username"), String(form.password ?? ""));
      return back(c, "/login", "msg", "Admin created. Log in.");
    }),
  );

  web.get("/login", (c) => {
    if (c.var.actor?.token.kind === "session") return c.redirect("/");
    return c.html(
      <Layout title="Log in" {...flash(c)}>
        <article style="max-width: 26rem; margin: 2rem auto">
          <h2>Log in</h2>
          <form method="post" action={`/login${qs({ next: c.req.query("next") })}`}>
            <input name="username" placeholder="Username" autocomplete="username" required autofocus />
            <input name="password" type="password" placeholder="Password" autocomplete="current-password" required />
            <button type="submit">Log in</button>
          </form>
        </article>
      </Layout>,
    );
  });

  web.post("/login", async (c) =>
    attempt(c, "/login", async () => {
      const form = await c.req.parseBody<Form>();
      const res = await c.var.core.login(f(form, "username"), String(form.password ?? ""), "session", "web", c.var.ip);
      setCookie(c, COOKIE, res.token, { httpOnly: true, secure: isHttps(c), sameSite: "Lax", path: "/", maxAge: 7 * 86400 });
      const next = c.req.query("next");
      return c.redirect(next && /^\/(?![\/\\])/.test(next) ? next : "/", 303);
    }),
  );

  web.post("/logout", async (c) => {
    if (c.var.actor) await c.var.core.logout(c.var.actor);
    deleteCookie(c, COOKIE, { path: "/" });
    return c.redirect("/login", 303);
  });

  // ---------- dashboard ----------

  web.get("/", async (c) => {
    const a = actor(c);
    const core = c.var.core;
    const groups = await core.listGroups(a);
    const projects = await core.listProjects(a);
    const byGroup = new Map<number | null, typeof projects>();
    for (const p of projects) byGroup.set(p.group_id, [...(byGroup.get(p.group_id) ?? []), p]);
    const ungrouped = byGroup.get(null) ?? [];
    const isAdmin = !!a.user.is_admin;
    const adminGroups: typeof groups = [];
    for (const g of groups) if (atLeast(await core.roleOnGroup(a, g.id), "admin")) adminGroups.push(g);

    return c.html(
      <Layout title="Projects" actor={a} {...flash(c)}>
        <h2>Projects</h2>
        {groups.length === 0 && ungrouped.length === 0 && <p class="muted">Nothing here yet.{isAdmin ? " Create a group or project below." : " Ask an admin for access."}</p>}
        {groups.map((g) => (
          <section>
            <h4>
              <a href={`/group${qs({ g: g.slug })}`}>{g.name}</a> <span class="muted">· {g.slug}</span>
            </h4>
            {g.description && <p class="muted">{g.description}</p>}
            <ProjectCards projects={byGroup.get(g.id) ?? []} />
          </section>
        ))}
        {ungrouped.length > 0 && (
          <section>
            <h4>Ungrouped</h4>
            <ProjectCards projects={ungrouped} />
          </section>
        )}
        {(isAdmin || adminGroups.length > 0) && (
          <div class="grid">
            <article>
              <h5>New project</h5>
              <form method="post" action="/projects">
                <input name="slug" placeholder="slug (e.g. web-app)" pattern="[a-z0-9][a-z0-9\-]{0,62}" required />
                <input name="name" placeholder="Display name (optional)" />
                <select name="group">
                  {isAdmin && <option value="">— no group —</option>}
                  {adminGroups.map((g) => (
                    <option value={g.slug}>{g.name}</option>
                  ))}
                </select>
                <button type="submit">Create project</button>
              </form>
            </article>
            {isAdmin && (
              <article>
                <h5>New group</h5>
                <form method="post" action="/groups">
                  <input name="slug" placeholder="slug (e.g. acme)" pattern="[a-z0-9][a-z0-9\-]{0,62}" required />
                  <input name="name" placeholder="Display name (optional)" />
                  <input name="description" placeholder="Description (optional)" />
                  <button type="submit">Create group</button>
                </form>
              </article>
            )}
          </div>
        )}
      </Layout>,
    );
  });

  const ProjectCards = ({ projects }: { projects: { path: string; name: string; description: string }[] }) =>
    projects.length === 0 ? (
      <p class="muted">No projects.</p>
    ) : (
      <div class="grid-cards">
        {projects.map((p) => (
          <article>
            <a href={`/project${qs({ p: p.path })}`}>
              <strong>{p.name}</strong>
            </a>
            <br />
            <small class="muted">{p.path}</small>
            {p.description && <p>{p.description}</p>}
          </article>
        ))}
      </div>
    );

  web.post("/groups", async (c) =>
    attempt(c, "/", async () => {
      const form = await c.req.parseBody<Form>();
      const g = await c.var.core.createGroup(actor(c), f(form, "slug"), f(form, "name"), f(form, "description"));
      return back(c, `/group${qs({ g: g.slug })}`, "msg", "Group created");
    }),
  );

  web.post("/projects", async (c) =>
    attempt(c, "/", async () => {
      const form = await c.req.parseBody<Form>();
      const p = await c.var.core.createProject(actor(c), f(form, "slug"), f(form, "name"), f(form, "group") || null, f(form, "description"));
      return back(c, `/project${qs({ p: projectPath(p) })}`, "msg", "Project created. Add environments below.");
    }),
  );

  // ---------- group ----------

  web.get("/group", async (c) => {
    const a = actor(c);
    const core = c.var.core;
    const g = await core.getGroup(a, c.req.query("g") ?? "");
    const projects = await core.listProjects(a, g.id);
    return c.html(
      <Layout title={g.name} actor={a} crumbs={[["Projects", "/"], [g.name, ""]]} {...flash(c)}>
        <hgroup>
          <h2>{g.name}</h2>
          <p>
            group <code>{g.slug}</code> {g.description && `· ${g.description}`}
          </p>
        </hgroup>
        <ProjectCards projects={projects} />
        {!!a.user.is_admin && (
          <>
            <article>
              <h5>Edit group</h5>
              <form method="post" action={`/group/edit${qs({ g: g.slug })}`}>
                <input name="name" value={g.name} />
                <input name="description" value={g.description} placeholder="Description" />
                <button type="submit">Save</button>
              </form>
            </article>
            <details class="danger">
              <summary>Delete group</summary>
              <form method="post" action={`/group/delete${qs({ g: g.slug })}`} onsubmit="return confirm('Delete this group?')">
                <p class="muted">Only empty groups can be deleted. Move projects to another group first.</p>
                <button type="submit" class="secondary">
                  Delete group
                </button>
              </form>
            </details>
          </>
        )}
      </Layout>,
    );
  });

  web.post("/group/edit", async (c) => {
    const g = c.req.query("g") ?? "";
    return attempt(c, `/group${qs({ g })}`, async () => {
      const form = await c.req.parseBody<Form>();
      await c.var.core.updateGroup(actor(c), g, { name: f(form, "name"), description: f(form, "description") });
      return back(c, `/group${qs({ g })}`, "msg", "Saved");
    });
  });

  web.post("/group/delete", async (c) => {
    const g = c.req.query("g") ?? "";
    return attempt(c, `/group${qs({ g })}`, async () => {
      await c.var.core.deleteGroup(actor(c), g);
      return back(c, "/", "msg", "Group deleted");
    });
  });

  // ---------- project ----------

  web.get("/project", async (c) => {
    const a = actor(c);
    const core = c.var.core;
    const ref = c.req.query("p") ?? "";
    const p = await core.getProject(a, ref);
    const envs = await core.listEnvs(a, p);
    const role = await core.roleOnProject(a, p);
    const isAdmin = !!a.user.is_admin;
    const groups = isAdmin ? await core.listGroups(a) : [];
    const path = projectPath(p);
    const firstEnv = envs.find((e) => !e.protected)?.slug ?? envs[0]?.slug ?? "development";
    const crumbs: [string, string][] = [["Projects", "/"]];
    if (p.group_slug) crumbs.push([p.group_slug, `/group${qs({ g: p.group_slug })}`]);
    crumbs.push([p.name, ""]);

    return c.html(
      <Layout title={p.name} actor={a} crumbs={crumbs} {...flash(c)}>
        <hgroup>
          <h2>{p.name}</h2>
          <p>
            <code>{path}</code> {role && <RoleBadge role={role} />}
          </p>
        </hgroup>
        <table>
          <thead>
            <tr>
              <th>Environment</th>
              <th>Slug</th>
              <th>Your access</th>
            </tr>
          </thead>
          <tbody>
            {envs.map((e) => (
              <tr>
                <td>
                  <a href={`/env${qs({ p: path, e: e.slug })}`}>{e.name}</a> {!!e.protected && <Badge kind="protected">protected</Badge>}
                </td>
                <td>
                  <code>{e.slug}</code>
                </td>
                <td>
                  <RoleBadge role={e.role} />
                </td>
              </tr>
            ))}
            {envs.length === 0 && (
              <tr>
                <td colspan={3} class="muted">
                  No environments you can access.
                </td>
              </tr>
            )}
          </tbody>
        </table>

        {atLeast(role, "admin") && (
          <article>
            <h5>New environment</h5>
            <form method="post" action={`/envs${qs({ p: path })}`}>
              <div class="row">
                <input name="slug" placeholder="slug (e.g. development)" pattern="[a-z0-9][a-z0-9\-]{0,62}" required />
                <input name="name" placeholder="Display name (optional)" />
              </div>
              {isAdmin && (
                <label>
                  <input type="checkbox" name="protected" value="1" /> Protected — only users granted on this environment directly can access it
                  (use for production)
                </label>
              )}
              <button type="submit">Create environment</button>
            </form>
          </article>
        )}

        <article>
          <h5>Use it from a repo</h5>
          <p class="muted">
            Commit an <code>envslot.toml</code> at the repo root, then run <code>envslot pull</code>.
          </p>
          <pre>
            <code>{`project = "${path}"\nenv = "${firstEnv}"\n\n[files]\n".env" = "root.env"\n"apps/api/.env" = "api.env"\n".mcp.json" = "mcp.json"`}</code>
          </pre>
        </article>

        {isAdmin && (
          <>
            <article>
              <h5>Project settings</h5>
              <form method="post" action={`/project/edit${qs({ p: path })}`}>
                <label>
                  Name
                  <input name="name" value={p.name} />
                </label>
                <label>
                  Description
                  <input name="description" value={p.description} />
                </label>
                <label>
                  Group
                  <select name="group">
                    <option value="" selected={!p.group_slug}>
                      — no group —
                    </option>
                    {groups.map((g) => (
                      <option value={g.slug} selected={g.slug === p.group_slug}>
                        {g.name} ({g.slug})
                      </option>
                    ))}
                  </select>
                  <small>Changing the group changes the project path; update envslot.toml in its repos.</small>
                </label>
                <button type="submit">Save</button>
              </form>
            </article>
            <details class="danger">
              <summary>Delete project</summary>
              <form method="post" action={`/project/delete${qs({ p: path })}`} onsubmit="return confirm('Delete this project, all its environments and files?')">
                <p>This deletes every environment and file in the project. It cannot be undone.</p>
                <button type="submit" class="secondary">
                  Delete project
                </button>
              </form>
            </details>
          </>
        )}
      </Layout>,
    );
  });

  web.post("/project/edit", async (c) => {
    const p = c.req.query("p") ?? "";
    return attempt(c, `/project${qs({ p })}`, async () => {
      const form = await c.req.parseBody<Form>();
      const updated = await c.var.core.updateProject(actor(c), p, { name: f(form, "name"), description: f(form, "description"), group: f(form, "group") || null });
      return back(c, `/project${qs({ p: projectPath(updated) })}`, "msg", "Saved");
    });
  });

  web.post("/project/delete", async (c) => {
    const p = c.req.query("p") ?? "";
    return attempt(c, `/project${qs({ p })}`, async () => {
      await c.var.core.deleteProject(actor(c), p);
      return back(c, "/", "msg", "Project deleted");
    });
  });

  web.post("/envs", async (c) => {
    const p = c.req.query("p") ?? "";
    return attempt(c, `/project${qs({ p })}`, async () => {
      const form = await c.req.parseBody<Form>();
      const slug = f(form, "slug");
      await c.var.core.createEnv(actor(c), p, slug, f(form, "name"), f(form, "protected") === "1");
      return back(c, `/env${qs({ p, e: slug })}`, "msg", "Environment created");
    });
  });

  // ---------- environment ----------

  web.get("/env", async (c) => {
    const a = actor(c);
    const core = c.var.core;
    const p = c.req.query("p") ?? "";
    const e = c.req.query("e") ?? "";
    const { project, env, role } = await core.getEnv(a, p, e);
    const files = await core.listFiles(env);
    const path = projectPath(project);
    const canWrite = atLeast(role, "write");
    const grants = a.user.is_admin ? (await core.listGrants(a)).filter((g) => g.target === `${path}:${env.slug}` || g.target === path || (project.group_slug && g.target === project.group_slug && g.scope === "group")) : [];

    return c.html(
      <Layout
        title={`${project.name} · ${env.name}`}
        actor={a}
        crumbs={[["Projects", "/"], ...(project.group_slug ? ([[project.group_slug, `/group${qs({ g: project.group_slug })}`]] as [string, string][]) : []), [project.name, `/project${qs({ p: path })}`], [env.name, ""]]}
        {...flash(c)}
      >
        <hgroup>
          <h2>
            {env.name} {!!env.protected && <Badge kind="protected">protected</Badge>}
          </h2>
          <p>
            <code>
              {path}:{env.slug}
            </code>{" "}
            <RoleBadge role={role} />
          </p>
        </hgroup>

        <table>
          <thead>
            <tr>
              <th>File</th>
              <th>Version</th>
              <th>Size</th>
              <th>Updated</th>
            </tr>
          </thead>
          <tbody>
            {files.map((file) => (
              <tr>
                <td>
                  <a href={`/file${qs({ p: path, e: env.slug, n: file.name })}`}>
                    <code>{file.name}</code>
                  </a>
                </td>
                <td>v{file.current_version}</td>
                <td>{fmtSize(file.size)}</td>
                <td>
                  {fmtTime(file.updated_at)} {file.updated_by && <span class="muted">by {file.updated_by}</span>}
                </td>
              </tr>
            ))}
            {files.length === 0 && (
              <tr>
                <td colspan={4} class="muted">
                  No files yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>

        {canWrite && (
          <article>
            <h5>Add file</h5>
            <form method="post" action={`/file/new${qs({ p: path, e: env.slug })}`} enctype="multipart/form-data">
              <input name="name" placeholder="Name, e.g. root.env, api.env, mcp.json" required />
              <textarea name="content" class="content" placeholder="Paste content here, or upload a file below"></textarea>
              <input type="file" name="upload" />
              <button type="submit">Save file</button>
            </form>
          </article>
        )}

        {!!a.user.is_admin && (
          <>
            <article>
              <h5>Who has access</h5>
              {env.protected ? (
                <p class="muted">Protected: only admins and users granted on this environment directly.</p>
              ) : (
                <p class="muted">Admins, plus grants on this environment, its project and its group.</p>
              )}
              <ul>
                {grants
                  .filter((g) => !env.protected || g.scope === "environment")
                  .map((g) => (
                    <li>
                      {g.username} <RoleBadge role={g.role} /> <span class="muted">via {g.scope}</span>
                    </li>
                  ))}
              </ul>
              <a href="/admin/grants">Manage access →</a>
            </article>
            <article>
              <h5>Environment settings</h5>
              <form method="post" action={`/env/edit${qs({ p: path, e: env.slug })}`}>
                <input name="name" value={env.name} />
                <label>
                  <input type="checkbox" name="protected" value="1" checked={!!env.protected} /> Protected
                </label>
                <button type="submit">Save</button>
              </form>
            </article>
            <details class="danger">
              <summary>Delete environment</summary>
              <form method="post" action={`/env/delete${qs({ p: path, e: env.slug })}`} onsubmit="return confirm('Delete this environment and all its files?')">
                <button type="submit" class="secondary">
                  Delete environment and all its files
                </button>
              </form>
            </details>
          </>
        )}
      </Layout>,
    );
  });

  web.post("/env/edit", async (c) => {
    const p = c.req.query("p") ?? "";
    const e = c.req.query("e") ?? "";
    return attempt(c, `/env${qs({ p, e })}`, async () => {
      const form = await c.req.parseBody<Form>();
      await c.var.core.updateEnv(actor(c), p, e, { name: f(form, "name"), protected: f(form, "protected") === "1" });
      return back(c, `/env${qs({ p, e })}`, "msg", "Saved");
    });
  });

  web.post("/env/delete", async (c) => {
    const p = c.req.query("p") ?? "";
    const e = c.req.query("e") ?? "";
    return attempt(c, `/env${qs({ p, e })}`, async () => {
      await c.var.core.deleteEnv(actor(c), p, e);
      return back(c, `/project${qs({ p })}`, "msg", "Environment deleted");
    });
  });

  // ---------- files ----------

  web.post("/file/new", async (c) => {
    const p = c.req.query("p") ?? "";
    const e = c.req.query("e") ?? "";
    return attempt(c, `/env${qs({ p, e })}`, async () => {
      const form = await c.req.parseBody<Form>();
      const name = f(form, "name");
      const upload = form.upload;
      const content =
        upload instanceof File && upload.size > 0 ? new Uint8Array(await upload.arrayBuffer()) : utf8.encode(typeof form.content === "string" ? form.content : "");
      await c.var.core.putFile(actor(c), p, e, name, content, 0, "created in web UI");
      return back(c, `/file${qs({ p, e, n: name })}`, "msg", "File saved");
    });
  });

  web.get("/file", async (c) => {
    const a = actor(c);
    const core = c.var.core;
    const p = c.req.query("p") ?? "";
    const e = c.req.query("e") ?? "";
    const n = c.req.query("n") ?? "";
    const { project, env, role } = await core.getEnv(a, p, e);
    const history = await core.history(a, p, e, n);
    const path = projectPath(project);
    const current = history[0];
    const canWrite = atLeast(role, "write");

    return c.html(
      <Layout title={n} actor={a} crumbs={[["Projects", "/"], [project.name, `/project${qs({ p: path })}`], [env.name, `/env${qs({ p: path, e: env.slug })}`], [n, ""]]} {...flash(c)}>
        <hgroup>
          <h2>
            <code>{n}</code>
          </h2>
          <p>
            {path}:{env.slug} · v{current?.version} · {fmtSize(current?.size)} {!!env.protected && <Badge kind="protected">protected</Badge>}
          </p>
        </hgroup>

        <div id="content">
          <button hx-get={`/file/content${qs({ p: path, e: env.slug, n, edit: canWrite ? "1" : "" })}`} hx-target="#content" hx-swap="innerHTML">
            {canWrite ? "Reveal & edit" : "Reveal"}
          </button>
        </div>

        <h4>History</h4>
        <table>
          <thead>
            <tr>
              <th>Version</th>
              <th>When</th>
              <th>By</th>
              <th>Note</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {history.map((v, i) => (
              <tr>
                <td>v{v.version}</td>
                <td>{fmtTime(v.created_at)}</td>
                <td>{v.created_by ?? "—"}</td>
                <td class="muted">{v.message}</td>
                <td class="actions">
                  <button class="outline small" hx-get={`/file/content${qs({ p: path, e: env.slug, n, v: v.version })}`} hx-target="#preview">
                    view
                  </button>
                  {i < history.length - 1 && (
                    <button class="outline small" hx-get={`/file/diff${qs({ p: path, e: env.slug, n, v: v.version })}`} hx-target="#preview">
                      diff
                    </button>
                  )}
                  {canWrite && i > 0 && (
                    <form method="post" action={`/file/restore${qs({ p: path, e: env.slug, n, v: v.version })}`} class="inline">
                      <button class="outline secondary small">restore</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div id="preview"></div>

        {canWrite && (
          <details class="danger">
            <summary>Delete file</summary>
            <form method="post" action={`/file/delete${qs({ p: path, e: env.slug, n })}`} onsubmit="return confirm('Delete this file and its history?')">
              <button type="submit" class="secondary">
                Delete file and all versions
              </button>
            </form>
          </details>
        )}
      </Layout>,
    );
  });

  web.get("/file/content", async (c) => {
    const a = actor(c);
    const p = c.req.query("p") ?? "";
    const e = c.req.query("e") ?? "";
    const n = c.req.query("n") ?? "";
    const v = c.req.query("v");
    const file = await c.var.core.readFile(a, p, e, n, v ? Number(v) : undefined);
    const text = decodeText(file.content);
    if (text === null) return c.html(<p class="muted">Binary file ({fmtSize(file.content.length)}). Use the CLI to fetch it.</p>);
    if (c.req.query("edit") === "1") {
      return c.html(
        <form method="post" action={`/file/save${qs({ p, e, n })}`}>
          <input type="hidden" name="base_version" value={String(file.version)} />
          <textarea name="content" class="content" spellcheck={false}>
            {"\n" + text}
          </textarea>
          <div class="row">
            <input name="message" placeholder="Change note (optional)" />
            <button type="submit">Save new version</button>
          </div>
        </form>,
      );
    }
    return c.html(
      <article>
        <header>
          v{file.version}
          {file.version !== file.current_version && <span class="muted"> (current is v{file.current_version})</span>}
        </header>
        <pre class="content">{"\n" + text}</pre>
      </article>,
    );
  });

  web.get("/file/diff", async (c) => {
    const a = actor(c);
    const p = c.req.query("p") ?? "";
    const e = c.req.query("e") ?? "";
    const n = c.req.query("n") ?? "";
    const v = Number(c.req.query("v"));
    const [newer, older] = await Promise.all([c.var.core.readFile(a, p, e, n, v), c.var.core.readFile(a, p, e, n, v - 1)]);
    const nt = decodeText(newer.content);
    const ot = decodeText(older.content);
    const diff = nt !== null && ot !== null ? lineDiff(ot, nt) : null;
    if (!diff) return c.html(<p class="muted">Can't diff these versions (binary or too large).</p>);
    return c.html(
      <article>
        <header>
          v{v - 1} → v{v}
        </header>
        <div class="diff">
          {diff.map((d) => (
            <span class={d.op}>
              {d.op === "add" ? "+ " : d.op === "del" ? "- " : "  "}
              {d.text}
            </span>
          ))}
        </div>
      </article>,
    );
  });

  web.post("/file/save", async (c) => {
    const p = c.req.query("p") ?? "";
    const e = c.req.query("e") ?? "";
    const n = c.req.query("n") ?? "";
    return attempt(c, `/file${qs({ p, e, n })}`, async () => {
      const form = await c.req.parseBody<Form>();
      const content = typeof form.content === "string" ? form.content.replace(/\r\n/g, "\n") : "";
      const res = await c.var.core.putFile(actor(c), p, e, n, utf8.encode(content), Number(f(form, "base_version")), f(form, "message"));
      return back(c, `/file${qs({ p, e, n })}`, "msg", res.unchanged ? "No changes" : `Saved v${res.version}`);
    });
  });

  web.post("/file/restore", async (c) => {
    const p = c.req.query("p") ?? "";
    const e = c.req.query("e") ?? "";
    const n = c.req.query("n") ?? "";
    return attempt(c, `/file${qs({ p, e, n })}`, async () => {
      const res = await c.var.core.restoreVersion(actor(c), p, e, n, Number(c.req.query("v")));
      return back(c, `/file${qs({ p, e, n })}`, "msg", res.unchanged ? "Already identical to that version" : `Restored as v${res.version}`);
    });
  });

  web.post("/file/delete", async (c) => {
    const p = c.req.query("p") ?? "";
    const e = c.req.query("e") ?? "";
    const n = c.req.query("n") ?? "";
    return attempt(c, `/file${qs({ p, e, n })}`, async () => {
      await c.var.core.deleteFile(actor(c), p, e, n);
      return back(c, `/env${qs({ p, e })}`, "msg", "File deleted");
    });
  });

  // ---------- CLI login via browser ----------

  web.get("/device", async (c) => {
    const a = actor(c);
    const code = c.req.query("code") ?? "";
    const askForCode = (err?: string) =>
      c.html(
        <Layout title="Log in the CLI" actor={a} err={err}>
          <article style="max-width: 30rem; margin: 2rem auto">
            <h2>Log in the CLI</h2>
            <p>Enter the code shown by <code>envslot login</code>.</p>
            <form method="get" action="/device">
              <input name="code" placeholder="XXXX-XXXX" autocomplete="off" autofocus required style="text-transform: uppercase; letter-spacing: .15em" />
              <button type="submit">Continue</button>
            </form>
          </article>
        </Layout>,
      );
    if (!code) return askForCode();
    let req;
    try {
      req = await c.var.core.deviceRequest(a, code);
    } catch (e) {
      if (e instanceof AppError) return askForCode(e.message);
      throw e;
    }
    return c.html(
      <Layout title="Log in the CLI" actor={a}>
        <article style="max-width: 34rem; margin: 2rem auto">
          <h2>Log in the CLI?</h2>
          <p>
            <strong>{req.client_name}</strong> wants to use envslot as <strong>{a.user.username}</strong>, with all of your access.
          </p>
          <p class="muted">
            Code <code>{req.user_code}</code> · requested from {req.client_ip || "an unknown address"} · {fmtTime(req.created_at)}
          </p>
          <p class="muted">Only approve this if you just ran envslot login and the code matches your terminal.</p>
          <div class="grid">
            <form method="post" action={`/device/answer${qs({ code: req.user_code, approve: "1" })}`}>
              <button type="submit">Approve</button>
            </form>
            <form method="post" action={`/device/answer${qs({ code: req.user_code })}`}>
              <button type="submit" class="secondary outline">
                Deny
              </button>
            </form>
          </div>
        </article>
      </Layout>,
    );
  });

  web.post("/device/answer", async (c) => {
    const code = c.req.query("code") ?? "";
    return attempt(c, `/device${qs({ code })}`, async () => {
      const approve = c.req.query("approve") === "1";
      const req = await c.var.core.answerDeviceRequest(actor(c), code, approve);
      return c.html(
        <Layout title="Log in the CLI" actor={actor(c)}>
          <article style="max-width: 30rem; margin: 2rem auto">
            <h2>{approve ? "CLI logged in" : "Request denied"}</h2>
            <p>
              {approve
                ? `You can close this tab and go back to the terminal on ${req.client_name}.`
                : "The CLI was not given access. You can close this tab."}
            </p>
          </article>
        </Layout>,
      );
    });
  });

  // ---------- admin: users ----------

  web.get("/admin/users", async (c) => {
    const a = actor(c);
    const users = await c.var.core.listUsers(a);
    return c.html(
      <Layout title="Users" actor={a} {...flash(c)}>
        <h2>Users</h2>
        <table>
          <thead>
            <tr>
              <th>User</th>
              <th>Created</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr>
                <td>
                  {u.username} {!!u.is_admin && <Badge kind="admin">admin</Badge>} {!!u.disabled && <Badge kind="protected">disabled</Badge>}
                </td>
                <td>{fmtTime(u.created_at)}</td>
                <td class="actions">
                  <a class="small" role="button" href={`/admin/grants${qs({ user: u.username })}`}>
                    access
                  </a>
                  {u.id !== a.user.id && (
                    <>
                      <form method="post" action={`/admin/users/update${qs({ u: u.username, is_admin: u.is_admin ? "0" : "1" })}`} class="inline">
                        <button class="outline small">{u.is_admin ? "remove admin" : "make admin"}</button>
                      </form>
                      <form method="post" action={`/admin/users/update${qs({ u: u.username, disabled: u.disabled ? "0" : "1" })}`} class="inline">
                        <button class="outline secondary small">{u.disabled ? "enable" : "disable"}</button>
                      </form>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div class="grid">
          <article>
            <h5>New user</h5>
            <form method="post" action="/admin/users">
              <input name="username" placeholder="Username" required />
              <input name="password" type="password" placeholder="Initial password (min 10)" minlength={10} required autocomplete="new-password" />
              <label>
                <input type="checkbox" name="is_admin" value="1" /> Admin
              </label>
              <button type="submit">Create user</button>
            </form>
          </article>
          <article>
            <h5>Reset a password</h5>
            <form method="post" action="/admin/users/password">
              <select name="username">
                {users
                  .filter((u) => u.id !== a.user.id)
                  .map((u) => (
                    <option>{u.username}</option>
                  ))}
              </select>
              <input name="password" type="password" placeholder="New password (min 10)" minlength={10} required autocomplete="new-password" />
              <button type="submit">Reset password</button>
            </form>
          </article>
        </div>
      </Layout>,
    );
  });

  web.post("/admin/users", async (c) =>
    attempt(c, "/admin/users", async () => {
      const form = await c.req.parseBody<Form>();
      await c.var.core.createUser(actor(c), f(form, "username"), String(form.password ?? ""), f(form, "is_admin") === "1");
      return back(c, "/admin/users", "msg", "User created");
    }),
  );

  web.post("/admin/users/update", async (c) =>
    attempt(c, "/admin/users", async () => {
      const isAdmin = c.req.query("is_admin");
      const disabled = c.req.query("disabled");
      await c.var.core.updateUser(actor(c), c.req.query("u") ?? "", {
        isAdmin: isAdmin === undefined ? undefined : isAdmin === "1",
        disabled: disabled === undefined ? undefined : disabled === "1",
      });
      return back(c, "/admin/users", "msg", "Updated");
    }),
  );

  web.post("/admin/users/password", async (c) =>
    attempt(c, "/admin/users", async () => {
      const form = await c.req.parseBody<Form>();
      await c.var.core.setPassword(actor(c), f(form, "username"), String(form.password ?? ""));
      return back(c, "/admin/users", "msg", "Password reset; their sessions were signed out");
    }),
  );

  // ---------- admin: grants ----------

  web.get("/admin/grants", async (c) => {
    const a = actor(c);
    const core = c.var.core;
    const userFilter = c.req.query("user");
    const grants = await core.listGrants(a, userFilter);
    const users = await core.listUsers(a);
    const groups = await core.listGroups(a);
    const projects = await core.listProjects(a);
    const envTargets: string[] = [];
    for (const p of projects) for (const e of await core.listEnvs(a, p)) envTargets.push(`${p.path}:${e.slug}${e.protected ? " (protected)" : ""}`);

    return c.html(
      <Layout title="Access" actor={a} {...flash(c)}>
        <h2>Access {userFilter && <small class="muted">for {userFilter}</small>}</h2>
        <p class="muted">
          A grant on a group covers all its projects; a grant on a project covers all its environments — except <strong>protected</strong> environments, which
          need a grant on the environment itself. Admins can access everything.
        </p>
        <table>
          <thead>
            <tr>
              <th>User</th>
              <th>Scope</th>
              <th>Target</th>
              <th>Role</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {grants.map((g) => (
              <tr>
                <td>{g.username}</td>
                <td>{g.scope}</td>
                <td>
                  <code>{g.target}</code>
                </td>
                <td>
                  <RoleBadge role={g.role} />
                </td>
                <td>
                  <form method="post" action={`/admin/grants/revoke${qs({ id: g.id, user: userFilter })}`} class="inline">
                    <button class="outline secondary small">revoke</button>
                  </form>
                </td>
              </tr>
            ))}
            {grants.length === 0 && (
              <tr>
                <td colspan={5} class="muted">
                  No grants.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <article>
          <h5>Grant access</h5>
          <form method="post" action={`/admin/grants${qs({ user: userFilter })}`}>
            <div class="grid">
              <select name="user" required>
                {users
                  .filter((u) => !u.is_admin)
                  .map((u) => (
                    <option selected={u.username === userFilter}>{u.username}</option>
                  ))}
              </select>
              <select name="role">
                <option value="read">read — pull files</option>
                <option value="write" selected>
                  write — pull & push files
                </option>
                <option value="admin">admin — also create environments/projects</option>
              </select>
            </div>
            <select name="target" required>
              <optgroup label="Groups">
                {groups.map((g) => (
                  <option value={`group|${g.slug}`}>{g.slug}</option>
                ))}
              </optgroup>
              <optgroup label="Projects">
                {projects.map((p) => (
                  <option value={`project|${p.path}`}>{p.path}</option>
                ))}
              </optgroup>
              <optgroup label="Environments">
                {envTargets.map((t) => (
                  <option value={`environment|${t.replace(" (protected)", "")}`}>{t}</option>
                ))}
              </optgroup>
            </select>
            <button type="submit">Grant</button>
          </form>
        </article>
      </Layout>,
    );
  });

  web.post("/admin/grants", async (c) => {
    const user = c.req.query("user");
    return attempt(c, `/admin/grants${qs({ user })}`, async () => {
      const form = await c.req.parseBody<Form>();
      const [scope, target] = f(form, "target").split("|");
      await c.var.core.grant(actor(c), f(form, "user"), scope as Scope, target ?? "", f(form, "role") as Role);
      return back(c, `/admin/grants${qs({ user })}`, "msg", "Access granted");
    });
  });

  web.post("/admin/grants/revoke", async (c) => {
    const user = c.req.query("user");
    return attempt(c, `/admin/grants${qs({ user })}`, async () => {
      await c.var.core.revokeById(actor(c), Number(c.req.query("id")));
      return back(c, `/admin/grants${qs({ user })}`, "msg", "Revoked");
    });
  });

  // ---------- admin: audit ----------

  web.get("/admin/audit", async (c) => {
    const a = actor(c);
    const rows = await c.var.core.listAudit(a, 300);
    return c.html(
      <Layout title="Audit log" actor={a} {...flash(c)}>
        <h2>Audit log</h2>
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>User</th>
              <th>Action</th>
              <th>Target</th>
              <th>Detail</th>
              <th>IP</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr>
                <td>{fmtTime(r.created_at)}</td>
                <td>{r.username || "—"}</td>
                <td>
                  <code>{r.action}</code>
                </td>
                <td>{r.target}</td>
                <td class="muted">{r.detail}</td>
                <td class="muted">{r.ip}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Layout>,
    );
  });

  // ---------- tokens ----------

  web.get("/tokens", async (c) => {
    const a = actor(c);
    const tokens = await c.var.core.listTokens(a);
    const projects = await c.var.core.listProjects(a);
    const envTargets: string[] = [];
    for (const p of projects) for (const e of await c.var.core.listEnvs(a, p)) if (atLeast(e.role, "read")) envTargets.push(`${p.path}:${e.slug}`);
    return c.html(
      <Layout title="Tokens" actor={a} {...flash(c)}>
        <h2>Tokens</h2>
        <p class="muted">
          Web sessions and CLI logins appear here. <strong>Machine tokens</strong> are for servers and CI: limited to one environment, set as{" "}
          <code>ENVSLOT_TOKEN</code>.
        </p>
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Kind</th>
              <th>Scope</th>
              <th>Last used</th>
              <th>Expires</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {tokens.map((t) => (
              <tr>
                <td>
                  {t.name} {!!t.current && <Badge>this session</Badge>}
                </td>
                <td>{t.kind}</td>
                <td>{t.target ? `${t.target} (${t.role_cap})` : "your access"}</td>
                <td>{fmtTime(t.last_used_at)}</td>
                <td>{t.expires_at ? fmtTime(t.expires_at) : "never"}</td>
                <td>
                  {!t.current && (
                    <form method="post" action={`/tokens/revoke${qs({ id: t.id })}`} class="inline">
                      <button class="outline secondary small">revoke</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <article>
          <h5>New machine token</h5>
          <form method="post" action="/tokens">
            <div class="grid">
              <input name="name" placeholder="Name, e.g. prod-vm-1" required />
              <select name="target" required>
                {envTargets.map((t) => (
                  <option>{t}</option>
                ))}
              </select>
              <select name="role">
                <option value="read">read</option>
                <option value="write">write</option>
              </select>
              <input name="ttl_days" type="number" min="1" placeholder="Expires in days (blank = never)" />
            </div>
            <button type="submit">Create token</button>
          </form>
        </article>
      </Layout>,
    );
  });

  web.post("/tokens", async (c) =>
    attempt(c, "/tokens", async () => {
      const a = actor(c);
      const form = await c.req.parseBody<Form>();
      const target = f(form, "target");
      const idx = target.lastIndexOf(":");
      const ttl = Number(f(form, "ttl_days")) || undefined;
      const res = await c.var.core.createMachineToken(a, f(form, "name"), target.slice(0, idx), target.slice(idx + 1), f(form, "role") as "read" | "write", ttl);
      return c.html(
        <Layout title="Token created" actor={a}>
          <h2>Machine token created</h2>
          <p>Copy it now — it won't be shown again.</p>
          <p class="secret-token">{res.token}</p>
          <pre>
            <code>{`export ENVSLOT_SERVER=${new URL(c.req.url).origin}\nexport ENVSLOT_TOKEN=${res.token}\nenvslot pull --env ${target.slice(idx + 1)}`}</code>
          </pre>
          <a href="/tokens">Back to tokens</a>
        </Layout>,
      );
    }),
  );

  web.post("/tokens/revoke", async (c) =>
    attempt(c, "/tokens", async () => {
      await c.var.core.revokeToken(actor(c), Number(c.req.query("id")));
      return back(c, "/tokens", "msg", "Token revoked");
    }),
  );

  // ---------- account ----------

  web.get("/account", (c) => {
    const a = actor(c);
    return c.html(
      <Layout title="Account" actor={a} {...flash(c)}>
        <h2>{a.user.username}</h2>
        <article style="max-width: 30rem">
          <h5>Change password</h5>
          <form method="post" action="/account/password">
            <input name="current" type="password" placeholder="Current password" required autocomplete="current-password" />
            <input name="password" type="password" placeholder="New password (min 10)" minlength={10} required autocomplete="new-password" />
            <button type="submit">Change password</button>
          </form>
          <small class="muted">Changing your password signs out your other sessions and CLI logins.</small>
        </article>
      </Layout>,
    );
  });

  web.post("/account/password", async (c) =>
    attempt(c, "/account", async () => {
      const a = actor(c);
      const form = await c.req.parseBody<Form>();
      await c.var.core.setPassword(a, a.user.username, String(form.password ?? ""), String(form.current ?? ""));
      return back(c, "/account", "msg", "Password changed");
    }),
  );

  return web;
}
