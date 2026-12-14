---
title: Backups & upgrades
description: Back up and restore an envslot server, and apply database migrations when upgrading.
---

An envslot server has exactly two things worth backing up: the database and the master key. The database holds every user, project, grant and encrypted file. The master key is what makes those files readable. You need both to restore, and they should never be stored together, because together they reveal everything.

## Backing up the database

The self-hosted server uses SQLite in WAL mode, which means the database is spread across `envslot.db` and a `-wal` file while it's running. Copying the files mid-write can produce an inconsistent backup. The safest way to get a clean copy without stopping the server is SQLite's `VACUUM INTO`, which you can run through Bun inside the container:

```sh
docker exec envslot bun -e '
  const { Database } = require("bun:sqlite");
  new Database("/data/envslot.db").exec("VACUUM INTO \"/data/backup.db\"");
'
docker cp envslot:/data/backup.db ./envslot-$(date +%F).db
docker exec envslot rm /data/backup.db
```

`VACUUM INTO` refuses to overwrite an existing file, which is why the last line removes the copy from the container afterwards.

If that's more ceremony than you want, stopping the container and copying `/data` works too. On ZFS, a dataset snapshot is atomic and therefore always consistent.

## Backing up D1

On Cloudflare, D1 keeps 30 days of point-in-time history on its own. You can restore to any moment in that window from the dashboard or with `wrangler d1 time-travel`. For a copy that lives outside Cloudflare, export the database as SQL:

```sh
npx wrangler d1 export envslot --remote --output envslot-$(date +%F).sql
```

## Restoring

To restore a self-hosted server, stop it, put the backup in place as `/data/envslot.db`, and start it again with the same master key it had before. For D1, either use time travel, or create a fresh database and load the export with `wrangler d1 execute envslot --remote --file <backup>.sql`.

If the master key doesn't match, the server starts normally, but every attempt to read a file fails. That's a sign you have the wrong key, not a corrupt database.

## Upgrading

Changes to the database schema ship as numbered SQL files in `server/migrations`.

The self-hosted server applies any new migrations automatically when it starts. Upgrading is a matter of pulling the new image and restarting the container. Take a backup first, since migrations only run forwards.

On Cloudflare, `bun run deploy` applies new migrations before deploying the new code, and a copy made with the Deploy to Cloudflare button does the same on every build:

```sh
bun run build
bun run deploy
```
