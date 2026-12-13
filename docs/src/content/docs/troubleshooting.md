---
title: Troubleshooting
description: Common errors from the envslot CLI and server, and what to do about them.
---

## "no envslot.toml found here or in any parent directory"

Commands like `pull`, `push` and `status` need to know which files to sync, so they look for `envslot.toml` in the current directory and then each parent. Either run the command from inside the repository, or create the file with `envslot init`.

Commands that don't touch files on disk, such as `ls` or `cat`, also work outside a repository if you pass `--project` and `--env`.

## "not logged in to https://…: run `envslot login …`"

The CLI found which server to use but has no token for it. Run the `envslot login` command it suggests.

If you're sure you've logged in, check which server it's trying. The server can come from `--server`, `ENVSLOT_SERVER`, the repository's `envslot.toml` or `envslot.local.toml`, or your most recent login, in that order. A repository that names a different server from the one you logged in to will trigger this. `envslot whoami` shows the resolved server.

On Linux, a keyring that was locked or unavailable when you logged in can also cause this. Log in again with `ENVSLOT_NO_KEYRING=1` to store the token in a file instead.

## "login request expired; run `envslot login` again"

Browser logins have to be approved within ten minutes. Run `envslot login` again and approve the new code. If the browser didn't open, the link is printed in the terminal.

## "that code is invalid or has expired"

The web UI couldn't find a pending login with that code. It may have expired, already been approved or denied, or been mistyped. Codes use only consonants, so there's no confusion between `O` and `0`. Start a new login from the CLI.

## 'project "acme/web" not found' or 'environment "production" not found'

envslot reports things you can't access as not found, so this means one of three things. The name is wrong, the project was moved to another group, or you don't have a role on it. Protected environments only count grants made directly on them, so a grant on the whole project isn't enough. Ask an admin to check with `envslot grants --user <you>`.

## "local file has changes not in envslot"

`pull` skipped a file because it differs from the version you last synced, which usually means you edited it. If you want to keep your edit, run `envslot push`. If you want the server's version, run `envslot pull --force`.

## '"root.env" changed on the server (now v5, you based your change on v4)'

Someone pushed a newer version of the file after you last pulled it. To combine both changes, save your copy somewhere, run `envslot pull --force`, reapply your edit, and push again. If you're certain your version should win, `envslot push --force` will overwrite it. The other version stays in the file's history.

## "server has v3 that you never pulled"

You're pushing a file that already exists on the server, but this machine has never synced it. envslot can't tell whether your copy is newer or older, so it stops. Run `envslot status` to see the difference, then choose `pull --force` or `push --force`.

## "you need write access to acme/web:development"

You can read this environment but not change it. Ask an admin to grant you `write`. If you're using a machine token, it was created as read-only. Create a new one with `--role write`.

## The web UI returns 403 when logging in behind a proxy

The server rejects browser requests whose `Origin` header doesn't match the host the request arrived on. This prevents cross-site request forgery, but it also trips if your reverse proxy rewrites the `Host` header. Configure the proxy to pass `Host` through, or set `X-Forwarded-Host`. See [Reverse proxy & TLS](/guides/reverse-proxy/).

## The container fails with "permission denied" on /data

The image runs as an unprivileged user with uid 1000. A host directory created by Docker is owned by root, so the server can't write to it. Use a named volume, change the directory's owner, or set `user:` in your compose file to whoever owns it.

## "setup is disabled: set ENVSLOT_SETUP_TOKEN on the server"

The first admin can only be created when the server has a setup token. Set `ENVSLOT_SETUP_TOKEN` to any long random string, restart, and try again. Once an admin exists, the setup page is switched off for good.

## Logins fail on Cloudflare with error 1102

Password hashing exceeded the Workers free plan's CPU limit. Lower `ENVSLOT_PBKDF2_ITERATIONS` as described in the [Cloudflare guide](/guides/cloudflare/#login-and-the-cpu-limit).
