---
title: Working with collaborators
description: Add people to envslot, give each of them their own environment, and decide who sees development and production.
---

This guide walks through the most common setup: you own a project, and you want someone else to work on it with their own values, and maybe the shared development files, without ever seeing production. You'll need to be an admin. Everything here can be done from the CLI, as shown, or from the **Users** and **Access** pages in the web UI.

## Adding a user

Create an account for your collaborator:

```sh
envslot user create sam
```

The CLI asks for an initial password. Send it to them however you normally share such things. They can change it later from their account page in the web UI, or with `envslot user passwd`.

At this point Sam can log in, but sees nothing. New users have no access until you grant some.

## Granting access to a project

Give Sam access to the `acme/web` project:

```sh
envslot grant sam project acme/web read
```

That gives them a [personal environment](/guides/personal-environments/) in the project, private to them, which `envslot pull` and `envslot push` use by default. To fill it with working values before their first pull, copy a shared environment into it:

```sh
envslot env create --for sam --copy-from development -p acme/web
```

The role on the project also applies to every environment that isn't protected. The three roles are:

- `read` lets them list environments, pull files and view history.
- `write` also lets them push, edit, restore and delete files.
- `admin` also lets them create environments in the project, and see the protected ones.

## Shared environments

New environments are protected, so `development` and `production` stay out of Sam's reach. A role on the project or group doesn't reach a protected environment, unless that role is `admin`. From Sam's side they don't even exist: they're missing from `envslot env ls`, and asking for them returns "not found".

When they need one, grant it on the environment itself:

```sh
envslot grant sam environment acme/web:development write
```

They then use it with `-e development`, or set `env = "development"` in their `envslot.local.toml`.

To let everyone on the project use an environment without separate grants, create it with `--open`, or open an existing one with `envslot env protect development --off`.

## Seeing who has access

`envslot grants` lists every grant, and `--user` narrows it to one person:

```sh
envslot grants --user sam
```

```
USER  SCOPE        TARGET                ROLE
sam   environment  acme/web:development  write
sam   project      acme/web              read
```

In the web UI, the project's **Access** tab lists everyone who can reach it and through which grant, and lets you change roles in place.

## Removing access

To take back a single grant:

```sh
envslot revoke sam environment acme/web:development
```

When someone leaves entirely, disable their account instead:

```sh
envslot user disable sam
```

This signs them out everywhere and revokes every token they created, including machine tokens. Their past changes stay in each file's history under their name. Remember that revoking access can't undo what they've already seen, so rotate any secrets that matter.

## Other admins

If you want someone to share the work of managing users and access, make them an admin:

```sh
envslot user promote alex
```

Admins can see and change everything, including protected and personal environments, so keep the list short. If you only want someone to manage projects within one area, a group admin role is usually a better fit. See [Organizing with groups](/guides/groups/).
