---
title: Personal environments
description: Give each person their own values for the same files, while everyone shares one envslot.toml.
---

Sometimes everyone working on a project needs the same files but with different contents: their own API keys, a database on their own machine, a personal token in `.mcp.json`. The simplest way to handle that in envslot is to give each person an environment of their own.

## Creating one

As an admin, create an environment named after the person and grant it to them:

```sh
envslot env create sam -p acme/web --name "Sam (personal)"
envslot grant sam environment acme/web:sam admin
```

If other collaborators have a role on the whole project, they'll be able to read this environment too. To keep it to Sam, protect it:

```sh
envslot env protect sam -p acme/web
```

## Using it

The repository's `envslot.toml` should keep pointing at the shared environment, since that's the right default for everyone else. Sam overrides it locally in `envslot.local.toml`, which sits next to it and is ignored by git:

```toml title="envslot.local.toml"
env = "sam"
```

From then on, `envslot pull` and `envslot push` on Sam's machine use the personal environment. The shared values are still a flag away:

```sh
envslot cat root.env -e development
```

## Starting from the shared values

A personal environment starts empty. The quickest way to fill it is to pull the shared files, edit what's different, and push:

```sh
envslot pull -e development --force
# edit .env and .mcp.json
envslot push
```

Because `envslot.local.toml` points at the personal environment, that final `push` lands there rather than in `development`.
