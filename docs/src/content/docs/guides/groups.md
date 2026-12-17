---
title: Organizing with groups
description: Use groups to keep projects organized and to grant access to many projects at once.
---

Once you have more than a handful of projects, a flat list gets hard to manage. Groups let you sort projects into folders, typically one per client, team or part of your life, and grant access to a whole folder at once.

## Creating a group

```sh
envslot group create acme --name "Acme Corp" --description "Client work"
envslot project create web --group acme
envslot project create api --group acme
```

These projects now have the paths `acme/web` and `acme/api`. Two groups can each have a project with the same name, so `acme/api` and `globex/api` can sit side by side. Projects don't have to be in a group. One created without `--group` is addressed by its name alone.

## Granting a whole group

A role on a group applies to every project in it, including projects created later:

```sh
envslot grant sam group acme write
```

As with project grants, this doesn't reach protected environments unless the role is `admin`, and it never reaches other people's personal environments. Everyone else needs a grant on the protected environment itself.

## Delegating a group

Granting `admin` on a group lets someone who isn't an admin create projects inside that group and environments inside those projects:

```sh
envslot grant priya group acme admin
```

This suits a team lead who looks after one area. Priya can set up new projects in `acme` without being able to touch users, grants, protected environments, or anything outside the group.

## Moving projects

Projects can move between groups, or out of one:

```sh
envslot project move web --group acme
envslot project move acme/web --group ""
```

Moving a project changes its path, so remember to update `project` in the `envslot.toml` of any repository that uses it. Grants made on the project move with it. Access that came from the old group doesn't.

## Deleting a group

A group can only be deleted once it's empty, so move or delete its projects first. Then open the group in the web UI and delete it there. Deleting groups, projects, environments and files is only possible in the web UI, so it can't happen by accident from a terminal or a script. `envslot group rm acme` prints a link to the right page.
