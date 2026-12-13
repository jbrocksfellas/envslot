import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { apiRoutes, type ApiEnv } from "./api";
import { AppError, type Core } from "./core";
import { webRoutes } from "./web/routes";
import { errorPage } from "./web/error";

export interface AppOptions {
  core: (c: { env: unknown }) => Core;
  clientIp: (req: Request, env: unknown) => string;
}

export function createApp(opts: AppOptions) {
  const app = new Hono<{ Variables: ApiEnv["Variables"] }>();

  app.use("*", async (c, next) => {
    c.set("core", opts.core(c));
    c.set("ip", opts.clientIp(c.req.raw, c.env));
    await next();
  });

  app.use("*", secureHeaders({ crossOriginEmbedderPolicy: false, contentSecurityPolicy: undefined }));

  app.onError((err, c) => {
    if (err instanceof HTTPException) return err.getResponse();
    const status = err instanceof AppError ? err.status : 500;
    if (status === 500) console.error(err);
    const message = status === 500 ? "internal server error" : err.message;
    if (c.req.path.startsWith("/api/")) {
      return c.json({ error: message, ...(err instanceof AppError ? err.extra : {}) }, status);
    }
    return c.html(errorPage(status, message), status);
  });

  app.route("/api/v1", apiRoutes());

  app.use(
    "*",
    csrf({
      origin: (origin, c) => {
        const host = c.req.header("x-forwarded-host") ?? c.req.header("host");
        try {
          return new URL(origin).host === host;
        } catch {
          return false;
        }
      },
    }),
  );
  app.route("/", webRoutes());

  return app;
}
