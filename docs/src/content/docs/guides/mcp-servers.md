---
title: MCP servers
description: Keep a project's MCP servers in one place and write them for Claude Code, Codex, Antigravity and OpenCode.
---

Each coding agent reads its MCP servers from its own file, in its own format: Claude Code from `.mcp.json`, Codex from `.codex/config.toml`, Antigravity from `mcp_config.json`, and OpenCode from `opencode.json`. Keeping them in step by hand means copying every server and every token several times.

envslot can store a project's MCP servers once, as an **MCP servers** file, and write them in each tool's format on `envslot pull`.

## Creating the servers

In the web UI, open an environment, choose **New file**, then **MCP servers**. You can paste an existing `.mcp.json`, `mcp_config.json` or `opencode.json` to start from, or leave it empty. The file is named `mcp` by default.

The page for the file has three views:

- **Servers** lists each server with its command, arguments and environment variables, or its URL and headers. Values are hidden until you reveal them.
- **JSON** shows the stored file. It looks like this:

  ```json
  {
    "servers": {
      "browser": {
        "type": "stdio",
        "command": "npx",
        "args": ["-y", "@playwright/mcp@latest"],
        "env": { "PLAYWRIGHT_MCP_EXTENSION_TOKEN": "…" }
      },
      "docs": {
        "type": "http",
        "url": "https://example.com/mcp",
        "headers": { "Authorization": "Bearer …" }
      }
    }
  }
  ```

- **Formats** shows what each tool's file will contain, so you can also copy it by hand, for example into a global config.

`type` is `stdio` for a local command, `http` for a remote server, or `sse` for an older remote server. Only Claude Code supports `sse`; the other formats leave those servers out, and `envslot pull` tells you when it does.

To start from the command line instead, import a file you already have:

```sh
envslot mcp import .mcp.json
```

## Writing them into a repo

The quickest way is to run `envslot mcp` in a repo that already has an `envslot.toml`:

```
$ envslot mcp
MCP servers in acme/web:development: docs, fs (2)
Which tools should get these servers?
  ✓ Claude Code  .mcp.json                exists
    Codex        .codex/config.toml       new
    Antigravity  .agents/mcp_config.json  new
    OpenCode     opencode.json            new
```

Tools that already have a config start ticked. Tick a tool to write the same servers into its config, in its format. Untick one to stop updating its config; the file itself stays. For Antigravity, envslot uses an `mcp_config.json` it finds in the repo, or the project-level `.agents/mcp_config.json`; for another place, such as a plugin folder, edit `[mcp.targets]` by hand. If envslot has no servers yet, or a config you tick already has some, those servers are added to envslot first, so a project with only a `.mcp.json` can get its Codex, Antigravity and OpenCode configs in one step. New configs are added to `.gitignore`, since they hold the same secrets.

`envslot mcp` records your choice in an `[mcp]` section of `envslot.toml`, which you can also write by hand. `file` is the name of the MCP servers file in envslot, and each target maps a local path to a format:

```toml title="envslot.toml"
[mcp]
file = "mcp"

[mcp.targets]
".mcp.json" = "claude"
".codex/config.toml" = "codex"
"opencode.json" = "opencode"
".agents/plugins/browser/mcp_config.json" = "antigravity"
```

`envslot init` also sets this up when you pick an MCP config such as `.mcp.json`, `.codex/config.toml`, `mcp_config.json` or `opencode.json`, whether on first setup or when you run it again. When it pushes, it imports the servers from every config you picked, merging them into one list. Run `envslot pull` afterwards to write that combined list back into every config. With flags, use `envslot init --mcp .mcp.json=claude --mcp .codex/config.toml=codex`. For a config in another place, or to sync an MCP config as an ordinary file instead, edit `[mcp.targets]` or `[files]` in `envslot.toml` by hand.

`envslot pull` then writes every target. In each file it replaces only the MCP servers and leaves everything else alone: the `mcpServers` key in `.mcp.json` and `mcp_config.json`, the `mcp` key in `opencode.json`, and the `[mcp_servers.*]` tables in a Codex `config.toml`. Your model, sandbox and other settings stay as they are.

`envslot status` shows each target with `mcp (codex)` and so on in the file column.

## Changing servers

The servers in envslot are the source of truth, so `envslot push` never uploads these files. To change a server, edit it in the web UI and pull. If you'd rather edit a local file, import it afterwards:

```sh
envslot mcp import .mcp.json            # add new servers, update changed ones
envslot mcp import .mcp.json --replace  # also remove servers that aren't in the file
envslot pull                            # write the change into the other formats
```

If you change the servers in a target file and pull without importing, the pull skips that file rather than overwrite your edit. `pull --force` overwrites it anyway.

`import` reads only what all the formats share: commands, arguments, environment variables, URLs and headers. Tool-specific settings, such as Codex's `startup_timeout_sec` or a server marked `disabled`, are listed when you import and aren't kept.

## Notes

- The generated files contain the same secrets as the servers, so `envslot init` adds them to `.gitignore`. If a tool's config is committed, keep it to settings that aren't secret and let envslot fill in the MCP section on each machine.
- `opencode.json` and Codex `config.toml` files with comments can't always be merged. `opencode.json` must be plain JSON. In `config.toml`, write the servers as `[mcp_servers.name]` tables rather than dotted keys at the top of the file.
- An MCP servers file belongs to one environment, like any other file, so a [personal environment](/guides/personal-environments/) can hold someone's own tokens.
