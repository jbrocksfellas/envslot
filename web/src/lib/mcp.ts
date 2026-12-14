export type McpType = "stdio" | "http" | "sse"

export interface McpServer {
  type: McpType
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
}

export type McpServers = Record<string, McpServer>

export const MCP_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

const strings = (v: unknown, what: string): Record<string, string> => {
  if (v === undefined) return {}
  if (!isObject(v) || Object.values(v).some((x) => typeof x !== "string"))
    throw new Error(`${what} must be an object of strings`)
  return v as Record<string, string>
}

export function parseMcp(text: string): McpServers {
  const doc: unknown = JSON.parse(text)
  if (!isObject(doc) || !isObject(doc.servers))
    throw new Error('expected {"servers": {...}}')
  return doc.servers as McpServers
}

const sorted = (m: Record<string, string> | undefined) => {
  const keys = Object.keys(m ?? {}).sort()
  return keys.length
    ? Object.fromEntries(keys.map((k) => [k, m![k]!]))
    : undefined
}

function clean(s: McpServer): McpServer {
  return s.type === "stdio"
    ? {
        type: "stdio",
        command: s.command ?? "",
        args: s.args?.length ? s.args : undefined,
        env: sorted(s.env),
      }
    : { type: s.type, url: s.url ?? "", headers: sorted(s.headers) }
}

export function serializeMcp(servers: McpServers) {
  const out: McpServers = {}
  for (const name of Object.keys(servers).sort())
    out[name] = clean(servers[name]!)
  return JSON.stringify({ servers: out }, null, 2) + "\n"
}

/** Reads servers from envslot's own format, or from .mcp.json, mcp_config.json or opencode.json. */
export function importMcp(text: string): McpServers {
  if (!text.trim()) return {}
  let doc: unknown
  try {
    doc = JSON.parse(text)
  } catch {
    throw new Error(
      "Paste JSON from .mcp.json, mcp_config.json or opencode.json. For Codex TOML, use `envslot mcp import`."
    )
  }
  if (!isObject(doc)) throw new Error("Expected a JSON object")
  const out: McpServers = {}
  const entries = (v: unknown) =>
    isObject(v) ? Object.entries(v).filter(([, s]) => isObject(s)) : []
  if (isObject(doc.servers) && !doc.mcpServers) {
    for (const [n, s] of entries(doc.servers)) out[n] = clean(s as McpServer)
  } else if (isObject(doc.mcpServers)) {
    for (const [n, raw] of entries(doc.mcpServers)) {
      const s = raw as Record<string, unknown>
      const url = (s.url ?? s.serverUrl) as string | undefined
      if (typeof s.command === "string")
        out[n] = {
          type: "stdio",
          command: s.command,
          args: s.args as string[] | undefined,
          env: strings(s.env, `${n}: env`),
        }
      else
        out[n] = {
          type: s.type === "sse" ? "sse" : "http",
          url,
          headers: strings(s.headers, `${n}: headers`),
        }
    }
  } else if (isObject(doc.mcp)) {
    for (const [n, raw] of entries(doc.mcp)) {
      const s = raw as Record<string, unknown>
      if (s.type === "local") {
        const [command, ...args] = (s.command as string[] | undefined) ?? []
        out[n] = {
          type: "stdio",
          command,
          args,
          env: strings(s.environment, `${n}: environment`),
        }
      } else
        out[n] = {
          type: "http",
          url: s.url as string,
          headers: strings(s.headers, `${n}: headers`),
        }
    }
  } else {
    throw new Error("No mcpServers, mcp or servers key found")
  }
  for (const [n, s] of Object.entries(out)) out[n] = clean(s)
  return out
}

export type McpFormatId = "claude" | "codex" | "antigravity" | "opencode"

export const MCP_FORMATS: {
  id: McpFormatId
  label: string
  path: string
  sse: boolean
}[] = [
  { id: "claude", label: "Claude Code", path: ".mcp.json", sse: true },
  { id: "codex", label: "Codex", path: ".codex/config.toml", sse: false },
  {
    id: "antigravity",
    label: "Antigravity",
    path: ".agents/mcp_config.json",
    sse: false,
  },
  { id: "opencode", label: "OpenCode", path: "opencode.json", sse: false },
]

const tomlKey = (k: string) => (/^[A-Za-z0-9_-]+$/.test(k) ? k : tomlStr(k))
const tomlStr = (s: string) =>
  '"' +
  s.replace(/[\\"\u0000-\u001f\u007f]/g, (c) => {
    if (c === "\\") return "\\\\"
    if (c === '"') return '\\"'
    if (c === "\n") return "\\n"
    if (c === "\t") return "\\t"
    if (c === "\r") return "\\r"
    return "\\u" + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")
  }) +
  '"'

function codexToml(servers: McpServers) {
  const blocks = Object.entries(servers).map(([n, s]) => {
    const lines = [`[mcp_servers.${tomlKey(n)}]`]
    const table = (name: string, m?: Record<string, string>) => {
      if (!m || !Object.keys(m).length) return
      lines.push("", `[mcp_servers.${tomlKey(n)}.${name}]`)
      for (const [k, v] of Object.entries(m))
        lines.push(`${tomlKey(k)} = ${tomlStr(v)}`)
    }
    if (s.type === "stdio") {
      lines.push(`command = ${tomlStr(s.command ?? "")}`)
      if (s.args?.length)
        lines.push(`args = [${s.args.map(tomlStr).join(", ")}]`)
      table("env", s.env)
    } else {
      lines.push(`url = ${tomlStr(s.url ?? "")}`)
      table("http_headers", s.headers)
    }
    return lines.join("\n")
  })
  return blocks.join("\n\n") + (blocks.length ? "\n" : "")
}

export function renderMcp(format: McpFormatId, all: McpServers) {
  const info = MCP_FORMATS.find((f) => f.id === format)!
  const servers: McpServers = {}
  const skipped: string[] = []
  for (const name of Object.keys(all).sort()) {
    const s = clean(all[name]!)
    if (s.type === "sse" && !info.sse) skipped.push(name)
    else servers[name] = s
  }
  const json = (key: string, map: (s: McpServer) => unknown, extra = {}) =>
    JSON.stringify(
      {
        ...extra,
        [key]: Object.fromEntries(
          Object.entries(servers).map(([n, s]) => [n, map(s)])
        ),
      },
      null,
      2
    ) + "\n"
  let text: string
  switch (format) {
    case "claude":
      text = json("mcpServers", (s) =>
        s.type === "stdio"
          ? { command: s.command, args: s.args, env: s.env }
          : { type: s.type, url: s.url, headers: s.headers }
      )
      break
    case "antigravity":
      text = json("mcpServers", (s) =>
        s.type === "stdio"
          ? { command: s.command, args: s.args, env: s.env }
          : { serverUrl: s.url, headers: s.headers }
      )
      break
    case "opencode":
      text = json(
        "mcp",
        (s) =>
          s.type === "stdio"
            ? {
                type: "local",
                command: [s.command, ...(s.args ?? [])],
                environment: s.env,
              }
            : { type: "remote", url: s.url, headers: s.headers },
        { $schema: "https://opencode.ai/config.json" }
      )
      break
    case "codex":
      text = codexToml(servers)
      break
  }
  return { text, skipped }
}
