---
title: HTTP API
description: Reference for the JSON API that the envslot CLI uses.
---

The CLI is a thin client over a JSON API, which you can call directly from scripts. All endpoints live under `/api/v1` and, apart from `/login` and `/health`, require an `Authorization: Bearer <token>` header. Projects and environments are passed in the query string, as in `?project=acme/web&env=development`. File contents are base64-encoded in a `content` field.

Errors come back as `{"error": "…"}` with a 4xx status. A conflict, status 409, also includes `current_version`.

## Logging in

```sh
curl -s https://envslot.example.com/api/v1/login \
  -H 'content-type: application/json' \
  -d '{"username": "sam", "password": "…", "name": "my-script"}'
```

The response contains a `token` and the `user`. The CLI's browser login uses two further unauthenticated endpoints instead: `POST /device/start` returns a `device_code` and a `user_code`, and the CLI then calls `POST /device/poll` with the `device_code` every couple of seconds until someone approves the `user_code` at `/device` in the web UI. The `name` is optional and shows up in the token list. `POST /logout` revokes the token used to call it, `GET /me` describes the current user, and `GET /health` returns `{"ok": true, "features": [...]}` without authentication. `features` lists optional capabilities, such as `"mcp"` for MCP servers files and `"personal-envs"` for personal environments.

The web UI uses the same API with a session cookie instead of a bearer token. `POST /session` signs in and sets the cookie, `DELETE /session` signs out, and `GET /setup` and `POST /setup` create the first admin. Requests that use the cookie and change something must carry an `Origin` header that matches the server's host.

Deleting a group, project, environment or file only works with the session cookie. With a bearer token, those `DELETE` requests return `403`, so a script or a leaked token can't delete data.

## Files

These endpoints all take `project` and `env` in the query string.

### `GET /files`

Lists the files in the environment, each with its `name`, `kind` (`file` or `mcp`), current `version`, `size`, `updated_at` and `updated_by`.

### `GET /pull`

Returns every file in the environment, decrypted, as `{"role", "files": [{"name", "kind", "version", "content"}]}`, where `role` is your access to the environment. This is what `envslot pull` uses.

### `GET /file?name=…`

Returns one file. Add `version=` for an older version.

### `PUT /file?name=…`

Creates or updates a file. The body is `{"content", "base_version", "message", "kind"}`. `kind` is optional: `file` (the default) or `mcp` for [MCP servers](/guides/mcp-servers/). It's set when the file is created and can't change afterwards. MCP servers content must be JSON of the form `{"servers": {...}}`, and is checked on every write. Set `base_version` to `0` to create a file that mustn't already exist, to the version you last saw to update safely, or to `null` to overwrite regardless. The response is `{"version", "unchanged"}`.

### `DELETE /file?name=…`

Deletes the file and all of its versions. Web UI session only.

### `GET /history?name=…`

Lists every version with its `size`, `message`, `created_by` and `created_at`.

For example, to read a file in a script:

```sh
curl -s "https://envslot.example.com/api/v1/file?project=acme/web&env=development&name=root.env" \
  -H "authorization: Bearer $TOKEN" | jq -r .content | base64 -d
```

## Groups, projects and environments

### `GET /groups`, `POST /groups`, `DELETE /groups/{slug}`

List the groups you can see, create one with `{"slug", "name", "description"}`, or delete an empty one. Creating and deleting require an admin, and deleting needs a web UI session.

### `GET /projects`

Lists the projects you can see, optionally filtered with `?group=`. Each includes its `path`.

### `POST /projects`

Creates a project from `{"slug", "group", "name", "description"}`. Admins can create projects anywhere. Group admins can create them in their group.

### `PATCH /project?project=…`, `DELETE /project?project=…`

Rename or move a project, with `{"group": null}` to remove it from its group, or delete it with everything in it. Admin only, and deleting needs a web UI session.

### `GET /envs?project=…`

Lists the environments you can see, each with your `role`.

### `POST /envs?project=…`

Creates an environment from `{"slug", "name", "protected"}`. Requires the admin role on the project. `protected` defaults to `true`; pass `false` for an environment everyone on the project can use.

`POST /envs/personal?project=…` returns the caller's personal environment, `{"slug", "owner", "created", "copied"}`, creating it if needed. Project admins can pass `{"user": "sam", "copy_from": "development"}` to create someone else's, filled with the current files of another environment. `GET /envs` includes `owner` (a username, or `null` for shared environments) and `mine` for each one.

### `PATCH /env`, `DELETE /env`

Rename an environment, change whether it's `protected`, or delete it. Both take `project` and `env`. Changing one requires the admin role on the project; deleting one is for server admins, from a web UI session.

## Users, access and tokens

### `GET /users`, `POST /users`

List users, or create one from `{"username", "password", "is_admin"}`. Admin only.

### `PATCH /users/{username}`

Change `is_admin` or `disabled` (admin only), or change a `password`. Users can change their own password by also sending `current_password`.

### `GET /grants`, `POST /grants`, `DELETE /grants`

List grants, optionally for one `?user=`, or add and remove them with `{"user", "scope", "target", "role"}`. The `scope` is `group`, `project` or `environment`, and the `target` is a group slug, a project path, or `project:env` to match. Admin only.

### `GET /tokens`, `POST /tokens`, `DELETE /tokens/{id}`

List your own tokens, create a machine token from `{"name", "project", "env", "role", "ttl_days"}`, or revoke one of yours. Set `project` to `*` for every project, and `env` to `@me` for your own personal environment. Creating returns `{"token", "id", "project", "env"}`.

### `GET /audit`

The most recent audit log entries, up to `?limit=`. Admin only.
