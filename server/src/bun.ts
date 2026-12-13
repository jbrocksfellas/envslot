import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, resolve, sep } from "node:path";
import type { Server } from "bun";
import { createApp } from "./app";
import { Core } from "./core";
import { Keyring, generateMasterKey, isValidMasterKey } from "./crypto";
import { bunDB, migrate, openSqlite } from "./db-bun";

const root = resolve(import.meta.dir, "..");
const dataDir = resolve(process.env.ENVSLOT_DATA_DIR ?? join(root, "data"));
const dbPath = process.env.ENVSLOT_DB ?? join(dataDir, "envslot.db");
const port = Number(process.env.PORT ?? process.env.ENVSLOT_PORT ?? 8080);
const trustProxy = ["1", "true", "yes"].includes((process.env.ENVSLOT_TRUST_PROXY ?? "").toLowerCase());

function loadMasterKey(): string {
  const fromEnv = process.env.ENVSLOT_MASTER_KEY;
  if (fromEnv) {
    if (!isValidMasterKey(fromEnv)) throw new Error("ENVSLOT_MASTER_KEY must be 32 bytes, base64 encoded (openssl rand -base64 32)");
    return fromEnv.trim();
  }
  const keyFile = process.env.ENVSLOT_MASTER_KEY_FILE ?? join(dataDir, "master.key");
  if (existsSync(keyFile)) {
    const k = readFileSync(keyFile, "utf8").trim();
    if (!isValidMasterKey(k)) throw new Error(`${keyFile} does not contain a valid master key`);
    return k;
  }
  const k = generateMasterKey();
  mkdirSync(dirname(keyFile), { recursive: true });
  writeFileSync(keyFile, k + "\n", { mode: 0o600 });
  console.warn(`[envslot] generated a new master key at ${keyFile}. Back it up: without it, stored files cannot be decrypted.`);
  console.warn("[envslot] for better security, move it out of the data volume and pass it as ENVSLOT_MASTER_KEY instead.");
  return k;
}

mkdirSync(dirname(dbPath), { recursive: true });
const sqlite = openSqlite(dbPath);
const applied = migrate(sqlite, join(root, "migrations"));
if (applied.length) console.log(`[envslot] applied migrations: ${applied.join(", ")}`);

const core = new Core(bunDB(sqlite), new Keyring(loadMasterKey()), {
  setupToken: process.env.ENVSLOT_SETUP_TOKEN,
  pbkdf2Iterations: process.env.ENVSLOT_PBKDF2_ITERATIONS ? Number(process.env.ENVSLOT_PBKDF2_ITERATIONS) : undefined,
});

if (await core.needsSetup()) {
  if (process.env.ENVSLOT_SETUP_TOKEN) console.log(`[envslot] no users yet: open http://localhost:${port}/setup and enter ENVSLOT_SETUP_TOKEN`);
  else console.warn("[envslot] no users yet and ENVSLOT_SETUP_TOKEN is not set: set it and restart to create the first admin");
}

const app = createApp({
  core: () => core,
  clientIp: (req, env) => {
    if (trustProxy) {
      const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
      if (fwd) return fwd;
    }
    return (env as { ip?: string })?.ip ?? "";
  },
});

const publicDir = resolve(process.env.ENVSLOT_PUBLIC_DIR ?? join(root, "public"));
const indexHtml = join(publicDir, "index.html");

function pageHeaders(): Record<string, string> {
  const file = join(publicDir, "_headers");
  if (!existsSync(file)) return {};
  const headers: Record<string, string> = {};
  let inAll = false;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!/^\s/.test(line)) inAll = line.trim() === "/*";
    else if (inAll && line.includes(":")) {
      const i = line.indexOf(":");
      headers[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
  }
  return headers;
}
let cachedHeaders: Record<string, string> | null = null;
function securityHeaders() {
  if (cachedHeaders) return cachedHeaders;
  const h = pageHeaders();
  if (Object.keys(h).length) cachedHeaders = h;
  return h;
}

function isFile(path: string) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function serveWeb(url: URL): Response {
  let path = "";
  try {
    path = normalize(join(publicDir, decodeURIComponent(url.pathname)));
  } catch {}
  if (path.startsWith(publicDir + sep) && !path.endsWith(`${sep}_headers`) && isFile(path)) {
    const cache = url.pathname.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "public, max-age=3600";
    return new Response(Bun.file(path), { headers: { ...securityHeaders(), "cache-control": cache } });
  }
  if (!isFile(indexHtml)) return new Response("The web UI is not built. Run `make web`.\n", { status: 503 });
  return new Response(Bun.file(indexHtml), { headers: { ...securityHeaders(), "cache-control": "no-cache" } });
}

const server = Bun.serve({
  port,
  hostname: process.env.ENVSLOT_HOST ?? "0.0.0.0",
  maxRequestBodySize: 4 * 1024 * 1024,
  async fetch(req: Request, srv: Server<undefined>) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/") && (req.method === "GET" || req.method === "HEAD")) return serveWeb(url);
    return app.fetch(req, { ip: srv.requestIP(req)?.address ?? "" });
  },
});

console.log(`[envslot] listening on http://${server.hostname}:${server.port} (db: ${dbPath})`);

const shutdown = () => {
  server.stop();
  sqlite.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
