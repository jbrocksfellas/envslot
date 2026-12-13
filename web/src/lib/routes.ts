const enc = (s: string) => s.split("/").map(encodeURIComponent).join("/")

export const projectUrl = (path: string) => `/p/${enc(path)}`
export const envUrl = (path: string, env: string) =>
  `/p/${enc(path)}/-/env/${encodeURIComponent(env)}`
export const fileUrl = (path: string, env: string, name: string) =>
  `${envUrl(path, env)}/${enc(name)}`
export const projectTabUrl = (path: string, tab: "access" | "settings") =>
  `/p/${enc(path)}/-/${tab}`
export const groupUrl = (slug: string) => `/g/${encodeURIComponent(slug)}`

export type ProjectRoute =
  | { path: string; view: "overview" }
  | { path: string; view: "env"; env: string }
  | { path: string; view: "file"; env: string; file: string }
  | { path: string; view: "access" | "settings" }

export function parseProjectRoute(rest: string): ProjectRoute | null {
  const [left, right] = rest.split("/-/", 2) as [string, string | undefined]
  const path = left.split("/").filter(Boolean).map(decodeURIComponent).join("/")
  if (!path) return null
  if (right === undefined || right === "") return { path, view: "overview" }
  const parts = right.split("/").filter(Boolean).map(decodeURIComponent)
  if (parts[0] === "access" || parts[0] === "settings")
    return { path, view: parts[0] }
  if (parts[0] === "env" && parts[1]) {
    if (parts.length > 2)
      return {
        path,
        view: "file",
        env: parts[1],
        file: parts.slice(2).join("/"),
      }
    return { path, view: "env", env: parts[1] }
  }
  return null
}

export function safeNext(next: string | null | undefined) {
  return next && /^\/(?![/\\])/.test(next) ? next : "/"
}
