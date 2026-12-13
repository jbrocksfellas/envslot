---
title: Reverse proxy & TLS
description: Serve a self-hosted envslot server over HTTPS with Caddy, Traefik or nginx.
---

The self-hosted server only speaks plain HTTP. That's fine on your own machine or LAN, but anywhere else passwords and tokens would cross the network unencrypted. This guide shows how to put envslot behind a reverse proxy that handles TLS. If you're running on Cloudflare, you can skip it.

## What the proxy needs to do

envslot doesn't need much from a proxy, but a few details matter.

The server checks that requests from the web UI that change something come from the same host they're sent to, which protects against cross-site request forgery. That check uses the `Host` header, so the proxy must pass it through unchanged, or set `X-Forwarded-Host` to the public host name. If logins in the browser fail with a 403, this is almost always why.

The proxy should also set `X-Forwarded-Proto` so session cookies are marked secure, and `X-Forwarded-For` so the audit log can record real client addresses. For the latter, also set `ENVSLOT_TRUST_PROXY=1` on the server. Only do that when the proxy is the sole way to reach the server, because otherwise anyone could send their own `X-Forwarded-For` and appear to come from somewhere else.

Finally, allow request bodies of a few megabytes. Files are capped at 1 MiB but are sent base64-encoded.

## Caddy

[Caddy](https://caddyserver.com) obtains and renews certificates automatically and sets all of the headers above by default, so the whole configuration is:

```caddy title="Caddyfile"
envslot.example.com {
	reverse_proxy envslot:8080
}
```

## Traefik

With Traefik and Docker labels, add the labels to the envslot service and turn on `ENVSLOT_TRUST_PROXY`:

```yaml title="docker-compose.yml"
services:
  envslot:
    # ...the rest as in the Docker guide
    environment:
      ENVSLOT_TRUST_PROXY: "1"
    labels:
      - traefik.enable=true
      - traefik.http.routers.envslot.rule=Host(`envslot.example.com`)
      - traefik.http.routers.envslot.entrypoints=websecure
      - traefik.http.routers.envslot.tls.certresolver=letsencrypt
      - traefik.http.services.envslot.loadbalancer.server.port=8080
```

## nginx

nginx needs the headers set explicitly:

```nginx
server {
    listen 443 ssl;
    server_name envslot.example.com;
    # ssl_certificate and ssl_certificate_key go here

    client_max_body_size 4m;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

## Staying off the internet

If only you and a few collaborators use envslot, you may not need a public address at all. Running it on a private network such as Tailscale avoids exposing the login page to the world, which also sidesteps the lack of rate limiting mentioned in [Tips & Caveats](/tips/#theres-no-login-rate-limiting).
