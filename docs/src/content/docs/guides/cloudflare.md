---
title: Running on Cloudflare
description: Deploy envslot to Cloudflare Workers with a D1 database, on the free plan.
---

envslot's server runs unmodified on Cloudflare Workers, using D1 (Cloudflare's SQLite service) as its database. For a person or a small team it fits comfortably within the free plan, and there's no machine to look after. You'll need a Cloudflare account and Bun or Node.js installed.

## Creating the database

Install the dependencies for the server and the web UI, then log in to Cloudflare from the `server` directory:

```sh
cd server
bun install
bun install --cwd ../web
npx wrangler login
```

Then create a D1 database:

```sh
npx wrangler d1 create envslot
```

Wrangler prints a `database_id`. Copy it into `wrangler.toml` in place of the placeholder:

```toml title="server/wrangler.toml"
[[d1_databases]]
binding = "DB"
database_name = "envslot"
database_id = "REPLACE_WITH_YOUR_D1_DATABASE_ID"
migrations_dir = "migrations"
```

Next, create the tables:

```sh
npx wrangler d1 migrations apply envslot --remote
```

## Setting the secrets

Generate a master key and save a copy in your password manager before doing anything else:

```sh
openssl rand -base64 32
```

Then store it, along with a setup token of your choosing, as Worker secrets. Wrangler prompts for each value:

```sh
npx wrangler secret put ENVSLOT_MASTER_KEY
npx wrangler secret put ENVSLOT_SETUP_TOKEN
```

## Deploying

```sh
bun run cf:deploy
```

This builds the web UI into `public/` and then runs `wrangler deploy`, which uploads the Worker and the UI together. The UI is served as Workers static assets, which don't count toward the free plan's request limit.

Wrangler prints the Worker's URL, which looks like `https://envslot.<your-subdomain>.workers.dev`. Open `/setup` on it and create your admin account.

To use your own domain instead of `workers.dev`, add it under **Settings**, then **Domains & Routes**, on the Worker's page in the Cloudflare dashboard.

## Free plan limits

The free plan allows 100,000 requests a day and 5 GB of D1 storage. A `pull` or `push` is one or two requests, and each file version takes up roughly its own size, so neither limit is likely to matter.

### Login and the CPU limit

Each request on the free plan gets about 10 milliseconds of CPU time. Almost everything envslot does takes a fraction of that. The exception is login, where the password is hashed with PBKDF2 at 100,000 iterations, the maximum Workers allows.

If logins start failing with error 1102, lower the number of iterations by adding a variable to `wrangler.toml` and deploying again:

```toml title="server/wrangler.toml"
[vars]
ENVSLOT_PBKDF2_ITERATIONS = "50000"
```

Existing password hashes record their own iteration count and carry on working. Only new and changed passwords use the lower value.

## Updating

When you pull a new version of envslot, apply any new migrations before deploying the code that depends on them:

```sh
npx wrangler d1 migrations apply envslot --remote
bun run cf:deploy
```

## Running it locally

`wrangler dev` runs the Worker on your machine against a local copy of D1, which is useful for testing changes. Copy `.dev.vars.example` to `.dev.vars` and fill in a master key, then:

```sh
npx wrangler d1 migrations apply envslot --local
npx wrangler dev
```
