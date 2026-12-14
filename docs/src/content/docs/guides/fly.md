---
title: Running on Fly.io
description: Run the envslot server on Fly.io with a volume.
---

[Fly.io](https://fly.io) runs the official image close to you, with a volume for the database. You'll need the [`flyctl`](https://fly.io/docs/flyctl/install/) command and a Fly account.

## Launching

Download the Fly config into an empty directory:

```sh
mkdir envslot && cd envslot
curl -fsSLO https://raw.githubusercontent.com/jbrocksfellas/envslot/main/fly.toml
```

Create the app without deploying it yet. Fly asks for an app name and region:

```sh
fly launch --copy-config --no-deploy
```

Set the two secrets, saving a copy of the master key in your password manager:

```sh
fly secrets set ENVSLOT_MASTER_KEY=$(openssl rand -base64 32) ENVSLOT_SETUP_TOKEN=$(openssl rand -hex 16)
```

Then deploy. Fly creates the `envslot_data` volume on the first deploy:

```sh
fly deploy
```

Open `https://<your-app>.fly.dev/setup`, enter the setup token and create your admin account. Since secrets are write-only, generate the setup token into a shell variable first if you want to see it again, or set a new one with `fly secrets set`.

Keep envslot to a single machine: the database lives on one volume, so it can't be shared between machines. The config stops the machine when idle and starts it on the next request, which keeps costs down.

## Updating

Run `fly deploy` again to pull the latest image. Database migrations run on start.
