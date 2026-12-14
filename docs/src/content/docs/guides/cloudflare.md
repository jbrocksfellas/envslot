---
title: Running on Cloudflare
description: Deploy envslot to Cloudflare Workers with a D1 database, on the free plan.
---

envslot's server runs unmodified on Cloudflare Workers, using D1 (Cloudflare's SQLite service) as its database. For a person or a small team it fits comfortably within the free plan, and there's no machine to look after. All you need is a Cloudflare account.

## Deploying with one click

Generate a master key first and save a copy in your password manager:

```sh
openssl rand -base64 32
```

Then click:

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/jbrocksfellas/envslot)

Cloudflare copies envslot into a new repository on your GitHub or GitLab account, creates the D1 database, and asks for two secrets:

- `ENVSLOT_MASTER_KEY`: the key you just generated.
- `ENVSLOT_SETUP_TOKEN`: any long random string, for example from `openssl rand -hex 16`.

It then builds the web UI, applies the database migrations and deploys the Worker. When it's done, open `https://envslot.<your-subdomain>.workers.dev/setup`, enter the setup token and create your admin account.

The new repository is connected to Workers Builds, so every push to it deploys again. To update envslot later, sync your copy with the upstream repository (on GitHub, **Sync fork**, or pull and push it yourself), and the next build applies new migrations before deploying the code.

## Deploying from the command line

You'll need Bun and a clone of the repository. From its root:

```sh
bun install
npx wrangler login
npx wrangler d1 create envslot
```

Store the master key and a setup token as Worker secrets. Wrangler prompts for each value:

```sh
npx wrangler secret put ENVSLOT_MASTER_KEY
npx wrangler secret put ENVSLOT_SETUP_TOKEN
```

Then build and deploy:

```sh
bun run build
bun run deploy
```

`build` installs the server's and the web UI's dependencies and builds the UI into `server/public`. `deploy` applies any new D1 migrations and then runs `wrangler deploy`, which uploads the Worker and the UI together. The UI is served as Workers static assets, which don't count toward the free plan's request limit.

To update later, pull the new version and run `bun run build && bun run deploy` again.

## Using your own domain

To use your own domain instead of `workers.dev`, add it under **Settings**, then **Domains & Routes**, on the Worker's page in the Cloudflare dashboard.

## Free plan limits

The free plan allows 100,000 requests a day and 5 GB of D1 storage. A `pull` or `push` is one or two requests, and each file version takes up roughly its own size, so neither limit is likely to matter.

### Login and the CPU limit

Each request on the free plan gets about 10 milliseconds of CPU time. Almost everything envslot does takes a fraction of that. The exception is login, where the password is hashed with PBKDF2 at 100,000 iterations, the maximum Workers allows.

If logins start failing with error 1102, lower the number of iterations by adding a variable to `wrangler.toml` and deploying again:

```toml title="wrangler.toml"
[vars]
ENVSLOT_PBKDF2_ITERATIONS = "50000"
```

Existing password hashes record their own iteration count and carry on working. Only new and changed passwords use the lower value.

## Running it locally

`wrangler dev` runs the Worker on your machine against a local copy of D1, which is useful for testing changes. Copy `.dev.vars.example` to `.dev.vars` and fill in both values, then:

```sh
bun run build
bun run db:migrate:local
bun run dev
```
