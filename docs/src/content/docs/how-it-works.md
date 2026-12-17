---
title: How it works
description: How envslot organizes files, tracks versions, detects conflicts, encrypts data and decides who can see what.
---

envslot is a small HTTP server with a database behind it, and a CLI that knows how to read and write files on disk. The server stores encrypted files and decides who may read them. The CLI decides where those files go on your machine. Neither needs to know much about the other.

## Groups, projects and environments

Everything the server stores sits in a short hierarchy. A **project** usually corresponds to one repository or application. It has any number of **environments**, such as `development`, `staging`, `production`, or one per person. Each environment holds **files**, which are identified by a name like `root.env` or `mcp.json`.

Projects can optionally belong to a **group**. A group is little more than a folder, but it changes how projects are addressed and lets you grant access to many projects at once. A project called `web` in the `acme` group has the path `acme/web`. Its production environment is written `acme/web:production`. A project outside any group is just `web`.

File names are labels, not paths. The server has no idea that `root.env` ends up at `.env` in one repository and `config/.env` in another. That mapping lives in each repository's `envslot.toml`, which keeps the server simple and lets the same file land in different places for different projects.

## Pulling and pushing

When you run `envslot pull`, the CLI finds the nearest `envslot.toml` by walking up from the current directory, the same way git finds `.git`. It asks the server for every file in the selected environment in a single request, then walks the `[files]` table and writes each one to its path. New files are created with permissions that only allow you to read them.

`envslot push` does the reverse. It reads each mapped file from disk, compares it with what's on the server, and uploads the ones that differ. Uploading identical content does nothing, so it's safe to run `push` without thinking about which files you touched.

## Versions and conflicts

Every upload that changes a file creates a new version with an incrementing number, the name of the person who pushed it and an optional note. Old versions are never modified. Restoring version 3 of a file at version 7 simply creates version 8 with the old content, so the history always reads forwards.

To avoid two people silently overwriting each other, the CLI remembers which version of each file it last pulled or pushed. It keeps that state in your user cache directory, keyed by the repository's location, rather than in the repository itself. When you push, it tells the server which version your change is based on. If the server has moved on since then, the push is rejected:

```
.env  root.env  conflict  "root.env" changed on the server (now v5, you based your change on v4) (pull first, or push --force)
```

The same state protects you on `pull`. If a local file differs from the version you last synced, envslot assumes you edited it and skips it rather than throwing your edit away. `--force` overrides either check.

## Encryption

The server never stores file contents in plain text. Each environment has its own randomly generated 256-bit key, and every version of every file in that environment is encrypted with it using AES-256-GCM. The environment keys themselves are stored encrypted by a single **master key**, which the server reads from its configuration at startup and never writes to the database.

Each encrypted blob is tied to its file and version number, so copying ciphertext from one row to another in the database produces an error rather than the wrong file.

This protects anything that leaves the server: the database file, backups, a D1 export, an old disk. It doesn't protect against someone who controls the running server, because the server needs the master key to show you files in the web UI. envslot is not end-to-end encrypted. It's built to be run by you, on hardware you trust.

Names aren't encrypted. Group, project, environment and file names, as well as users and the audit log, are stored as plain text.

## Access control

Users start with no access at all. An admin grants each user a role (`read`, `write` or `admin`) on a group, a project, or a single environment. Admins themselves can see and change everything.

When a user asks for an environment, the server takes the highest role they have on that environment, its project, and the project's group. So a `read` grant on the `acme` group and a `write` grant on `acme/web` together give `write` on `acme/web:development`.

Protected environments are the exception, and new environments are protected unless created with `--open`. For a protected environment, grants on the project and group are ignored unless they're `admin`, so only project admins and people granted that exact environment can use it. This is what makes it safe to give a collaborator access to a whole project without also handing them production.

Personal environments go one step further. Each belongs to one person, who has the `admin` role on it as long as they can see the project. Nobody else can use it, apart from server admins and anyone granted it directly.

If a user has no role on something, the server behaves as if it doesn't exist. They don't see it in lists, and requests for it return "not found" rather than "forbidden", so nobody learns the names of environments they can't open.

The [collaborators guide](/guides/collaborators/) has worked examples.

## Tokens

Every request carries a bearer token. Logging in from the CLI creates a token that lasts until you log out or change your password. The web UI uses the same kind of token in a cookie, valid for seven days.

Machine tokens are for servers, CI and agents. Each is tied to one environment, or to the same environment in every project, with a maximum role of `read` or `write`, and can expire. An every-project token for `@me` only reaches its creator's personal environments, never shared ones. A machine token never has more access than the person who created it: if that person loses access to an environment, so does the token.

The server only stores a SHA-256 hash of each token. A leaked database doesn't hand out working credentials.

## One codebase, two runtimes

The server is written in TypeScript on top of [Hono](https://hono.dev), a web framework that runs in many JavaScript runtimes. On Cloudflare it runs as a Worker and stores data in D1. Self-hosted, it runs on [Bun](https://bun.sh) with a SQLite file. Both use the same SQL migrations and the same code for everything above the database, so the two deployments behave identically.

The web UI is a React app built with Vite into static files. The Bun server serves them itself, and on Cloudflare they're served as Workers static assets. The UI talks to the same API the CLI uses. The CLI is written in Go and compiles to a single static binary per platform.
