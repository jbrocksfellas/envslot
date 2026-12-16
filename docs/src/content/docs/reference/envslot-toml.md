---
title: envslot.toml
description: Reference for the per-repository envslot.toml and envslot.local.toml files, and the environment variables the CLI reads.
---

Each repository that uses envslot has an `envslot.toml` at its root. It tells the CLI which project to use, which environment to default to, and where each stored file belongs. It contains no secrets and should be committed.

```toml title="envslot.toml"
server = "https://envslot.example.com"
project = "acme/web"
env = "development"

[files]
".env" = "root.env"
"apps/api/.env" = "api.env"

[mcp]
tools = ["claude", "codex"]
```

The CLI finds this file by looking in the current directory and then in each parent, so commands work from anywhere inside the repository. `envslot init` will create one for you, and running it again lets you tick and untick the files to sync. That rewrites the whole file, so comments you add by hand are not kept. Settings from `envslot.local.toml` are never copied into it.

## Settings

### `project`

Required. The path of the project: `group/name` for a project in a group, or just `name` for one that isn't.

### `env`

The environment to use when no `--env` flag is given, such as `development`. It can be overridden per person in `envslot.local.toml`, and per command with `--env` or `ENVSLOT_ENV`.

Leave it unset, or set it to `@me`, to give everyone their own [personal environment](/guides/personal-environments/). This is what `envslot init` writes. The CLI asks the server for your personal environment in the project, and creates it the first time.

### `server`

The URL of the envslot server. Optional: if it's missing, the CLI uses the server you most recently logged in to. Set it when a repository belongs to a particular server, so collaborators who use several servers get the right one.

### `[files]`

A table mapping local paths to file names on the server. Each key is a path relative to the directory containing `envslot.toml`, written with forward slashes on every operating system. Each value is the name of a file in the selected environment.

Keys usually contain dots, so they need quotes. Paths must stay within the repository: absolute paths and paths containing `..` are rejected. The same mapping is used for every environment, so `root.env` in `development` and `root.env` in `production` both go to `.env`.

When `pull` writes a file that doesn't exist yet, it creates any missing directories and gives the file permissions that only you can read. When it overwrites an existing file, that file keeps its current permissions.

### `[mcp]`

Optional. Writes the servers in the environment's `mcp` file into each listed tool's project config, in that tool's format. See [MCP servers](/guides/mcp-servers/).

`tools` lists the tools. Each one has a fixed path, relative to the repository root:

| Tool | Path |
|---|---|
| `claude` | `.mcp.json` |
| `codex` | `.codex/config.toml` |
| `antigravity` | `.agents/mcp_config.json` |
| `opencode` | `opencode.json` |

A tool's path can't also be in `[files]`. Older files with `file` and `[mcp.targets]` still load: each target counts as its tool, at the path above.

`pull` replaces only the MCP section of each config and keeps the rest of the file. `push` uploads the servers from a target you edited and writes them into the other targets.

## envslot.local.toml

An optional second file, next to `envslot.toml`, for settings that apply only to you. It should not be committed, and `envslot init` adds it to `.gitignore`. It accepts two settings, which override the ones in `envslot.toml`:

```toml title="envslot.local.toml"
env = "development"
server = "https://envslot.internal:8443"
```

The usual reason to have one is to work in a shared environment, such as `development`, instead of your [personal environment](/guides/personal-environments/).

## Precedence

The environment is chosen from the first of these that's set: the `--env` flag, the `ENVSLOT_ENV` variable, `env` in `envslot.local.toml`, then `env` in `envslot.toml`. If none is set, it's your personal environment.

The server is chosen from the `--server` flag, the `ENVSLOT_SERVER` variable, `server` in `envslot.local.toml` or `envslot.toml`, then your most recent login.

## Environment variables

### `ENVSLOT_SERVER`

The server URL. Overrides `envslot.toml` and your stored logins.

### `ENVSLOT_TOKEN`

A token to use instead of stored credentials. This is how [machine tokens](/guides/servers-and-ci/) are used.

### `ENVSLOT_ENV`

The default environment.

### `ENVSLOT_PASSWORD`

A password for `login` and `user create`, for scripts. When standard input isn't a terminal, the CLI also reads the password from it, so `printf '%s\n' "$PASSWORD" | envslot login …` works too.

### `ENVSLOT_NO_KEYRING`

Set to `1` to store tokens in a file rather than the system keyring.

### `ENVSLOT_CONFIG_DIR`

Where to keep `credentials.json`. Defaults to an `envslot` folder in the user configuration directory: `~/.config` on Linux, `~/Library/Application Support` on macOS and `%AppData%` on Windows.

### `ENVSLOT_STATE_DIR`

Where to keep sync state, the record of which version of each file was last pulled or pushed. Defaults to `envslot/state` in the user cache directory. Deleting it is harmless: the next `push` of an existing file will ask you to pull or force first.
