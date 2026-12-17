#!/usr/bin/env bash
# End-to-end test: real Bun server + real CLI in a throwaway directory.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
WORK=$(mktemp -d)
PORT=${PORT:-18080}
SERVER="http://localhost:$PORT"
BIN="$WORK/envslot"
SERVER_PID=""

cleanup() {
  [[ -n "$SERVER_PID" ]] && kill "$SERVER_PID" 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT

export ENVSLOT_CONFIG_DIR="$WORK/config" ENVSLOT_STATE_DIR="$WORK/state" ENVSLOT_NO_KEYRING=1

(cd "$ROOT/cli" && go build -o "$BIN" .)

ENVSLOT_DATA_DIR="$WORK/data" ENVSLOT_SETUP_TOKEN=e2e-setup PORT=$PORT \
  bun "$ROOT/server/src/bun.ts" >"$WORK/server.log" 2>&1 &
SERVER_PID=$!
for _ in $(seq 1 50); do curl -sf "$SERVER/api/v1/health" >/dev/null && break; sleep 0.1; done

pass() { printf '  \033[32m✓\033[0m %s\n' "$1"; }
fail() { printf '  \033[31m✗\033[0m %s\n' "$1"; cat "$WORK/server.log"; exit 1; }
expect_fail() { if "$@" >/dev/null 2>&1; then fail "expected failure: $*"; fi; }
as() { local who=$1; shift; ENVSLOT_CONFIG_DIR="$WORK/config-$who" ENVSLOT_STATE_DIR="$WORK/state-$who" "$BIN" "$@"; }

echo "setup"
curl -sf -o /dev/null -X POST "$SERVER/api/v1/setup" -H "origin: $SERVER" -H "content-type: application/json" \
  -d '{"setup_token":"e2e-setup","username":"owner","password":"owner-password-1"}'
printf 'owner-password-1\n' | as owner login "$SERVER" --password -u owner >/dev/null && pass "admin created via web setup and logged in via CLI"

curl -sf -o /dev/null -c "$WORK/cookies" -X POST "$SERVER/api/v1/session" -H "origin: $SERVER" -H "content-type: application/json" \
  -d '{"username":"owner","password":"owner-password-1"}'
as browser login "$SERVER" --no-browser 2>"$WORK/device.log" >/dev/null &
LOGIN_PID=$!
for _ in $(seq 1 50); do CODE=$(grep -oE '[B-Z]{4}-[B-Z]{4}' "$WORK/device.log" | head -1 || true); [[ -n "$CODE" ]] && break; sleep 0.1; done
curl -sf -o /dev/null -b "$WORK/cookies" -X POST "$SERVER/api/v1/device/answer" -H "origin: $SERVER" -H "content-type: application/json" \
  -d "{\"code\":\"$CODE\",\"approve\":true}"
wait $LOGIN_PID && as browser whoami | grep -q "user:    owner" && pass "browser (device code) login approved from the web UI"

echo "structure"
as owner group create acme --name "Acme Corp" >/dev/null
as owner project create web --group acme >/dev/null
[[ $(as owner env ls -p acme/web | grep -cE '^(development|production) ') == 2 ]] && pass "group and project created with development and production"
as owner env protect development --off -p acme/web >/dev/null

printf 'collab-password-1\n' | as owner user create sam >/dev/null
as owner grant sam project acme/web write >/dev/null
printf 'collab-password-1\n' | as sam login "$SERVER" --password -u sam >/dev/null && pass "collaborator created, granted, logged in"

echo "push & pull"
REPO_A="$WORK/repo-owner"; REPO_B="$WORK/repo-sam"
mkdir -p "$REPO_A/apps/api" "$REPO_B"
cd "$REPO_A"
as owner init -p acme/web -e development --file .env=root.env --file apps/api/.env=api.env --file .mcp.json=mcp.json >/dev/null
grep -q '/.mcp.json' .gitignore && pass "init wrote envslot.toml and .gitignore"
echo "A=1" > .env; echo "API=1" > apps/api/.env; echo '{"mcpServers":{}}' > .mcp.json
as owner push -m "first" >/dev/null && pass "pushed 3 files"
as owner push -e production .env >/dev/null && pass "pushed to protected production as admin"
as owner status | grep -q "in sync" && pass "status in sync"

cp envslot.toml "$REPO_B/"
cd "$REPO_B"
as sam pull >/dev/null
[[ $(cat apps/api/.env) == "API=1" && -f .mcp.json ]] && pass "collaborator pulled files into nested paths"
expect_fail as sam pull -e production && pass "collaborator blocked from protected production"
as sam env ls | grep -q production && fail "production should be hidden" || pass "production hidden from collaborator's env list"

echo "conflicts"
echo "A=2" > .env; as sam push >/dev/null && pass "collaborator pushed v2"
cd "$REPO_A"; echo "A=owner" > .env
expect_fail as owner push && pass "owner's stale push rejected with conflict"
as owner status | grep -q "both changed" && pass "status reports conflict"
expect_fail as owner pull && pass "pull refuses to clobber local changes"
as owner pull --force >/dev/null && [[ $(cat .env) == "A=2" ]] && pass "pull --force takes server version"
[[ $(as owner history root.env | grep -c '^v') == 2 ]] && pass "history has 2 versions"

echo "personal env via envslot.local.toml"
cd "$REPO_B"; echo 'env = "@me"' > envslot.local.toml
echo "MINE=1" > .env; as sam push .env >/dev/null
[[ $(as sam cat root.env) == "MINE=1" && $(as owner cat root.env -e development) == "A=2" ]] && pass "personal env isolated from development"

echo "machine token"
TOKEN=$(as owner token create vm1 -p acme/web -e production --role read | grep -o 'esm_[A-Za-z0-9_-]*' | head -1)
DEPLOY="$WORK/deploy"; mkdir -p "$DEPLOY"; cp "$REPO_A/envslot.toml" "$DEPLOY/"; cd "$DEPLOY"
ENVSLOT_SERVER=$SERVER ENVSLOT_TOKEN=$TOKEN ENVSLOT_CONFIG_DIR="$WORK/config-vm" ENVSLOT_STATE_DIR="$WORK/state-vm" "$BIN" pull -e production >/dev/null
[[ $(cat .env) == "A=1" ]] && pass "machine token pulled production"
echo "X=1" > .env
expect_fail env ENVSLOT_SERVER=$SERVER ENVSLOT_TOKEN=$TOKEN ENVSLOT_CONFIG_DIR="$WORK/config-vm" ENVSLOT_STATE_DIR="$WORK/state-vm" "$BIN" push -e production --force && pass "read-only machine token cannot push"
expect_fail env ENVSLOT_SERVER=$SERVER ENVSLOT_TOKEN=$TOKEN "$BIN" pull -e development && pass "machine token limited to its environment"
OUT=$(env ENVSLOT_SERVER=$SERVER ENVSLOT_TOKEN=$TOKEN ENVSLOT_STATE_DIR="$WORK/state-vm2" "$BIN" push -e production 2>&1 || true)
[[ $OUT == *"read-only access"* ]] && pass "read-only push explains why before checking versions" || fail "read-only push: $OUT"
as owner token revoke vm1 >/dev/null && pass "token revoked by name"
expect_fail env ENVSLOT_SERVER=$SERVER ENVSLOT_TOKEN=$TOKEN "$BIN" pull -e production && pass "revoked token rejected"

echo "machine token for every project"
as owner project create api --group acme >/dev/null
TOKEN=$(as owner token create agent --all-projects --role write | grep -o 'esm_[A-Za-z0-9_-]*' | head -1)
mt() { env ENVSLOT_SERVER=$SERVER ENVSLOT_TOKEN=$TOKEN ENVSLOT_ENV=@me ENVSLOT_CONFIG_DIR="$WORK/config-agent" ENVSLOT_STATE_DIR="$WORK/state-agent" "$BIN" "$@"; }
AGENT="$WORK/agent"; mkdir -p "$AGENT"; cp "$REPO_A/envslot.toml" "$AGENT/"; cd "$AGENT"
echo "MINE=1" > .env
mt push .env >/dev/null 2>&1 && [[ $(as owner cat root.env -e owner) == "MINE=1" ]] && pass "every-project token pushed to the admin's own environment"
expect_fail mt pull -e production && expect_fail mt pull -e development && pass "every-project @me token never reaches shared environments"
mt pull -p acme/api >/dev/null 2>&1 && as owner env ls -p acme/api | grep -qE '^owner ' && pass "same token works in another project"
as owner token ls | grep -q "every project:your own env (write)" && pass "token ls shows the every-project scope"
as owner token revoke agent >/dev/null
cd "$REPO_A"; as owner token create repo-default | grep -q "Machine token for acme/web:owner (read)" \
  && pass "token create defaults to your own environment, not the repo's development"
expect_fail as owner token create nowhere -p acme/web --all-projects && pass "--project and --all-projects can't be combined"

echo "deleting is web-only"
OUT=$(as owner project rm acme/api 2>&1 || true)
[[ $OUT == *"only possible in the web UI"* && $OUT == *"/p/acme/api/-/settings"* ]] && as owner env ls -p acme/api >/dev/null \
  && pass "project rm points to the web UI and deletes nothing" || fail "project rm: $OUT"
OUT=$(as owner env rm development -p acme/api 2>&1 || true)
[[ $OUT == *"only possible in the web UI"* ]] && as owner env ls -p acme/api | grep -q '^development ' && pass "env rm deletes nothing"

echo "mcp servers"
REPO_M="$WORK/repo-mcp"; mkdir -p "$REPO_M/.codex"; cd "$REPO_M"
cat > .mcp.json <<'JSON'
{"mcpServers": {"browser": {"command": "npx", "args": ["-y", "@playwright/mcp"], "env": {"TOKEN": "secret-1"}}}}
JSON
printf 'model = "o5"\n' > .codex/config.toml
as owner init -p acme/web -e development --mcp claude --mcp codex --mcp opencode --mcp antigravity >/dev/null
grep -q '^tools = \["claude", "codex", "antigravity", "opencode"\]' envslot.toml && pass "init wrote the [mcp] tools" || fail "$(cat envslot.toml)"
as owner mcp import .mcp.json | grep -q "added browser" && pass "imported servers from .mcp.json"
as owner ls | grep -E '^mcp +mcp' >/dev/null && pass "ls shows the mcp type"
as owner pull >/dev/null
grep -q 'model = "o5"' .codex/config.toml && grep -q '^\[mcp_servers.browser\]' .codex/config.toml && pass "codex config merged, other settings kept"
grep -q '"type": "local"' opencode.json && grep -q 'secret-1' .agents/mcp_config.json && pass "opencode and antigravity files written"
OUT=$(as owner status); [[ $(grep -c "in sync" <<<"$OUT") == 4 ]] && pass "all 4 targets in sync" || fail "status: $OUT"
as owner push | grep -q "unchanged" && pass "push leaves unedited MCP configs alone"
cat > .mcp.json <<'JSON'
{"mcpServers": {"browser": {"command": "npx", "args": ["-y", "@playwright/mcp"], "env": {"TOKEN": "secret-1"}}, "docs": {"type": "http", "url": "https://example.com/mcp"}}}
JSON
as owner status | grep -q "local edits" && pass "status notices local MCP edits"
expect_fail as owner pull && pass "pull won't overwrite local MCP edits"
as owner push .mcp.json | grep -q "pushed" && pass "push uploads an edited .mcp.json"
grep -q '^\[mcp_servers.docs\]' .codex/config.toml && grep -q '"type": "remote"' opencode.json && pass "pushed edit reaches every format"
OUT=$(as owner status); [[ $(grep -c "in sync" <<<"$OUT") == 4 ]] && pass "all 4 targets in sync after push" || fail "status: $OUT"
echo '{"mcpServers": {"docs": {"type": "http", "url": "https://example.com/mcp"}}}' > .mcp.json
as owner push >/dev/null
! grep -q browser .codex/config.toml && ! grep -q browser opencode.json && pass "push removes deleted servers everywhere"
echo '{"mcpServers": {"a": {"command": "a"}}}' > .mcp.json
sed -i 's/"docs"/"b"/' opencode.json
OUT=$(as owner push 2>&1 || true)
[[ $OUT == *"more than one MCP config"* ]] && pass "push refuses two different MCP edits" || fail "push: $OUT"
as owner pull --force >/dev/null
echo '{"mcpServers": {"extra": {"command": "extra"}}}' > "$WORK/extra.json"
as owner mcp import "$WORK/extra.json" --format claude | grep -q "added extra" && as owner pull >/dev/null
grep -q '^\[mcp_servers.extra\]' .codex/config.toml && grep -q docs .mcp.json && pass "import merges a config from outside the repo"
[[ $(as owner history mcp | grep -c '^v') == 4 ]] && pass "mcp file has 4 versions"

echo "guided setup"
REPO_C="$WORK/repo-guided"; mkdir -p "$REPO_C/apps/api" "$REPO_C/node_modules/x"; cd "$REPO_C"
git init -q && git remote add origin git@github.com:Acme-Labs/Shop.App.git
printf '.env*\n!.env.example\nnode_modules/\nnotes.txt\n.mcp.json\n' > .gitignore
echo "A=1" > .env; echo "B=1" > apps/api/.env.local; echo "A=" > .env.example; echo "x" > notes.txt; echo "X=1" > node_modules/x/.env
echo '{"mcpServers": {"fs": {"command": "npx", "args": ["fs"]}}}' > .mcp.json
# answers: create a new project, its name (default from the git remote), confirm, pick development (2nd, after your own), keep ticked files, save, push
OUT=$(printf '\n\n\n2\n0\n1\n\n' | ENVSLOT_PROMPT=plain as owner init 2>&1) || fail "guided init: $OUT"
grep -q 'project = "acme-labs/shop-app"' envslot.toml && grep -q '"apps/api/.env.local" = "apps/api/.env.local"' envslot.toml \
  && grep -q '^tools = \["claude"\]' envslot.toml && ! grep -q notes envslot.toml && ! grep -q node_modules envslot.toml \
  && pass "init named the project after the git remote and pre-picked the secret files" || fail "envslot.toml: $(cat envslot.toml)"
[[ $OUT == *"Created project acme-labs/shop-app with development and production"* && $OUT == *"added fs"* ]] && as owner ls | grep -q "apps/api/.env.local" \
  && pass "init created the project with its default environments and pushed" || fail "init output: $OUT"
echo "C=1" > .env.prod
as owner status | grep -q ".env.prod looks like it holds secrets" && pass "status suggests unsynced secret files" || fail "no hint: $(as owner status)"
# checklist order: .env, .env.prod, .mcp.json, apps/api/.env.local, notes.txt; tick .env.prod, save, push
OUT=$(printf '2\n0\n1\n\n' | ENVSLOT_PROMPT=plain as owner init 2>&1) || fail "re-run init: $OUT"
grep -q '".env.prod" = ".env.prod"' envslot.toml && grep -q '".env" = ".env"' envslot.toml && pass "re-running init starts syncing a ticked file" || fail "envslot.toml: $(cat envslot.toml)"
as owner ls | grep -q "^.env.prod" && ! as owner status | grep -q "looks like" && pass "the new file was pushed and the hint goes away"
OUT=$(printf '2\n0\n1\n' | ENVSLOT_PROMPT=plain as owner init 2>&1) || fail "re-run init: $OUT"
! grep -q 'env.prod' envslot.toml && grep -q '^tools = \["claude"\]' envslot.toml && as owner ls | grep -q "^.env.prod" && pass "unticking stops syncing but keeps the server copy" || fail "untick: $OUT"
OUT=$(ENVSLOT_PROMPT=never as owner init 2>&1 || true); [[ $OUT == *"already exists"* ]] && pass "re-running init without a terminal changes nothing"
OUT=$(cd "$WORK" && as owner push 2>&1 || true); [[ $OUT == *"envslot init"* ]] && pass "push without envslot.toml points to init"
! grep -q '^env' envslot.toml && grep -q 'env = "development"' envslot.local.toml && pass "init left env unset for the team and kept development for the owner"
# tools: Claude (synced), Codex, Antigravity, OpenCode; tick Codex and Antigravity, save
OUT=$(printf '2\n3\n0\n\n' | ENVSLOT_PROMPT=plain as owner mcp 2>&1) || fail "envslot mcp: $OUT"
grep -q '^\[mcp_servers.fs\]' .codex/config.toml && grep -q '"fs"' .agents/mcp_config.json \
  && grep -q '^tools = \["claude", "codex", "antigravity"\]' envslot.toml && grep -q '/.agents/mcp_config.json' .gitignore \
  && pass "envslot mcp copies the servers into the tools you tick" || fail "envslot mcp: $OUT"
OUT=$(printf '2\n0\n\n' | ENVSLOT_PROMPT=plain as owner mcp 2>&1) || fail "envslot mcp untick: $OUT"
grep -q '^tools = \["claude", "antigravity"\]' envslot.toml && [[ -f .codex/config.toml ]] && pass "unticking a tool stops updating its config but keeps the file" || fail "untick: $OUT"

echo "personal environments"
for u in newbie fresh; do
  printf 'member-password-1\n' | as owner user create $u >/dev/null
  as owner grant $u project acme-labs/shop-app read >/dev/null
  printf 'member-password-1\n' | as $u login "$SERVER" --password -u $u >/dev/null
done
as owner env create --for newbie --copy-from development -p acme-labs/shop-app | grep -q "files copied from development" && pass "admin set up newbie's environment from development"
REPO_D="$WORK/repo-newbie"; mkdir -p "$REPO_D"; cp "$REPO_C/envslot.toml" "$REPO_D/"; cd "$REPO_D"
as newbie pull >/dev/null 2>&1 && [[ $(cat .env) == "A=1" ]] && pass "member's plain pull gets their own environment" || fail "newbie pull"
as newbie whoami | grep -q "env:     newbie (your own)" && pass "whoami shows the member's own environment"
expect_fail as newbie pull -e development && pass "development stays locked to members"
echo "A=mine" > .env; as newbie push .env >/dev/null 2>&1
[[ $(as newbie cat .env) == "A=mine" && $(as owner cat .env -e development -p acme-labs/shop-app) == "A=1" ]] && pass "member pushes to their own environment only"
as fresh env ls -p acme-labs/shop-app | grep -q newbie && fail "fresh can see newbie's environment" || pass "personal environments are private"
OUT=$(as fresh status 2>&1); [[ $OUT == *"Created your own environment \"fresh\""* ]] && as fresh env ls -p acme-labs/shop-app | grep -q "fresh *yours" \
  && pass "first use creates an empty environment of your own" || fail "fresh status: $OUT"

echo "access changes"
as owner revoke sam project acme/web >/dev/null
cd "$REPO_B"; rm envslot.local.toml
expect_fail as sam pull && pass "revoked collaborator loses access"
as owner project move acme/web --group "" >/dev/null && as owner env ls -p web | grep -q development && pass "project moved out of its group"

echo "all e2e checks passed"
