---
title: Working with collaborators
description: Add people to envslot, give them access to development, and keep production to yourself.
---

This guide walks through the most common setup: you own a project, and you want someone else to be able to pull and push its development files without ever seeing production. You'll need to be an admin. Everything here can be done from the CLI, as shown, or from the **Users** and **Access** pages in the web UI.

## Adding a user

Create an account for your collaborator:

```sh
envslot user create sam
```

The CLI asks for an initial password. Send it to them however you normally share such things. They can change it later from their account page in the web UI, or with `envslot user passwd`.

At this point Sam can log in, but sees nothing. New users have no access until you grant some.

## Granting access to a project

Give Sam write access to the `acme/web` project:

```sh
envslot grant sam project acme/web write
```

A role on a project applies to all of its environments, so Sam can now pull and push `development`, `staging`, and any other environment of `acme/web`, except the protected ones. The three roles are:

- `read` lets them list environments, pull files and view history.
- `write` also lets them push, edit, restore and delete files.
- `admin` also lets them create new environments in the project.

## Keeping production private

If you created `production` with `--protected`, there's nothing more to do. Protected environments ignore roles granted on the project or group. Sam's `write` on `acme/web` doesn't reach `acme/web:production`. From Sam's side it doesn't even exist: it's missing from `envslot env ls`, and asking for it returns "not found".

If you forgot, protect it now:

```sh
envslot env protect production -p acme/web
```

When someone does need production, grant it on the environment itself:

```sh
envslot grant sam environment acme/web:production read
```

## Seeing who has access

`envslot grants` lists every grant, and `--user` narrows it to one person:

```sh
envslot grants --user sam
```

```
USER    SCOPE        TARGET               ROLE
sam  environment  acme/web:production  read
sam  project      acme/web             write
```

In the web UI, the project's **Access** tab lists everyone who can reach it and through which grant, and lets you change roles in place.

## Removing access

To take back a single grant:

```sh
envslot revoke sam environment acme/web:production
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

Admins can see and change everything, including protected environments, so keep the list short. If you only want someone to manage projects within one area, a group admin role is usually a better fit. See [Organizing with groups](/guides/groups/).
