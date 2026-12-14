---
title: Running with Docker
description: Run the envslot server in a single container with a SQLite database.
---

This guide will show you how to run the envslot server in Docker, on any machine with Docker installed. The official image is `ghcr.io/jbrocksfellas/envslot`. It runs the server on Bun and keeps everything in a SQLite database under `/data`, so there's no separate database to manage. Images are published for `linux/amd64` and `linux/arm64`, tagged `latest` and with each release's version.

## Generating the secrets

The server needs two values from you. The **master key** encrypts everything it stores, and the **setup token** lets you create the first admin. Generate both:

```sh
export ENVSLOT_MASTER_KEY=$(openssl rand -base64 32)
export ENVSLOT_SETUP_TOKEN=$(openssl rand -hex 16)
```

Before going any further, copy the master key into your password manager. If it's lost, nothing on the server can be decrypted. See [Tips & Caveats](/tips/#back-up-the-master-key-separately) for why it shouldn't live next to the database.

## Using Docker Compose

Download the compose file into an empty directory:

```sh
mkdir envslot && cd envslot
curl -fsSLO https://raw.githubusercontent.com/jbrocksfellas/envslot/main/docker-compose.yml
```

With the two variables exported in your shell, start the container:

```sh
docker compose up -d
```

Compose passes both variables into the container and stores data in a named volume called `envslot-data`. You can check that the server is up with:

```sh
curl http://localhost:8080/api/v1/health
```

which should print `{"ok":true,...}`. Then open `http://<host>:8080/setup`, enter the setup token, and create your admin account. From that point on the setup page is disabled, and you can remove `ENVSLOT_SETUP_TOKEN` if you like.

For reference, this is the compose file:

```yaml title="docker-compose.yml"
services:
  envslot:
    image: ghcr.io/jbrocksfellas/envslot:latest
    container_name: envslot
    restart: unless-stopped
    ports:
      - "8080:8080"
    environment:
      ENVSLOT_MASTER_KEY: ${ENVSLOT_MASTER_KEY:-}
      ENVSLOT_SETUP_TOKEN: ${ENVSLOT_SETUP_TOKEN:-}
      ENVSLOT_TRUST_PROXY: ${ENVSLOT_TRUST_PROXY:-0}
    volumes:
      - envslot-data:/data

volumes:
  envslot-data:
```

To pin a release instead of following `latest`, replace the tag with a version such as `0.1.0`.

## Using docker run

If you'd rather not use Compose:

```sh
docker run -d --name envslot --restart unless-stopped \
  -p 8080:8080 \
  -e ENVSLOT_MASTER_KEY \
  -e ENVSLOT_SETUP_TOKEN \
  -v envslot-data:/data \
  ghcr.io/jbrocksfellas/envslot:latest
```

The `-e` flags without a value copy the variables from your current shell.

## Updating

Pull the new image and recreate the container. Database migrations run on start.

```sh
docker compose pull && docker compose up -d
```

## Storing data in a host directory

To keep the data in a specific directory on the host, mount it to `/data`:

```yaml
    volumes:
      - /srv/envslot:/data
```

The container starts as root, makes sure `/data` is writable, and then runs the server as an unprivileged user with uid 1000. If you'd rather it never starts as root, give the directory to that uid and set `user:` yourself:

```sh
mkdir -p /srv/envslot && sudo chown 1000:1000 /srv/envslot
```

```yaml
    user: "1000:1000"
```

## Building the image yourself

From a clone of the repository:

```sh
docker build -f server/Dockerfile -t envslot:latest .
```

Then use `envslot:latest` in place of the official image.

## Next steps

The server speaks plain HTTP. Before you use it anywhere other than your own network, put it behind a reverse proxy that handles TLS, as described in [Reverse proxy & TLS](/guides/reverse-proxy/). Then set up [backups](/guides/backups/).
