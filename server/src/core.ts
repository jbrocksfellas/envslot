import type { DB, Stmt } from "./db";
import { stmt } from "./db";
import { Keyring, hashPassword, hashToken, newToken, randomBytes, verifyPassword } from "./crypto";
import { validateMcp } from "./mcp";

export type Role = "read" | "write" | "admin";
export type Scope = "group" | "project" | "environment";
export type TokenKind = "session" | "cli" | "machine";
export type FileKind = "file" | "mcp";
export const FILE_KINDS: FileKind[] = ["file", "mcp"];

const RANK: Record<Role, number> = { read: 1, write: 2, admin: 3 };
export const atLeast = (role: Role | null, min: Role) => role !== null && RANK[role] >= RANK[min];
const maxRole = (...roles: (Role | null | undefined)[]): Role | null =>
  roles.reduce<Role | null>((best, r) => (r && (!best || RANK[r] > RANK[best]) ? r : best), null);
const minRole = (a: Role | null, b: Role | null): Role | null => (a && b ? (RANK[a] <= RANK[b] ? a : b) : null);

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
export const USERNAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
export const FILE_NAME_RE = /^(?!.*\.\.)(?!\/)[A-Za-z0-9._\/-]{1,200}(?<!\/)$/;
export const MAX_FILE_BYTES = 1024 * 1024;
const SESSION_TTL_MS = 7 * 24 * 3600 * 1000;
export const ALL_PROJECTS = "*";
export const MY_ENV = "@me";
const DEVICE_TTL_MS = 10 * 60 * 1000;
export const DEVICE_POLL_SECONDS = 2;
const USER_CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXZ";

export const normalizeUserCode = (raw: string) => {
  const c = raw.toUpperCase().replace(/[^A-Z]/g, "");
  return c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : "";
};

export interface User {
  id: number;
  username: string;
  is_admin: number;
  disabled: number;
  created_at: number;
}
interface UserWithHash extends User {
  password_hash: string;
}
export interface TokenRow {
  id: number;
  user_id: number;
  kind: TokenKind;
  name: string;
  environment_id: number | null;
  env_scope: string | null;
  role_cap: "read" | "write" | null;
  expires_at: number | null;
  last_used_at: number | null;
  created_at: number;
}
export interface Group {
  id: number;
  slug: string;
  name: string;
  description: string;
  created_at: number;
}
export interface Project {
  id: number;
  group_id: number | null;
  group_slug: string | null;
  slug: string;
  name: string;
  description: string;
  created_at: number;
}
export interface Environment {
  id: number;
  project_id: number;
  slug: string;
  name: string;
  protected: number;
  owner_id: number | null;
  wrapped_key: string;
  created_at: number;
}
export interface FileRow {
  id: number;
  environment_id: number;
  name: string;
  kind: FileKind;
  current_version: number;
  created_at: number;
  updated_at: number;
  updated_by: string | null;
  size: number | null;
}
export interface FileVersion {
  version: number;
  size: number;
  message: string;
  created_by: string | null;
  created_at: number;
}
export interface DeviceRequest {
  id: number;
  user_code: string;
  client_name: string;
  client_ip: string;
  status: "pending" | "approved" | "denied";
  user_id: number | null;
  expires_at: number;
  created_at: number;
}
export interface GrantRow {
  id: number;
  user_id: number;
  username: string;
  scope: Scope;
  scope_id: number;
  role: Role;
  target: string;
  created_at: number;
}
export interface AuditRow {
  id: number;
  username: string;
  action: string;
  target: string;
  detail: string;
  ip: string;
  created_at: number;
}

export interface Actor {
  user: User;
  token: TokenRow;
  ip: string;
  grants?: { scope: Scope; scope_id: number; role: Role }[];
}

export class AppError extends Error {
  constructor(
    public status: 400 | 401 | 403 | 404 | 409 | 410 | 413,
    message: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}
const bad = (msg: string) => new AppError(400, msg);
const notFound = (what: string) => new AppError(404, `${what} not found`);
const forbidden = (msg = "permission denied") => new AppError(403, msg);
export const personalSlug = (username: string) =>
  username.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 63).replace(/-+$/, "") || "me";
export const RESERVED_USERNAMES = new Set([
  "development",
  "dev",
  "staging",
  "stage",
  "production",
  "prod",
  "test",
  "testing",
  "qa",
  "preview",
  "local",
  "ci",
  "default",
  "me",
]);

export const DEFAULT_ENVS = ["development", "production"] as const;

export const projectPath = (p: Pick<Project, "group_slug" | "slug">) => (p.group_slug ? `${p.group_slug}/${p.slug}` : p.slug);

const PROJECT_SELECT = `SELECT p.id, p.group_id, g.slug AS group_slug, p.slug, p.name, p.description, p.created_at
  FROM projects p LEFT JOIN groups g ON g.id = p.group_id`;

export interface CoreOptions {
  pbkdf2Iterations?: number;
  setupToken?: string;
}

export class Core {
  constructor(
    public db: DB,
    public keys: Keyring,
    public opts: CoreOptions = {},
  ) {}

  private seeding?: Promise<void>;

  /** Gives projects that predate default environments their development and production, once per project. */
  ready() {
    this.seeding ??= (async () => {
      const pending = await this.db.all<{ id: number }>("SELECT id FROM projects WHERE default_envs_pending = 1");
      for (const p of pending) await this.addDefaultEnvs(p.id);
    })().catch((err) => {
      this.seeding = undefined;
      throw err;
    });
    return this.seeding;
  }

  private async addDefaultEnvs(projectId: number) {
    const stmts: Stmt[] = [];
    for (const slug of DEFAULT_ENVS) {
      stmts.push(
        stmt(
          "INSERT INTO environments (project_id, slug, name, protected, wrapped_key, created_at) VALUES (?, ?, ?, 1, ?, ?) ON CONFLICT DO NOTHING",
          projectId,
          slug,
          slug.charAt(0).toUpperCase() + slug.slice(1),
          await this.keys.newWrappedKey(),
          this.now(),
        ),
      );
    }
    stmts.push(stmt("UPDATE projects SET default_envs_pending = 0 WHERE id = ?", projectId));
    await this.db.batch(stmts);
  }

  now() {
    return Date.now();
  }

  async audit(actor: Actor | null, action: string, target = "", detail = "", ip = "") {
    await this.db.run(
      "INSERT INTO audit_log (user_id, username, action, target, detail, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      actor?.user.id ?? null,
      actor?.user.username ?? "",
      action,
      target,
      detail,
      actor?.ip ?? ip,
      this.now(),
    );
  }

  // ---------- setup & auth ----------

  async needsSetup(): Promise<boolean> {
    const row = await this.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM users");
    return (row?.n ?? 0) === 0;
  }

  async setup(setupToken: string, username: string, password: string): Promise<User> {
    if (!(await this.needsSetup())) throw forbidden("setup already completed");
    if (!this.opts.setupToken) throw forbidden("setup is disabled: set ENVSLOT_SETUP_TOKEN on the server");
    if (setupToken !== this.opts.setupToken) throw forbidden("invalid setup token");
    return this.insertUser(username, password, true);
  }

  private async insertUser(username: string, password: string, isAdmin: boolean): Promise<User> {
    if (!USERNAME_RE.test(username)) throw bad("invalid username (letters, digits, . _ -)");
    if (RESERVED_USERNAMES.has(personalSlug(username))) {
      throw bad(`"${username}" is reserved for shared environments; pick another username`);
    }
    if (password.length < 10) throw bad("password must be at least 10 characters");
    if (await this.db.first("SELECT id FROM users WHERE username = ?", username)) throw new AppError(409, "username taken");
    const hash = await hashPassword(password, this.opts.pbkdf2Iterations);
    await this.db.run(
      "INSERT INTO users (username, password_hash, is_admin, created_at) VALUES (?, ?, ?, ?)",
      username,
      hash,
      isAdmin ? 1 : 0,
      this.now(),
    );
    return (await this.userByName(username))!;
  }

  private userByName(username: string) {
    return this.db.first<User>(
      "SELECT id, username, is_admin, disabled, created_at FROM users WHERE username = ?",
      username,
    );
  }

  async login(username: string, password: string, kind: "session" | "cli", name: string, ip: string) {
    const user = await this.db.first<UserWithHash>("SELECT * FROM users WHERE username = ?", username);
    const ok = user && !user.disabled && (await verifyPassword(password, user.password_hash));
    if (!ok) {
      await this.audit(null, "login.failed", username, "", ip);
      throw new AppError(401, "invalid username or password");
    }
    const token = await this.issueToken(user.id, kind, name || kind, null, null, kind === "session" ? SESSION_TTL_MS : null);
    const { password_hash: _, ...safe } = user;
    await this.audit({ user: safe, token: token.row, ip }, "login", kind, name);
    return { token: token.raw, user: safe };
  }

  private async issueToken(
    userId: number,
    kind: TokenKind,
    name: string,
    environmentId: number | null,
    roleCap: "read" | "write" | null,
    ttlMs: number | null,
    envScope: string | null = null,
  ) {
    const raw = newToken(kind === "machine" ? "esm" : "es");
    const now = this.now();
    const expires = ttlMs ? now + ttlMs : null;
    await this.db.run(
      `INSERT INTO tokens (user_id, kind, name, token_hash, environment_id, env_scope, role_cap, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      userId,
      kind,
      name.slice(0, 100),
      await hashToken(raw),
      environmentId,
      envScope,
      roleCap,
      expires,
      now,
    );
    const row = (await this.db.first<TokenRow>("SELECT * FROM tokens WHERE token_hash = ?", await hashToken(raw)))!;
    return { raw, row };
  }

  async authenticate(raw: string, ip: string): Promise<Actor | null> {
    if (!raw) return null;
    const row = await this.db.first<TokenRow & { u_username: string; u_is_admin: number; u_disabled: number; u_created_at: number }>(
      `SELECT t.*, u.username AS u_username, u.is_admin AS u_is_admin, u.disabled AS u_disabled, u.created_at AS u_created_at
       FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ?`,
      await hashToken(raw),
    );
    const now = this.now();
    if (!row || row.u_disabled || (row.expires_at && row.expires_at < now)) return null;
    if (!row.last_used_at || now - row.last_used_at > 60_000) {
      await this.db.run("UPDATE tokens SET last_used_at = ? WHERE id = ?", now, row.id);
    }
    const { u_username, u_is_admin, u_disabled, u_created_at, ...token } = row;
    return {
      user: { id: row.user_id, username: u_username, is_admin: u_is_admin, disabled: u_disabled, created_at: u_created_at },
      token,
      ip,
    };
  }

  async logout(actor: Actor) {
    await this.db.run("DELETE FROM tokens WHERE id = ?", actor.token.id);
  }

  // ---------- permission helpers ----------

  private isMachine(a: Actor) {
    return a.token.kind === "machine";
  }

  private requireHuman(a: Actor) {
    if (this.isMachine(a)) throw forbidden("machine tokens can only read or write files in their environment");
  }

  private requireBrowser(a: Actor) {
    if (a.token.kind !== "session") throw forbidden("deleting is only possible in the web UI");
  }

  private asHuman(a: Actor): Actor {
    return { ...a, token: { ...a.token, kind: "cli" } };
  }

  private tokenReaches(t: TokenRow, e: Environment) {
    if (t.environment_id !== null) return t.environment_id === e.id;
    if (t.env_scope === MY_ENV) return e.owner_id === t.user_id;
    if (t.env_scope) return e.owner_id === null && e.slug === t.env_scope;
    return false;
  }

  requireAdmin(a: Actor) {
    this.requireHuman(a);
    if (!a.user.is_admin) throw forbidden("admin only");
  }

  private async grantsOf(a: Actor) {
    if (!a.grants) {
      a.grants = await this.db.all<{ scope: Scope; scope_id: number; role: Role }>(
        "SELECT scope, scope_id, role FROM grants WHERE user_id = ?",
        a.user.id,
      );
    }
    return a.grants;
  }

  private async grantOn(a: Actor, scope: Scope, id: number | null): Promise<Role | null> {
    if (id === null) return null;
    return (await this.grantsOf(a)).find((g) => g.scope === scope && g.scope_id === id)?.role ?? null;
  }

  async roleOnGroup(a: Actor, groupId: number): Promise<Role | null> {
    if (this.isMachine(a)) return null;
    if (a.user.is_admin) return "admin";
    return this.grantOn(a, "group", groupId);
  }

  async roleOnProject(a: Actor, p: Project): Promise<Role | null> {
    if (this.isMachine(a)) return null;
    if (a.user.is_admin) return "admin";
    return maxRole(await this.grantOn(a, "group", p.group_id), await this.grantOn(a, "project", p.id));
  }

  async roleOnEnv(a: Actor, p: Project, e: Environment): Promise<Role | null> {
    if (this.isMachine(a)) {
      if (!this.tokenReaches(a.token, e)) return null;
      return minRole(await this.roleOnEnv(this.asHuman(a), p, e), a.token.role_cap);
    }
    if (a.user.is_admin) return "admin";
    const direct = await this.grantOn(a, "environment", e.id);
    if (e.owner_id !== null) {
      if (e.owner_id !== a.user.id) return direct;
      return (await this.canSeeProject(a, p)) ? "admin" : null;
    }
    const projectRole = await this.roleOnProject(a, p);
    if (e.protected) return maxRole(direct, projectRole === "admin" ? "admin" : null);
    return maxRole(direct, projectRole);
  }

  private async canSeeProject(a: Actor, p: Project): Promise<boolean> {
    if (await this.roleOnProject(a, p)) return true;
    const envIds = (await this.grantsOf(a)).filter((g) => g.scope === "environment").map((g) => g.scope_id);
    if (!envIds.length) return false;
    const row = await this.db.first(
      `SELECT 1 FROM environments WHERE project_id = ? AND id IN (${envIds.map(() => "?").join(",")})`,
      p.id,
      ...envIds,
    );
    return !!row;
  }

  // ---------- device login (CLI via browser) ----------

  async startDeviceLogin(clientName: string, ip: string) {
    const now = this.now();
    await this.db.run("DELETE FROM device_codes WHERE expires_at < ?", now);
    const deviceCode = newToken("esd");
    const bytes = randomBytes(8);
    const userCode = normalizeUserCode([...bytes].map((b) => USER_CODE_ALPHABET[b % USER_CODE_ALPHABET.length]).join(""));
    await this.db.run(
      `INSERT INTO device_codes (device_code_hash, user_code, client_name, client_ip, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      await hashToken(deviceCode),
      userCode,
      (clientName || "cli").slice(0, 100),
      ip,
      now + DEVICE_TTL_MS,
      now,
    );
    return { deviceCode, userCode, expiresIn: DEVICE_TTL_MS / 1000, interval: DEVICE_POLL_SECONDS };
  }

  async pollDeviceLogin(deviceCode: string, ip: string): Promise<{ status: "pending" } | { status: "approved"; token: string; user: User }> {
    const req = await this.db.first<DeviceRequest>("SELECT * FROM device_codes WHERE device_code_hash = ?", await hashToken(deviceCode));
    if (!req || req.expires_at < this.now()) throw new AppError(410, "login request expired; run `envslot login` again");
    if (req.status === "denied") {
      await this.db.run("DELETE FROM device_codes WHERE id = ?", req.id);
      throw new AppError(403, "login request was denied in the browser");
    }
    if (req.status === "pending") return { status: "pending" };
    const claimed = await this.db.run("DELETE FROM device_codes WHERE id = ? AND status = 'approved'", req.id);
    if (!claimed.changes) throw new AppError(410, "login request already used; run `envslot login` again");
    const user = await this.db.first<User>("SELECT id, username, is_admin, disabled, created_at FROM users WHERE id = ?", req.user_id);
    if (!user || user.disabled) throw new AppError(403, "this account is disabled");
    const token = await this.issueToken(user.id, "cli", req.client_name, null, null, null);
    await this.audit({ user, token: token.row, ip }, "login", "cli (browser)", req.client_name);
    return { status: "approved", token: token.raw, user };
  }

  async deviceRequest(a: Actor, rawCode: string): Promise<DeviceRequest> {
    this.requireHuman(a);
    const code = normalizeUserCode(rawCode);
    const req = code ? await this.db.first<DeviceRequest>("SELECT * FROM device_codes WHERE user_code = ?", code) : null;
    if (!req || req.expires_at < this.now() || req.status !== "pending") throw new AppError(404, "that code is invalid or has expired");
    return req;
  }

  async answerDeviceRequest(a: Actor, rawCode: string, approve: boolean) {
    const req = await this.deviceRequest(a, rawCode);
    const res = await this.db.run(
      "UPDATE device_codes SET status = ?, user_id = ? WHERE id = ? AND status = 'pending'",
      approve ? "approved" : "denied",
      a.user.id,
      req.id,
    );
    if (!res.changes) throw new AppError(404, "that code is invalid or has expired");
    await this.audit(a, approve ? "device.approve" : "device.deny", req.client_name, `from ${req.client_ip}`);
    return req;
  }

  // ---------- users ----------

  async listUsers(a: Actor) {
    this.requireAdmin(a);
    return this.db.all<User>("SELECT id, username, is_admin, disabled, created_at FROM users ORDER BY username");
  }

  async createUser(a: Actor, username: string, password: string, isAdmin: boolean) {
    this.requireAdmin(a);
    const u = await this.insertUser(username, password, isAdmin);
    await this.audit(a, "user.create", username, isAdmin ? "admin" : "");
    return u;
  }

  async updateUser(a: Actor, username: string, changes: { isAdmin?: boolean; disabled?: boolean }) {
    this.requireAdmin(a);
    const u = await this.userByName(username);
    if (!u) throw notFound("user");
    if (u.id === a.user.id && (changes.isAdmin === false || changes.disabled === true)) {
      throw bad("you cannot remove your own admin rights or disable yourself");
    }
    if (changes.isAdmin !== undefined) await this.db.run("UPDATE users SET is_admin = ? WHERE id = ?", changes.isAdmin ? 1 : 0, u.id);
    if (changes.disabled !== undefined) {
      await this.db.run("UPDATE users SET disabled = ? WHERE id = ?", changes.disabled ? 1 : 0, u.id);
      if (changes.disabled) await this.db.run("DELETE FROM tokens WHERE user_id = ?", u.id);
    }
    await this.audit(a, "user.update", username, JSON.stringify(changes));
  }

  async setPassword(a: Actor, username: string, password: string, currentPassword?: string) {
    this.requireHuman(a);
    const self = username === a.user.username;
    if (!self) this.requireAdmin(a);
    const u = await this.db.first<UserWithHash>("SELECT * FROM users WHERE username = ?", username);
    if (!u) throw notFound("user");
    if (self && !(await verifyPassword(currentPassword ?? "", u.password_hash))) throw bad("current password is wrong");
    if (password.length < 10) throw bad("password must be at least 10 characters");
    await this.db.batch([
      stmt("UPDATE users SET password_hash = ? WHERE id = ?", await hashPassword(password, this.opts.pbkdf2Iterations), u.id),
      stmt("DELETE FROM tokens WHERE user_id = ? AND id != ?", u.id, self ? a.token.id : -1),
    ]);
    await this.audit(a, "user.password", username);
  }

  // ---------- groups ----------

  async listGroups(a: Actor): Promise<Group[]> {
    this.requireHuman(a);
    const groups = await this.db.all<Group>("SELECT * FROM groups ORDER BY slug");
    if (a.user.is_admin) return groups;
    const visibleProjects = await this.listProjects(a);
    const ids = new Set(visibleProjects.map((p) => p.group_id));
    const out: Group[] = [];
    for (const g of groups) if (ids.has(g.id) || (await this.roleOnGroup(a, g.id))) out.push(g);
    return out;
  }

  async groupBySlug(slug: string) {
    return this.db.first<Group>("SELECT * FROM groups WHERE slug = ?", slug);
  }

  async getGroup(a: Actor, slug: string): Promise<Group> {
    const g = await this.groupBySlug(slug);
    if (!g || !(await this.listGroups(a)).some((x) => x.id === g.id)) throw notFound("group");
    return g;
  }

  async createGroup(a: Actor, slug: string, name: string, description = "") {
    this.requireAdmin(a);
    if (!SLUG_RE.test(slug)) throw bad("invalid group slug (lowercase letters, digits, -)");
    if (await this.groupBySlug(slug)) throw new AppError(409, "group already exists");
    await this.db.run(
      "INSERT INTO groups (slug, name, description, created_at) VALUES (?, ?, ?, ?)",
      slug,
      name || slug,
      description,
      this.now(),
    );
    await this.audit(a, "group.create", slug);
    return (await this.groupBySlug(slug))!;
  }

  async updateGroup(a: Actor, slug: string, changes: { name?: string; description?: string }) {
    this.requireAdmin(a);
    const g = await this.groupBySlug(slug);
    if (!g) throw notFound("group");
    await this.db.run(
      "UPDATE groups SET name = ?, description = ? WHERE id = ?",
      changes.name || g.name,
      changes.description ?? g.description,
      g.id,
    );
    await this.audit(a, "group.update", slug);
  }

  async deleteGroup(a: Actor, slug: string) {
    this.requireAdmin(a);
    this.requireBrowser(a);
    const g = await this.groupBySlug(slug);
    if (!g) throw notFound("group");
    if (await this.db.first("SELECT 1 FROM projects WHERE group_id = ?", g.id)) {
      throw new AppError(409, "group still has projects; move or delete them first");
    }
    await this.db.batch([
      stmt("DELETE FROM grants WHERE scope = 'group' AND scope_id = ?", g.id),
      stmt("DELETE FROM groups WHERE id = ?", g.id),
    ]);
    await this.audit(a, "group.delete", slug);
  }

  // ---------- projects ----------

  async listProjects(a: Actor, groupId?: number): Promise<(Project & { path: string })[]> {
    this.requireHuman(a);
    const rows =
      groupId === undefined
        ? await this.db.all<Project>(`${PROJECT_SELECT} ORDER BY g.slug IS NOT NULL, g.slug, p.slug`)
        : await this.db.all<Project>(`${PROJECT_SELECT} WHERE p.group_id = ? ORDER BY p.slug`, groupId);
    const out: (Project & { path: string })[] = [];
    for (const p of rows) if (await this.canSeeProject(a, p)) out.push({ ...p, path: projectPath(p) });
    return out;
  }

  async projectByRef(ref: string): Promise<Project | null> {
    const parts = ref.split("/");
    if (parts.length === 1) return this.db.first<Project>(`${PROJECT_SELECT} WHERE p.group_id IS NULL AND p.slug = ?`, parts[0]!);
    if (parts.length === 2) return this.db.first<Project>(`${PROJECT_SELECT} WHERE g.slug = ? AND p.slug = ?`, parts[0]!, parts[1]!);
    return null;
  }

  async projectById(id: number) {
    return this.db.first<Project>(`${PROJECT_SELECT} WHERE p.id = ?`, id);
  }

  async getProject(a: Actor, ref: string): Promise<Project> {
    const p = await this.projectByRef(ref);
    if (!p) throw notFound(`project "${ref}"`);
    if (this.isMachine(a)) {
      if (a.token.env_scope) {
        if (await this.canSeeProject(this.asHuman(a), p)) return p;
        throw notFound(`project "${ref}"`);
      }
      const e = await this.db.first<{ project_id: number }>("SELECT project_id FROM environments WHERE id = ?", a.token.environment_id);
      if (e?.project_id === p.id) return p;
      throw notFound(`project "${ref}"`);
    }
    if (!(await this.canSeeProject(a, p))) throw notFound(`project "${ref}"`);
    return p;
  }

  async createProject(a: Actor, slug: string, name: string, groupSlug: string | null, description = "") {
    this.requireHuman(a);
    if (!SLUG_RE.test(slug)) throw bad("invalid project slug (lowercase letters, digits, -)");
    let groupId: number | null = null;
    if (groupSlug) {
      const g = await this.groupBySlug(groupSlug);
      if (!g) throw notFound(`group "${groupSlug}"`);
      if (!atLeast(await this.roleOnGroup(a, g.id), "admin")) throw forbidden("only admins can create projects in this group");
      groupId = g.id;
    } else {
      this.requireAdmin(a);
    }
    const path = groupSlug ? `${groupSlug}/${slug}` : slug;
    if (await this.projectByRef(path)) throw new AppError(409, `project "${path}" already exists`);
    await this.db.run(
      "INSERT INTO projects (group_id, slug, name, description, default_envs_pending, created_at) VALUES (?, ?, ?, ?, 1, ?)",
      groupId,
      slug,
      name || slug,
      description,
      this.now(),
    );
    const p = (await this.projectByRef(path))!;
    await this.addDefaultEnvs(p.id);
    await this.audit(a, "project.create", path, `with ${DEFAULT_ENVS.join(", ")}`);
    return p;
  }

  async updateProject(a: Actor, ref: string, changes: { name?: string; description?: string; group?: string | null }) {
    this.requireAdmin(a);
    const p = await this.projectByRef(ref);
    if (!p) throw notFound("project");
    let groupId = p.group_id;
    if (changes.group !== undefined) {
      if (changes.group) {
        const g = await this.groupBySlug(changes.group);
        if (!g) throw notFound(`group "${changes.group}"`);
        groupId = g.id;
      } else groupId = null;
      const newPath = changes.group ? `${changes.group}/${p.slug}` : p.slug;
      if (groupId !== p.group_id && (await this.projectByRef(newPath))) throw new AppError(409, `project "${newPath}" already exists`);
    }
    await this.db.run(
      "UPDATE projects SET name = ?, description = ?, group_id = ? WHERE id = ?",
      changes.name || p.name,
      changes.description ?? p.description,
      groupId,
      p.id,
    );
    await this.audit(a, "project.update", ref, JSON.stringify(changes));
    return (await this.projectById(p.id))!;
  }

  async deleteProject(a: Actor, ref: string) {
    this.requireAdmin(a);
    this.requireBrowser(a);
    const p = await this.projectByRef(ref);
    if (!p) throw notFound("project");
    const envs = await this.db.all<{ id: number }>("SELECT id FROM environments WHERE project_id = ?", p.id);
    await this.db.batch([...envs.flatMap((e) => this.envDeleteStmts(e.id)), stmt("DELETE FROM grants WHERE scope = 'project' AND scope_id = ?", p.id), stmt("DELETE FROM projects WHERE id = ?", p.id)]);
    await this.audit(a, "project.delete", ref);
  }

  // ---------- environments ----------

  async listEnvs(a: Actor, p: Project) {
    const envs = await this.db.all<Environment & { owner: string | null }>(
      `SELECT e.*, u.username AS owner FROM environments e LEFT JOIN users u ON u.id = e.owner_id
       WHERE e.project_id = ? ORDER BY e.owner_id IS NOT NULL, e.protected, e.slug`,
      p.id,
    );
    const out: (Omit<Environment, "wrapped_key"> & { owner: string | null; mine: boolean; role: Role })[] = [];
    for (const { wrapped_key: _, ...e } of envs) {
      const role = await this.roleOnEnv(a, p, { ...e, wrapped_key: "" });
      if (role) out.push({ ...e, mine: e.owner_id !== null && e.owner_id === a.user.id, role });
    }
    return out;
  }

  /** Returns the user's personal environment in a project, creating it (optionally as a copy of another environment) if needed. */
  async personalEnv(a: Actor, projectRef: string, opts: { user?: string; copyFrom?: string } = {}) {
    if (this.isMachine(a) && (a.token.env_scope !== MY_ENV || opts.user || opts.copyFrom)) this.requireHuman(a);
    const p = await this.getProject(a, projectRef);
    let owner = a.user;
    if (opts.user && opts.user !== a.user.username) {
      if (!atLeast(await this.roleOnProject(a, p), "admin")) throw forbidden("project admin required to set up someone else's environment");
      const u = await this.userByName(opts.user);
      if (!u) throw notFound(`user "${opts.user}"`);
      const asOwner: Actor = { user: u, ip: a.ip, token: { ...a.token, kind: "cli", user_id: u.id, environment_id: null, role_cap: null } };
      if (!u.is_admin && !(await this.canSeeProject(asOwner, p))) {
        throw bad(`${u.username} has no access to ${projectPath(p)} yet; grant it first: envslot grant ${u.username} project ${projectPath(p)} read`);
      }
      owner = u;
    }
    const existing = await this.db.first<Environment>("SELECT * FROM environments WHERE project_id = ? AND owner_id = ?", p.id, owner.id);
    if (existing) {
      if (opts.copyFrom) throw new AppError(409, `${owner.username} already has an environment in ${projectPath(p)} (${existing.slug})`);
      return { slug: existing.slug, owner: owner.username, created: false, copied: 0 };
    }
    const slug = personalSlug(owner.username);
    if (await this.db.first("SELECT 1 FROM environments WHERE project_id = ? AND slug = ?", p.id, slug)) {
      throw new AppError(409, `${projectPath(p)} already has a shared environment named "${slug}"; rename it to give ${owner.username} a personal one`);
    }
    const source = opts.copyFrom ? await this.getEnv(a, projectRef, opts.copyFrom, "read") : null;
    await this.db.run(
      "INSERT INTO environments (project_id, slug, name, protected, owner_id, wrapped_key, created_at) VALUES (?, ?, ?, 1, ?, ?, ?) ON CONFLICT DO NOTHING",
      p.id,
      slug,
      owner.username,
      owner.id,
      await this.keys.newWrappedKey(),
      this.now(),
    );
    const env = await this.db.first<Environment>("SELECT * FROM environments WHERE project_id = ? AND owner_id = ?", p.id, owner.id);
    if (!env) throw new AppError(409, "environment already exists");
    await this.audit(a, "env.create", `${projectPath(p)}:${slug}`, `personal for ${owner.username}`);
    let copied = 0;
    if (source) {
      for (const f of await this.listFiles(source.env)) {
        const content = await this.decryptVersion(source.env, f, f.current_version);
        await this.putFile(a, projectRef, slug, f.name, content, 0, `copied from ${source.env.slug}`, f.kind);
        copied++;
      }
    }
    return { slug, owner: owner.username, created: true, copied };
  }

  async getEnv(a: Actor, projectRef: string, envSlug: string, min: Role = "read") {
    const p = await this.getProject(a, projectRef);
    const e = await this.db.first<Environment>("SELECT * FROM environments WHERE project_id = ? AND slug = ?", p.id, envSlug);
    if (!e) throw notFound(`environment "${envSlug}"`);
    const role = await this.roleOnEnv(a, p, e);
    if (!role) throw notFound(`environment "${envSlug}"`);
    if (!atLeast(role, min)) throw forbidden(`you need ${min} access to ${projectPath(p)}:${e.slug}`);
    return { project: p, env: e, role };
  }

  async createEnv(a: Actor, projectRef: string, slug: string, name: string, isProtected: boolean) {
    const p = await this.getProject(a, projectRef);
    if (!atLeast(await this.roleOnProject(a, p), "admin")) throw forbidden("project admin required");
    if (!SLUG_RE.test(slug)) throw bad("invalid environment slug (lowercase letters, digits, -)");
    if (await this.db.first("SELECT 1 FROM environments WHERE project_id = ? AND slug = ?", p.id, slug)) {
      throw new AppError(409, "environment already exists");
    }
    await this.db.run(
      "INSERT INTO environments (project_id, slug, name, protected, wrapped_key, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      p.id,
      slug,
      name || slug,
      isProtected ? 1 : 0,
      await this.keys.newWrappedKey(),
      this.now(),
    );
    await this.audit(a, "env.create", `${projectPath(p)}:${slug}`, isProtected ? "protected" : "");
  }

  async updateEnv(a: Actor, projectRef: string, slug: string, changes: { name?: string; protected?: boolean }) {
    this.requireHuman(a);
    const { env, project } = await this.getEnv(a, projectRef, slug, "admin");
    if (!atLeast(await this.roleOnProject(a, project), "admin")) throw forbidden("project admin required");
    await this.db.run(
      "UPDATE environments SET name = ?, protected = ? WHERE id = ?",
      changes.name || env.name,
      changes.protected === undefined ? env.protected : changes.protected ? 1 : 0,
      env.id,
    );
    await this.audit(a, "env.update", `${projectRef}:${slug}`, JSON.stringify(changes));
  }

  private envDeleteStmts(envId: number): Stmt[] {
    return [
      stmt("DELETE FROM file_versions WHERE file_id IN (SELECT id FROM files WHERE environment_id = ?)", envId),
      stmt("DELETE FROM files WHERE environment_id = ?", envId),
      stmt("DELETE FROM grants WHERE scope = 'environment' AND scope_id = ?", envId),
      stmt("DELETE FROM tokens WHERE environment_id = ?", envId),
      stmt("DELETE FROM environments WHERE id = ?", envId),
    ];
  }

  async deleteEnv(a: Actor, projectRef: string, slug: string) {
    this.requireAdmin(a);
    this.requireBrowser(a);
    const { env } = await this.getEnv(a, projectRef, slug, "admin");
    await this.db.batch(this.envDeleteStmts(env.id));
    await this.audit(a, "env.delete", `${projectRef}:${slug}`);
  }

  // ---------- files ----------

  async listFiles(env: Environment) {
    return this.db.all<FileRow>(
      `SELECT f.*, u.username AS updated_by, v.size AS size FROM files f
       LEFT JOIN file_versions v ON v.file_id = f.id AND v.version = f.current_version
       LEFT JOIN users u ON u.id = v.created_by
       WHERE f.environment_id = ? AND f.current_version > 0 ORDER BY f.name`,
      env.id,
    );
  }

  private fileByName(env: Environment, name: string) {
    return this.db.first<FileRow>("SELECT * FROM files WHERE environment_id = ? AND name = ?", env.id, name);
  }

  private async decryptVersion(env: Environment, file: { id: number }, version: number) {
    const v = await this.db.first<{ ciphertext: string }>(
      "SELECT ciphertext FROM file_versions WHERE file_id = ? AND version = ?",
      file.id,
      version,
    );
    if (!v) throw notFound(`version ${version}`);
    return this.keys.decryptFile(env.wrapped_key, file.id, version, v.ciphertext);
  }

  async readFile(a: Actor, projectRef: string, envSlug: string, name: string, version?: number) {
    const { env, project } = await this.getEnv(a, projectRef, envSlug, "read");
    const f = await this.fileByName(env, name);
    if (!f || f.current_version === 0) throw notFound(`file "${name}"`);
    const v = version ?? f.current_version;
    const content = await this.decryptVersion(env, f, v);
    await this.audit(a, "file.read", `${projectPath(project)}:${env.slug}/${name}`, `v${v}`);
    return { name, kind: f.kind, version: v, current_version: f.current_version, content };
  }

  async pull(a: Actor, projectRef: string, envSlug: string) {
    const { env, project, role } = await this.getEnv(a, projectRef, envSlug, "read");
    const files = await this.listFiles(env);
    const out = [];
    for (const f of files) {
      out.push({ name: f.name, kind: f.kind, version: f.current_version, content: await this.decryptVersion(env, f, f.current_version) });
    }
    await this.audit(a, "env.pull", `${projectPath(project)}:${env.slug}`, `${out.length} files`);
    return { role, files: out };
  }

  async putFile(
    a: Actor,
    projectRef: string,
    envSlug: string,
    name: string,
    content: Uint8Array<ArrayBuffer>,
    baseVersion: number | null,
    message = "",
    kind?: FileKind,
  ): Promise<{ version: number; unchanged: boolean }> {
    const { env, project } = await this.getEnv(a, projectRef, envSlug, "write");
    if (!FILE_NAME_RE.test(name)) throw bad("invalid file name (letters, digits, . _ - /, no '..')");
    if (content.length > MAX_FILE_BYTES) throw new AppError(413, `file too large (max ${MAX_FILE_BYTES} bytes)`);
    if (kind !== undefined && !FILE_KINDS.includes(kind)) throw bad(`kind must be one of ${FILE_KINDS.join(", ")}`);

    let f = await this.fileByName(env, name);
    if (f && kind && f.kind !== kind) throw bad(`"${name}" is a ${f.kind === "mcp" ? "MCP servers" : "plain"} file; its type can't be changed`);
    const effective = f?.kind ?? kind ?? "file";
    if (effective === "mcp") {
      const err = validateMcp(content);
      if (err) throw bad(err);
    }
    const conflict = (current: number) =>
      new AppError(409, `"${name}" changed on the server (now v${current}, you based your change on v${baseVersion})`, {
        current_version: current,
      });

    if (!f) {
      if (baseVersion !== null && baseVersion !== 0) throw conflict(0);
      const now = this.now();
      await this.db.run(
        "INSERT INTO files (environment_id, name, kind, current_version, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?) ON CONFLICT DO NOTHING",
        env.id,
        name,
        effective,
        now,
        now,
      );
      f = (await this.fileByName(env, name))!;
    }
    const cur = f.current_version;
    if (baseVersion !== null && baseVersion !== cur) throw conflict(cur);
    if (cur > 0) {
      const existing = await this.decryptVersion(env, f, cur);
      if (existing.length === content.length && existing.every((b, i) => b === content[i])) return { version: cur, unchanged: true };
    }

    const next = cur + 1;
    const ct = await this.keys.encryptFile(env.wrapped_key, f.id, next, content);
    const now = this.now();
    const [ins] = await this.db.batch([
      stmt(
        `INSERT INTO file_versions (file_id, version, ciphertext, size, message, created_by, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT current_version FROM files WHERE id = ?) = ?`,
        f.id,
        next,
        ct,
        content.length,
        message.slice(0, 500),
        a.user.id,
        now,
        f.id,
        cur,
      ),
      stmt("UPDATE files SET current_version = ?, updated_at = ? WHERE id = ? AND current_version = ?", next, now, f.id, cur),
    ]);
    if (!ins || ins.changes === 0) {
      const latest = await this.fileByName(env, name);
      throw conflict(latest?.current_version ?? 0);
    }
    await this.audit(a, "file.write", `${projectPath(project)}:${env.slug}/${name}`, `v${next}`);
    return { version: next, unchanged: false };
  }

  async restoreVersion(a: Actor, projectRef: string, envSlug: string, name: string, version: number) {
    const { env } = await this.getEnv(a, projectRef, envSlug, "write");
    const f = await this.fileByName(env, name);
    if (!f) throw notFound(`file "${name}"`);
    const content = await this.decryptVersion(env, f, version);
    return this.putFile(a, projectRef, envSlug, name, content, f.current_version, `restore v${version}`);
  }

  async deleteFile(a: Actor, projectRef: string, envSlug: string, name: string) {
    this.requireBrowser(a);
    const { env, project } = await this.getEnv(a, projectRef, envSlug, "write");
    const f = await this.fileByName(env, name);
    if (!f) throw notFound(`file "${name}"`);
    await this.db.batch([stmt("DELETE FROM file_versions WHERE file_id = ?", f.id), stmt("DELETE FROM files WHERE id = ?", f.id)]);
    await this.audit(a, "file.delete", `${projectPath(project)}:${env.slug}/${name}`);
  }

  async history(a: Actor, projectRef: string, envSlug: string, name: string) {
    const { env } = await this.getEnv(a, projectRef, envSlug, "read");
    const f = await this.fileByName(env, name);
    if (!f) throw notFound(`file "${name}"`);
    return this.db.all<FileVersion>(
      `SELECT v.version, v.size, v.message, u.username AS created_by, v.created_at FROM file_versions v
       LEFT JOIN users u ON u.id = v.created_by WHERE v.file_id = ? ORDER BY v.version DESC`,
      f.id,
    );
  }

  // ---------- grants ----------

  private async resolveScope(scope: Scope, target: string): Promise<number> {
    if (scope === "group") {
      const g = await this.groupBySlug(target);
      if (!g) throw notFound(`group "${target}"`);
      return g.id;
    }
    if (scope === "project") {
      const p = await this.projectByRef(target);
      if (!p) throw notFound(`project "${target}"`);
      return p.id;
    }
    const [ref, slug] = target.split(":");
    const p = ref ? await this.projectByRef(ref) : null;
    const e = p && slug ? await this.db.first<{ id: number }>("SELECT id FROM environments WHERE project_id = ? AND slug = ?", p.id, slug) : null;
    if (!e) throw notFound(`environment "${target}" (use project:env)`);
    return e.id;
  }

  async listGrants(a: Actor, username?: string): Promise<GrantRow[]> {
    this.requireAdmin(a);
    const rows = await this.db.all<GrantRow>(
      `SELECT gr.*, u.username,
         CASE gr.scope
           WHEN 'group' THEN (SELECT slug FROM groups WHERE id = gr.scope_id)
           WHEN 'project' THEN (SELECT COALESCE(g.slug || '/', '') || p.slug FROM projects p LEFT JOIN groups g ON g.id = p.group_id WHERE p.id = gr.scope_id)
           ELSE (SELECT COALESCE(g.slug || '/', '') || p.slug || ':' || e.slug FROM environments e JOIN projects p ON p.id = e.project_id LEFT JOIN groups g ON g.id = p.group_id WHERE e.id = gr.scope_id)
         END AS target
       FROM grants gr JOIN users u ON u.id = gr.user_id
       ${username ? "WHERE u.username = ?" : ""} ORDER BY u.username, gr.scope, target`,
      ...(username ? [username] : []),
    );
    return rows;
  }

  async grant(a: Actor, username: string, scope: Scope, target: string, role: Role) {
    this.requireAdmin(a);
    if (!["group", "project", "environment"].includes(scope)) throw bad("scope must be group, project or environment");
    if (!["read", "write", "admin"].includes(role)) throw bad("role must be read, write or admin");
    const u = await this.userByName(username);
    if (!u) throw notFound(`user "${username}"`);
    const id = await this.resolveScope(scope, target);
    await this.db.run(
      `INSERT INTO grants (user_id, scope, scope_id, role, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (user_id, scope, scope_id) DO UPDATE SET role = excluded.role`,
      u.id,
      scope,
      id,
      role,
      this.now(),
    );
    await this.audit(a, "grant.add", `${scope}:${target}`, `${username}=${role}`);
  }

  async revoke(a: Actor, username: string, scope: Scope, target: string) {
    this.requireAdmin(a);
    const u = await this.userByName(username);
    if (!u) throw notFound(`user "${username}"`);
    const id = await this.resolveScope(scope, target);
    const res = await this.db.run("DELETE FROM grants WHERE user_id = ? AND scope = ? AND scope_id = ?", u.id, scope, id);
    if (!res.changes) throw notFound("grant");
    await this.audit(a, "grant.remove", `${scope}:${target}`, username);
  }

  async revokeById(a: Actor, id: number) {
    this.requireAdmin(a);
    const g = (await this.listGrants(a)).find((x) => x.id === id);
    if (!g) throw notFound("grant");
    await this.db.run("DELETE FROM grants WHERE id = ?", id);
    await this.audit(a, "grant.remove", `${g.scope}:${g.target}`, g.username);
  }

  // ---------- tokens ----------

  async listTokens(a: Actor) {
    this.requireHuman(a);
    return this.db.all<TokenRow & { target: string | null; current: number }>(
      `SELECT t.id, t.user_id, t.kind, t.name, t.environment_id, t.env_scope, t.role_cap, t.expires_at, t.last_used_at, t.created_at,
         CASE WHEN t.env_scope IS NOT NULL THEN '${ALL_PROJECTS}:' || t.env_scope ELSE
         (SELECT COALESCE(g.slug || '/', '') || p.slug || ':' || e.slug FROM environments e JOIN projects p ON p.id = e.project_id
            LEFT JOIN groups g ON g.id = p.group_id WHERE e.id = t.environment_id) END AS target,
         t.id = ? AS current
       FROM tokens t WHERE t.user_id = ? AND (t.expires_at IS NULL OR t.expires_at > ?) ORDER BY t.created_at DESC`,
      a.token.id,
      a.user.id,
      this.now(),
    );
  }

  async createMachineToken(a: Actor, name: string, projectRef: string, envSlug: string, role: "read" | "write", ttlDays?: number) {
    this.requireHuman(a);
    if (!name.trim()) throw bad("token name required");
    if (role !== "read" && role !== "write") throw bad("role must be read or write");
    const ttl = ttlDays ? ttlDays * 86400_000 : null;
    if (projectRef === ALL_PROJECTS) {
      if (envSlug !== MY_ENV && !SLUG_RE.test(envSlug)) throw bad(`environment must be ${MY_ENV} or an environment slug`);
      const t = await this.issueToken(a.user.id, "machine", name.trim(), null, role, ttl, envSlug);
      await this.audit(a, "token.create", `${ALL_PROJECTS}:${envSlug}`, `${name} (${role})`);
      return { token: t.raw, id: t.row.id, project: ALL_PROJECTS, env: envSlug };
    }
    if (envSlug === MY_ENV) envSlug = (await this.personalEnv(a, projectRef)).slug;
    const { env, project } = await this.getEnv(a, projectRef, envSlug, role);
    const t = await this.issueToken(a.user.id, "machine", name.trim(), env.id, role, ttl);
    await this.audit(a, "token.create", `${projectPath(project)}:${env.slug}`, `${name} (${role})`);
    return { token: t.raw, id: t.row.id, project: projectPath(project), env: env.slug };
  }

  async revokeToken(a: Actor, id: number) {
    this.requireHuman(a);
    const res = await this.db.run("DELETE FROM tokens WHERE id = ? AND user_id = ?", id, a.user.id);
    if (!res.changes) throw notFound("token");
    await this.audit(a, "token.revoke", String(id));
  }

  // ---------- audit ----------

  async listAudit(a: Actor, limit = 200) {
    this.requireAdmin(a);
    return this.db.all<AuditRow>("SELECT * FROM audit_log ORDER BY id DESC LIMIT ?", Math.min(limit, 1000));
  }
}
