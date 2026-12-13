/** @jsxImportSource hono/jsx */
import type { Child, FC } from "hono/jsx";
import type { Actor } from "../core";

export const fmtTime = (ms: number | null | undefined) =>
  ms ? new Date(ms).toISOString().replace("T", " ").slice(0, 16) + " UTC" : "never";

export const fmtSize = (n: number | null | undefined) =>
  n === null || n === undefined ? "" : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;

export const qs = (params: Record<string, string | number | undefined>) =>
  "?" +
  Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join("&");

export const Flash: FC<{ msg?: string; err?: string }> = ({ msg, err }) => (
  <>
    {msg && <p class="flash ok">{msg}</p>}
    {err && <p class="flash err">{err}</p>}
  </>
);

export const Badge: FC<{ kind?: string; children: Child }> = ({ kind = "", children }) => <span class={`badge ${kind}`}>{children}</span>;

export const Layout: FC<{ title: string; actor?: Actor | null; msg?: string; err?: string; crumbs?: [string, string][]; children: Child }> = ({
  title,
  actor,
  msg,
  err,
  crumbs,
  children,
}) => (
  <html lang="en" data-theme="dark">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <meta name="htmx-config" content='{"selfRequestsOnly":true,"allowScriptTags":false}' />
      <title>{title} · envslot</title>
      <link rel="stylesheet" href="/static/pico.min.css" />
      <link rel="stylesheet" href="/static/app.css" />
      <script src="/static/htmx.min.js" defer></script>
    </head>
    <body>
      <header class="container">
        <nav>
          <ul>
            <li>
              <a href="/" class="brand">
                <strong>envslot</strong>
              </a>
            </li>
          </ul>
          {actor && (
            <ul>
              <li>
                <a href="/">Projects</a>
              </li>
              {!!actor.user.is_admin && (
                <>
                  <li>
                    <a href="/admin/users">Users</a>
                  </li>
                  <li>
                    <a href="/admin/grants">Access</a>
                  </li>
                  <li>
                    <a href="/admin/audit">Audit</a>
                  </li>
                </>
              )}
              <li>
                <a href="/tokens">Tokens</a>
              </li>
              <li>
                <a href="/account">{actor.user.username}</a>
              </li>
              <li>
                <form method="post" action="/logout" class="inline">
                  <button type="submit" class="outline secondary small">
                    Log out
                  </button>
                </form>
              </li>
            </ul>
          )}
        </nav>
      </header>
      <main class="container">
        {crumbs && crumbs.length > 0 && (
          <nav aria-label="breadcrumb">
            <ul>
              {crumbs.map(([label, href]) => (
                <li>{href ? <a href={href}>{label}</a> : label}</li>
              ))}
            </ul>
          </nav>
        )}
        <Flash msg={msg} err={err} />
        {children}
      </main>
    </body>
  </html>
);
