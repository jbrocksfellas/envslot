#!/usr/bin/env node
"use strict";

const { spawnSync } = require("node:child_process");

const platforms = {
  "linux-x64": "@envslot/linux-x64",
  "linux-arm64": "@envslot/linux-arm64",
  "darwin-x64": "@envslot/darwin-x64",
  "darwin-arm64": "@envslot/darwin-arm64",
  "win32-x64": "@envslot/win32-x64",
  "win32-arm64": "@envslot/win32-arm64",
};

const key = `${process.platform}-${process.arch}`;
const pkg = platforms[key];
if (!pkg) {
  console.error(`envslot: no build for ${key}. Supported: ${Object.keys(platforms).join(", ")}.`);
  process.exit(1);
}

let binary;
try {
  binary = require.resolve(`${pkg}/bin/envslot${process.platform === "win32" ? ".exe" : ""}`);
} catch {
  console.error(
    `envslot: ${pkg} isn't installed. It's an optional dependency of envslot, so it was probably skipped ` +
      `(--omit=optional, or a lockfile made on another OS). Reinstall with: npm i -g envslot`,
  );
  process.exit(1);
}

const r = spawnSync(binary, process.argv.slice(2), { stdio: "inherit" });
if (r.error) {
  console.error(`envslot: ${r.error.message}`);
  process.exit(1);
}
if (r.signal) {
  process.kill(process.pid, r.signal);
}
process.exit(r.status ?? 1);
