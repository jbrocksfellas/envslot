---
title: Running on Render
description: Deploy the envslot server to Render from its blueprint.
---

[Render](https://render.com) can create the whole service from the `render.yaml` blueprint in the repository:

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/jbrocksfellas/envslot)

The blueprint runs the official image on a Starter instance with a 1 GB disk mounted at `/data`. Render's free instances have no persistent disk, so every restart would wipe the database, which is why the blueprint uses a paid instance.

Render generates `ENVSLOT_MASTER_KEY` and `ENVSLOT_SETUP_TOKEN` for you. Once the service is live:

1. Open the service's **Environment** page and copy `ENVSLOT_MASTER_KEY` into your password manager. Without it, nothing stored can be decrypted.
2. Copy `ENVSLOT_SETUP_TOKEN` from the same page.
3. Open `https://<your-service>.onrender.com/setup`, enter the setup token and create your admin account.

## Updating

Choose **Manual Deploy**, then **Deploy latest reference**, to pull the latest image. Database migrations run on start.
