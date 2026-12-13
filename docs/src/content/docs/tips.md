---
title: Tips & Caveats
description: Things worth knowing before you rely on envslot, and a few habits that make it easier to live with.
---

envslot is deliberately small, which means some things it simply doesn't do. This page covers the sharp edges and a few habits that help.

## Back up the master key separately

Everything stored on the server is encrypted with keys that depend on the master key. If you lose it, the data is gone. There's no recovery process and no admin override.

If you don't set `ENVSLOT_MASTER_KEY`, the Docker image generates one on first start and saves it as `/data/master.key`. That's convenient, but it puts the key in the same volume as the database it protects, so a copy of that volume can decrypt everything. For anything beyond a trial, generate the key yourself, keep a copy in your password manager, and pass it in as an environment variable.

## Revoking access doesn't un-share a secret

When you remove someone's access or disable their account, they lose access on their very next request. But anything they already pulled is still on their disk, and anything they read is still in their head. If someone leaves on bad terms, rotate the secrets they could see.

## The server can read your files

envslot encrypts data at rest, not end to end. The server decrypts files to serve them and to show diffs in the web UI. That's a reasonable trade for a tool you host yourself, but it means you should run it somewhere you trust and keep it patched. See [How it works](/how-it-works/#encryption).

## Moving a project changes its path

A project's path includes its group, so moving `web` from `acme` to `globex` changes `acme/web` into `globex/web`. Repositories that still say `project = "acme/web"` will get "not found" until you update their `envslot.toml`.

## Pull is careful, push is careful, force is not

`pull` won't overwrite a local file you've edited, and `push` won't overwrite a version you haven't seen. Both accept `--force`, which skips those checks entirely. The overwritten version is still in history, so nothing is truly lost, but get in the habit of running `envslot status` before reaching for `--force`.

## Keep production protected

New environments are protected, so `production` stays out of reach unless you open it. An open environment is visible to anyone with a role on its project or group, so only open ones that everyone should share (`envslot env create preview --open`, or `envslot env protect preview --off`), and check `envslot env ls` once in a while.

## Use envslot.local.toml for anything personal

The committed `envslot.toml` should describe what everyone shares. If you want a different default environment, such as your own personal one, put it in `envslot.local.toml` next to it. `envslot init` adds that file to `.gitignore` for you.

## There's no login rate limiting

The server doesn't limit how often someone can try a password. If your server is reachable from the internet, put it behind a proxy or firewall rule that rate-limits `/login` and `/api/v1/login`, or keep it on a private network such as Tailscale.

## Files are limited to 1 MiB

envslot is meant for configuration, not assets. Each file can be up to 1 MiB, which is far more than any `.env` needs, and keeps well within Cloudflare D1's limits.

## Login is the expensive request on Cloudflare

Passwords are hashed with PBKDF2 at 100,000 iterations, and that's the only thing envslot does that uses meaningful CPU. Cloudflare's free plan gives each request about 10 ms of CPU time. If logins start failing with error 1102, lower the cost with `ENVSLOT_PBKDF2_ITERATIONS`. See the [Cloudflare guide](/guides/cloudflare/#login-and-the-cpu-limit).
