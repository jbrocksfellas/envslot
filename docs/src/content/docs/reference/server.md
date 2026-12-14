---
title: Server configuration
description: Reference for the environment variables and limits of the envslot server.
---

The server is configured entirely with environment variables. On Cloudflare, secrets are set with `wrangler secret put` and other values go under `[vars]` in `wrangler.toml`. On Railway, Render and Fly.io, set them in the service's variables or secrets. Self-hosted, they're ordinary environment variables on the container.

## Settings

### `ENVSLOT_MASTER_KEY`

32 random bytes, base64-encoded, for example from `openssl rand -base64 32`. Every stored file is encrypted with keys derived from this one. Required on Cloudflare. When self-hosting, if it isn't set, the server reads `ENVSLOT_MASTER_KEY_FILE` instead, and creates that file with a new key if it doesn't exist.

### `ENVSLOT_MASTER_KEY_FILE`

Path to a file containing the master key. Defaults to `master.key` in the data directory. Self-hosted only.

### `ENVSLOT_SETUP_TOKEN`

Any long random string. It's required to create the first admin at `/setup` and is ignored once any user exists.

### `ENVSLOT_PBKDF2_ITERATIONS`

How much work goes into hashing new passwords, between 10,000 and 100,000. The default is 100,000. Lower it only if logins exceed Cloudflare's CPU limit.

### `ENVSLOT_DATA_DIR`

Directory for the database and, if generated, the master key. Defaults to `/data` in the Docker image and `server/data` when run from source. Self-hosted only.

### `ENVSLOT_DB`

Path of the SQLite database. Defaults to `envslot.db` in the data directory. Self-hosted only.

### `PORT` or `ENVSLOT_PORT`

Port to listen on. Defaults to 8080. Self-hosted only.

### `ENVSLOT_HOST`

Address to listen on. Defaults to `0.0.0.0`. Self-hosted only.

### `ENVSLOT_PUBLIC_DIR`

Directory holding the built web UI. Defaults to `server/public`, where `make web` puts it, and to `/app/public` in the Docker image. Self-hosted only.

### `ENVSLOT_TRUST_PROXY`

Set to `1` to take client addresses for the audit log from `X-Forwarded-For`. Only enable this when the server is reachable solely through a reverse proxy. Self-hosted only.

## Limits

Files can be up to 1 MiB each. Version notes can be up to 500 characters. All versions of a file are kept until the file itself is deleted.

Group, project and environment names are slugs: lowercase letters, digits and hyphens, starting with a letter or digit, up to 63 characters. They also have display names, which can be anything.

File names can contain letters, digits, `.`, `_`, `-` and `/`, up to 200 characters. They can't contain `..` or start or end with `/`.

Usernames can contain letters, digits, `.`, `_` and `-`, up to 64 characters, and are not case-sensitive. Passwords must be at least 10 characters.

Web sessions last 7 days. CLI logins last until you log out, change your password or revoke them. Machine tokens last until revoked, or until their `--ttl-days` runs out.
