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
as owner env create development -p acme/web >/dev/null
as owner env create production -p acme/web --protected >/dev/null
as owner env create sam -p acme/web >/dev/null
[[ $(as owner project ls | grep -c acme/web) == 1 ]] && pass "group, project and 3 environments created"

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
cd "$REPO_B"; echo 'env = "sam"' > envslot.local.toml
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

echo "access changes"
as owner revoke sam project acme/web >/dev/null
cd "$REPO_B"; rm envslot.local.toml
expect_fail as sam pull && pass "revoked collaborator loses access"
as owner project move acme/web --group "" >/dev/null && as owner env ls -p web | grep -q development && pass "project moved out of its group"

echo "all e2e checks passed"
