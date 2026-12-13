---
title: Personal environments
description: Everyone on a project works in an environment of their own by default, while shared ones like production stay protected.
---

Everyone with access to a project gets a personal environment in it. It's named after them, and only they and server admins can see it. Unless they ask for another environment, `envslot pull` and `envslot push` use their personal one. So the setup for a new person is just:

```sh
envslot login https://envslot.example.com
git clone … && cd the-repo
envslot pull
```

Shared environments such as `development`, `staging` and `production` are protected when they're created. Members don't see them unless a project admin grants them access, and even then they only use them when they ask, as in `envslot pull -e development`.

## How it works

The committed `envslot.toml` leaves `env` unset. When no environment is set anywhere, the CLI asks the server for your personal environment in the project, and creates it the first time:

```
Created your own environment "sam" in acme/web. Only you (and server admins) can see it.
```

The name comes from your username, lowercased, with anything other than letters and digits turned into `-`. Usernames that would clash with common shared environment names, such as `production`, `staging` or `dev`, are refused when the account is created. You can also write `env = "@me"` or pass `-e @me` to mean the same thing.

Your personal environment belongs to you: you have the `admin` role on it, whatever your role on the project. Project admins can't see it. If you lose access to the project, you lose access to it too.

## Setting someone up

As an admin, create the account and give it access to the project. `read` is enough: their personal environment is theirs either way, and the role only matters for environments that aren't protected.

```sh
envslot user create sam
envslot grant sam project acme/web read
```

A new personal environment starts empty. To give Sam working values on their first pull, create their environment yourself as a copy of a shared one:

```sh
envslot env create --for sam --copy-from development -p acme/web
```

```
Created acme/web:sam for sam, with 3 files copied from development. They get it by default when they pull.
```

Sam now runs `envslot pull` and gets those files, then changes and pushes their own values without touching `development`. In the web UI, anyone who doesn't have a personal environment in a project yet can create one with the person icon next to the environment tabs.

## Working in a shared environment

When someone needs a shared environment, grant it to them directly:

```sh
envslot grant sam environment acme/web:development write
```

They can then pass `-e development` to any command, or make it their default by setting it in `envslot.local.toml`, which sits next to `envslot.toml` and is ignored by git:

```toml title="envslot.local.toml"
env = "development"
```

`envslot init` does this for the person who runs it when they pick a shared environment, so the project's owner keeps working in `development` while everyone else defaults to their own.

## Open environments

If you'd rather everyone on the project share an environment, create it open:

```sh
envslot env create preview --open -p acme/web
```

Everyone with a role on the project or its group can use an open environment, with that role. `envslot env protect preview --off` opens an existing one, and `envslot env protect preview` protects it again.
