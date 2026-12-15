# envslot

Self-hosted secrets and config-file sync for developers. Store `.env`, `.mcp.json`, and any other config file per project and environment, then put them in the right places in a repo with one command:

```sh
envslot pull          # writes .env, apps/api/.env, .mcp.json … where envslot.toml says
envslot push          # uploads your local changes as new versions
```

- **Groups → Projects → Environments → Files.** Example: `acme/web:production/root.env`.
- **Simple permissions.** Grant read, write or admin on a group, project or environment. **Protected** environments (e.g. production) ignore inherited grants, so collaborators can't see them unless you grant that environment directly.
- **Encrypted at rest.** Each environment has its own AES-256-GCM key, wrapped by a master key.
- **Versioned.** Every push creates a version, with history, diffs, restore, and conflict detection when two people edit the same file.
- **Runs anywhere.** One codebase runs on **Cloudflare Workers + D1** (free tier) or in a **Docker container** with SQLite (any VM or home server).
- **MCP servers once, every agent.** Keep a project's MCP servers as one list and `envslot pull` writes them for Claude Code (`.mcp.json`), Codex (`.codex/config.toml`), Antigravity (`.agents/mcp_config.json`) and OpenCode (`opencode.json`), leaving the rest of each file alone.
- **One CLI binary** for Linux, macOS and Windows. **Web UI** for browsing, editing and managing access.

```
server/   TypeScript + Hono. src/worker.ts (Cloudflare) and src/bun.ts (Docker/Bun) share src/core.ts
web/      React + Vite + Tailwind + shadcn/ui, built into server/public
cli/      Go + Cobra, single static binary
```

---

## 1. Run the server

### One click

| Platform | | Cost |
|---|---|---|
| [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/jbrocksfellas/envslot) | Workers + D1, [guide](https://envslot.roamingdev.com/guides/cloudflare/) | free plan |
| [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/jbrocksfellas/envslot) | image + 1 GB disk, [guide](https://envslot.roamingdev.com/guides/render/) | Starter instance |
| Railway | image + volume, [guide](https://envslot.roamingdev.com/guides/railway/) | usage-based |
| Fly.io | `fly launch` with [`fly.toml`](fly.toml), [guide](https://envslot.roamingdev.com/guides/fly/) | usage-based |

Each asks for (or generates) a **master key** (32 bytes, base64: `openssl rand -base64 32`) and a **setup token**. Save the master key in your password manager: **losing it means losing every stored file.** Then open `/setup` on the new URL and create the first admin.

### Docker

The official image is `ghcr.io/jbrocksfellas/envslot` (`linux/amd64`, `linux/arm64`).

```sh
curl -fsSLO https://raw.githubusercontent.com/jbrocksfellas/envslot/main/docker-compose.yml
export ENVSLOT_MASTER_KEY=$(openssl rand -base64 32)   # store a copy in your password manager
export ENVSLOT_SETUP_TOKEN=$(openssl rand -hex 16)
docker compose up -d
```

Open `http://<host>:8080/setup`, enter the setup token, and create the first admin.

Put it behind TLS (Caddy, Traefik or nginx) before using it over the internet, and set `ENVSLOT_TRUST_PROXY=1`.

| Variable | Default | |
|---|---|---|
| `ENVSLOT_MASTER_KEY` | generated in `/data/master.key` | 32 bytes, base64. **Losing it means losing every stored file.** |
| `ENVSLOT_SETUP_TOKEN` | — | Required to create the first admin at `/setup`. |
| `ENVSLOT_DATA_DIR` | `/data` | SQLite database (and the generated key, if any). |
| `ENVSLOT_TRUST_PROXY` | `0` | Use `X-Forwarded-For` for audit-log IPs. |
| `PORT` | `8080` | |

**Backups:** back up `/data/envslot.db` (SQLite WAL mode, so copy it while stopped or use `sqlite3 envslot.db ".backup out.db"`) **and** the master key, stored separately.

### Cloudflare from the command line

```sh
bun install && npx wrangler login
npx wrangler d1 create envslot
openssl rand -base64 32 | npx wrangler secret put ENVSLOT_MASTER_KEY
openssl rand -hex 16    | tee /dev/tty | npx wrangler secret put ENVSLOT_SETUP_TOKEN
bun run build && bun run deploy                 # builds the web UI, applies D1 migrations, wrangler deploy
```

Open `https://envslot.<you>.workers.dev/setup`. The web UI is served from `server/public` as Workers static assets.

> Free-plan Workers get about 10 ms of CPU per request. Everything except login is far below that. Login hashes the password with PBKDF2 (100k iterations, the Workers maximum). If logins fail with error 1102, set `ENVSLOT_PBKDF2_ITERATIONS` (e.g. `50000`) as a var; existing hashes keep working.

### Local development

```sh
make web                   # build the UI into server/public once
make server-dev            # http://localhost:8080, setup token "dev-setup"
make dev                   # server + Vite dev server with hot reload on http://localhost:5173
bun run db:migrate:local && bun run dev                    # same app on a local Worker + D1 (needs .dev.vars)
```

---

## 2. Install the CLI

```sh
make cli-all               # dist/envslot-{linux,darwin,windows}-{amd64,arm64}
```

Copy the right binary onto your `PATH` as `envslot` (`envslot.exe` on Windows). It has no dependencies.

```sh
envslot login https://envslot.example.com
```

The token is stored in the OS keyring (macOS Keychain, Windows Credential Manager, Linux Secret Service). On headless servers without a keyring, it falls back to `~/.config/envslot/credentials.json` (mode 0600). Set `ENVSLOT_NO_KEYRING=1` to force the file.

---

## 3. Use it in a repo

```sh
envslot init
```

`init` asks which server, project and environment to use, and creates them if needed. It suggests a project named after the git remote. It then lists the git-ignored and secret-looking files, with likely secrets ticked, so you can pick what to sync, and offers to push them. Run `envslot init` again later to change what's synced: the same list opens with the synced files ticked, and ticking or unticking only edits `envslot.toml`. In scripts, pass everything as flags: `envslot init --project acme/web --env development --file .env=root.env`.

The result is `envslot.toml` (commit it); the synced files are git-ignored:

```toml
project = "acme/web"
env = "development"

# local path (relative to this file) = file name in envslot
[files]
".env" = "root.env"
"apps/api/.env" = "api.env"
".mcp.json" = "mcp.json"
```

| Command | |
|---|---|
| `envslot pull [-e env] [--force] [--dry-run]` | Write every mapped file. Files you've changed locally are skipped unless `--force`. |
| `envslot push [paths…] [-m note] [--force]` | Upload changed files. Rejected if someone pushed since your last pull, unless `--force`. |
| `envslot init` (again) | Tick or untick files to start or stop syncing them. |
| `envslot status` | Per file: in sync / local changes / remote changed / conflict, plus a hint when secret-looking files aren't synced. |
| `envslot ls`, `cat <name>`, `history <name>` | Inspect what's stored. |
| `envslot mcp` | Pick which tools (Claude, Codex, Antigravity, OpenCode) get the project's MCP servers; ticking one writes its config. |
| `envslot mcp import <path> [--replace]` | Upload the MCP servers from a Claude, Codex, Antigravity or OpenCode config. |

**MCP servers:** list the tools under `[mcp]`, and `pull` writes the project's MCP servers into each tool's project config (`envslot mcp` does this for you):

```toml
[mcp]
tools = ["claude", "codex", "opencode"]
```

**Choosing the environment**, highest priority first: `--env` flag, then `$ENVSLOT_ENV`, then `envslot.local.toml` (gitignored, per person), then `envslot.toml`. For a personal environment:

```sh
echo 'env = "sam"' > envslot.local.toml
```

**Servers and CI:** create a machine token limited to one environment, then use environment variables instead of `login`:

```sh
envslot token create prod-vm-1 -p acme/web -e production --role read
# on the VM:
export ENVSLOT_SERVER=https://envslot.example.com ENVSLOT_TOKEN=esm_…
envslot pull -e production
```

---

## 4. Groups, environments and access

```sh
envslot group create acme --name "Acme Corp"
envslot project create web --group acme                       # starts with protected development and production
envslot env create staging -p acme/web                        # add more; new envs are protected, --open shares one with the project
envslot user create sam
envslot grant sam project acme/web read                       # sam gets a private env of their own, used by default
envslot env create --for sam --copy-from development -p acme/web # optional: start it with development's files
envslot grant sam environment acme/web:development write       # explicit, because development is protected
envslot project move acme/web --group other                   # path becomes other/web
```

All of this can also be done in the web UI under **Projects**, **Users** and **Access**.

How access is decided for an environment:

1. **Admins** can do everything.
2. **Personal environment:** its owner has `admin` on it while they can see the project; nobody else, unless granted that environment.
3. **Protected environment** (the default for new ones): a grant on *that environment*, or `admin` on its project or group.
4. **Open environment:** the highest of the user's grants on the environment, its project, and the project's group.

Roles: `read` (pull), `write` (pull and push), `admin` (also create projects in a group or environments in a project). Each member works in a personal environment named after them, which only they and server admins can see; `envslot pull` uses it unless an env is set. Users, grants and deletions are global-admin only. Every login, pull, push, reveal and access change goes to the **Audit** log.

---

## Security notes

- Server-side encryption: the server can decrypt (so the web UI can show and diff files). It protects the database file, backups and D1 storage, not a compromised server. Keep the master key out of the data volume in production.
- Web sessions use `HttpOnly`, `SameSite=Strict` cookies, and every request that changes something must come from the same origin. The UI is served with a strict Content Security Policy. The API uses bearer tokens, stored server-side only as SHA-256 hashes.
- Changing a password, or disabling a user, revokes their other sessions and tokens.
- There is no login rate limiting yet. Put the server behind a proxy or Cloudflare rate-limiting rule if it's exposed publicly.

## Docs

Full documentation lives in `docs/`, built with [Astro Starlight](https://starlight.astro.build):

```sh
make docs-dev     # http://localhost:4321, regenerates the CLI reference first
make docs-build   # static site in docs/dist
cd docs && npm run deploy   # Cloudflare Workers → https://envslot.roamingdev.com
```

The CLI reference (`docs/src/content/docs/reference/cli/`) is generated from the Cobra commands by `make docs-cli`. Don't edit those files by hand.

## Tests

```sh
make test   # server unit/API tests + typecheck, web typecheck, Go vet + tests
make e2e    # real Bun server + real CLI: setup, grants, protected envs, conflicts, machine tokens
```
