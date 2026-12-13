---
title: Running with Docker
description: Run the envslot server in a single container with a SQLite database.
---

This guide will show you how to run the envslot server in Docker. The container runs the server on Bun and keeps everything in a SQLite database under `/data`, so there's no separate database to manage. You'll need Docker and a clone of the envslot repository.

## Generating the secrets

The server needs two values from you. The **master key** encrypts everything it stores, and the **setup token** lets you create the first admin. Generate both:

```sh
export ENVSLOT_MASTER_KEY=$(openssl rand -base64 32)
export ENVSLOT_SETUP_TOKEN=$(openssl rand -hex 16)
```

Before going any further, copy the master key into your password manager. If it's lost, nothing on the server can be decrypted. See [Tips & Caveats](/tips/#back-up-the-master-key-separately) for why it shouldn't live next to the database.

## Using Docker Compose

The repository includes a `docker-compose.yml`. With the two variables exported in your shell, build and start the container from the repository root:

```sh
docker compose up -d --build
```

Compose passes both variables into the container and stores data in a named volume called `envslot-data`. You can check that the server is up with:

```sh
curl http://localhost:8080/api/v1/health
```

which should print `{"ok":true}`. Then open `http://<host>:8080/setup`, enter the setup token, and create your admin account. From that point on the setup page is disabled, and you can remove `ENVSLOT_SETUP_TOKEN` if you like.

For reference, this is the compose file:

```yaml title="docker-compose.yml"
services:
  envslot:
    build:
      context: .
      dockerfile: server/Dockerfile
    image: envslot-server:latest
    container_name: envslot
    restart: unless-stopped
    ports:
      - "8080:8080"
    environment:
      ENVSLOT_MASTER_KEY: ${ENVSLOT_MASTER_KEY:-}
      ENVSLOT_SETUP_TOKEN: ${ENVSLOT_SETUP_TOKEN:-change-me-to-something-long}
      ENVSLOT_TRUST_PROXY: ${ENVSLOT_TRUST_PROXY:-0}
    volumes:
      - envslot-data:/data

volumes:
  envslot-data:
```

## Using docker run

If you'd rather not use Compose, build the image and run it directly:

```sh
docker build -f server/Dockerfile -t envslot-server:latest .
docker run -d --name envslot --restart unless-stopped \
  -p 8080:8080 \
  -e ENVSLOT_MASTER_KEY \
  -e ENVSLOT_SETUP_TOKEN \
  -v envslot-data:/data \
  envslot-server:latest
```

The `-e` flags without a value copy the variables from your current shell.

## Storing data in a host directory

The examples above use a named volume, which Docker creates with the right ownership. If you want the data in a specific directory on the host instead, keep in mind that the server runs as an unprivileged user with uid 1000. A directory Docker creates for you will be owned by root and the server won't be able to write to it.

Either give the directory to uid 1000:

```sh
mkdir -p /srv/envslot && sudo chown 1000:1000 /srv/envslot
```

or tell Docker to run the container as the directory's owner with `user:` in the compose file.

## Next steps

The server speaks plain HTTP. Before you use it anywhere other than your own network, put it behind a reverse proxy that handles TLS, as described in [Reverse proxy & TLS](/guides/reverse-proxy/). Then set up [backups](/guides/backups/).
