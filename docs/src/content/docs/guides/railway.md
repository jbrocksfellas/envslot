---
title: Running on Railway
description: Run the envslot server on Railway with a persistent volume.
---

[Railway](https://railway.com) runs the official envslot image with a volume for its SQLite database. There's no free plan for always-on services, but envslot is light enough to cost very little.

## Creating the service

1. In a new project, choose **Deploy a Docker image** (sometimes shown as **Empty service**, then **Source: Docker image**) and enter `ghcr.io/jbrocksfellas/envslot:latest`.
2. Right-click the service, choose **Attach volume**, and set the mount path to `/data`.
3. Under **Variables**, add:

   | Variable | Value |
   |---|---|
   | `ENVSLOT_MASTER_KEY` | output of `openssl rand -base64 32`. Save a copy in your password manager. |
   | `ENVSLOT_SETUP_TOKEN` | output of `openssl rand -hex 16` |
   | `ENVSLOT_TRUST_PROXY` | `1` |

4. Under **Settings**, then **Networking**, choose **Generate Domain**. Railway routes it to the port the server listens on.
5. Optionally, set the health check path to `/api/v1/health` under **Settings**, then **Deploy**.

Once the deployment is live, open `https://<your-domain>/setup`, enter the setup token and create your admin account.

Prefer building from source? Choose **Deploy from GitHub repo** with your fork instead of a Docker image. Railway picks up `railway.json` from the repository, which builds `server/Dockerfile` and sets the health check. Add the volume and variables the same way.

## Updating

Redeploy the service to pull the latest image. Database migrations run on start.
