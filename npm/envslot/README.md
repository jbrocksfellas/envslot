# envslot

Keep your `.env` files and other git-ignored secrets on your own envslot server, and pull them into any checkout with one command.

```sh
npm i -g envslot      # or run it once with: npx envslot
envslot login https://envslot.example.com
envslot init          # pick the files to sync in this repo
envslot pull          # get them on another machine
```

This package installs the envslot CLI for Linux, macOS and Windows (x64 and arm64). The right binary comes from one of the `@envslot/*` packages, chosen by npm for your machine.

The server runs on Cloudflare (D1), Docker or any host with Bun.

MIT licensed.
