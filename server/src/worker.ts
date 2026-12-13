import type { D1Database } from "@cloudflare/workers-types";
import { createApp } from "./app";
import { Core } from "./core";
import { Keyring, isValidMasterKey } from "./crypto";
import { d1 } from "./db-d1";

interface Env {
  DB: D1Database;
  ENVSLOT_MASTER_KEY: string;
  ENVSLOT_SETUP_TOKEN?: string;
  ENVSLOT_PBKDF2_ITERATIONS?: string;
}

let cached: { env: Env; core: Core } | null = null;

const app = createApp({
  core: ({ env }) => {
    const e = env as Env;
    if (cached?.env === e) return cached.core;
    if (!isValidMasterKey(e.ENVSLOT_MASTER_KEY)) {
      throw new Error("ENVSLOT_MASTER_KEY secret is missing or not 32 bytes of base64 (wrangler secret put ENVSLOT_MASTER_KEY)");
    }
    const core = new Core(d1(e.DB), new Keyring(e.ENVSLOT_MASTER_KEY), {
      setupToken: e.ENVSLOT_SETUP_TOKEN,
      pbkdf2Iterations: e.ENVSLOT_PBKDF2_ITERATIONS ? Number(e.ENVSLOT_PBKDF2_ITERATIONS) : undefined,
    });
    cached = { env: e, core };
    return core;
  },
  clientIp: (req) => req.headers.get("cf-connecting-ip") ?? "",
});

export default app;
