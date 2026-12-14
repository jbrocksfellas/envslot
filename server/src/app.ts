import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { apiRoutes, type ApiEnv } from "./api";
import { AppError, type Core } from "./core";

export interface AppOptions {
  core: (c: { env: unknown }) => Core;
  clientIp: (req: Request, env: unknown) => string;
}

export function createApp(opts: AppOptions) {
  const app = new Hono<{ Variables: ApiEnv["Variables"] }>();

  app.use("*", async (c, next) => {
    const core = opts.core(c);
    await core.ready();
    c.set("core", core);
    c.set("ip", opts.clientIp(c.req.raw, c.env));
    await next();
  });

  app.use("*", secureHeaders({ crossOriginEmbedderPolicy: false }));

  app.onError((err, c) => {
    if (err instanceof HTTPException) return err.getResponse();
    const status = err instanceof AppError ? err.status : 500;
    if (status === 500) console.error(err);
    const message = status === 500 ? "internal server error" : err.message;
    return c.json({ error: message, ...(err instanceof AppError ? err.extra : {}) }, status);
  });

  app.route("/api/v1", apiRoutes());
  app.notFound((c) => c.json({ error: "not found" }, 404));

  return app;
}
