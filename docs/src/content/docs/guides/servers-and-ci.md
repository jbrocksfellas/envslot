---
title: Deploying to servers & CI
description: Use machine tokens to give servers, CI pipelines and agents access to one environment, or the same environment in every project.
---

Servers and CI pipelines need their configuration too, but they shouldn't log in as you. A machine token is a credential tied to one environment, or to the same environment in every project, with a maximum role of `read` or `write`, and optionally an expiry date. This guide shows how to create one and use it.

## Creating a token

Run it without options and the CLI asks for a name, the projects (one, or all of them), the environment and the access:

```sh
envslot token create
```

Every question defaults to the safest choice: your own personal environment and read access. A token only reaches `development`, `production` or another shared environment when you pick it, or pass it with `--env`. In scripts, give everything as options. For example, a read-only token for production:

```sh
envslot token create prod-vm-1 -p acme/web -e production --role read --ttl-days 365
```

The CLI prints the token along with the environment variables to set:

```
Machine token for acme/web:production (read). Shown once:

  esm_k3J…

On the machine:
  export ENVSLOT_SERVER=https://envslot.example.com
  export ENVSLOT_TOKEN=esm_k3J…
  envslot pull --project acme/web --env production
```

The token is only ever shown once. The server keeps a hash of it, not the token itself. You can also create machine tokens from the **Tokens** page in the web UI.

You can only create a token for an environment you have access to yourself, and the token never has more access than you do. If your own access is later revoked, the token stops working too.

## Using it

On the machine, set `ENVSLOT_SERVER` and `ENVSLOT_TOKEN` and run the CLI as usual from the application's directory:

```sh
export ENVSLOT_SERVER=https://envslot.example.com
export ENVSLOT_TOKEN=esm_k3J…
cd /srv/web
envslot pull -e production
```

With `ENVSLOT_TOKEN` set, the CLI ignores stored logins and doesn't touch the keyring. The repository's `envslot.toml` still decides where files go.

A machine token can pull files, push them if it has `write`, and use `ls`, `cat` and `history`, all within its one environment. It can't list projects or see any other environment.

## One token for every project

A machine you work on across many repositories, such as a dev box or a coding agent, would need a token per project. Instead, give it one token that reaches the same environment in every project:

```sh
envslot token create laptop-agent --all-projects --role write
```

Without `--env`, the token is for your own personal environment (`@me`). It reaches it in every project you can see, including projects created later, and creates it the first time it's used in a project. It never reaches `development`, `production` or anyone else's environment, even if your account is an admin, so a leaked token can't expose shared secrets.

On the machine, set `ENVSLOT_ENV=@me` so the CLI uses your own environment even where a repository's `envslot.toml` names another one:

```sh
export ENVSLOT_SERVER=https://envslot.example.com
export ENVSLOT_TOKEN=esm_k3J…
export ENVSLOT_ENV=@me
envslot pull   # in any repository with an envslot.toml
```

You can also name a shared environment, for example a CI token that reads `development` in every project:

```sh
envslot token create ci --all-projects --env development
```

It only reaches `development` in projects where you can reach it yourself, and never a personal environment. On the **Tokens** page, choose **All projects** as the project to do the same.

## With systemd

A common pattern is to pull configuration just before a service starts. Put the two variables in a file only root can read:

```ini title="/etc/envslot/web.env"
ENVSLOT_SERVER=https://envslot.example.com
ENVSLOT_TOKEN=esm_k3J…
```

and reference it from the unit:

```ini title="/etc/systemd/system/web.service"
[Service]
WorkingDirectory=/srv/web
EnvironmentFile=/etc/envslot/web.env
ExecStartPre=/usr/local/bin/envslot pull -e production --force
ExecStart=/srv/web/bin/server
```

`--force` is appropriate here because the server's copy should always win on a deployment machine.

## With GitHub Actions

Store the token as a repository secret named `ENVSLOT_TOKEN`, make the `envslot` binary available to the job, and pull before your build or deploy step:

```yaml title=".github/workflows/deploy.yml"
- name: Fetch configuration
  env:
    ENVSLOT_SERVER: https://envslot.example.com
    ENVSLOT_TOKEN: ${{ secrets.ENVSLOT_TOKEN }}
  run: envslot pull -e production
```

## Revoking tokens

`envslot token ls` lists your tokens with when each was last used, including your web sessions and CLI logins. Revoke one by its name, or by its ID if two share a name:

```sh
envslot token revoke prod-vm-1
```

Revocation takes effect immediately. Deleting an environment also deletes every machine token tied to it.
