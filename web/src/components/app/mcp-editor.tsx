import * as React from "react"
import {
  EyeIcon,
  EyeOffIcon,
  PlugIcon,
  PlusIcon,
  TerminalIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { newId } from "@/lib/dotenv"
import {
  MCP_FORMATS,
  MCP_NAME_RE,
  parseMcp,
  renderMcp,
  serializeMcp,
  type McpFormatId,
  type McpServers,
  type McpType,
} from "@/lib/mcp"
import { cn } from "@/lib/utils"
import { CopyButton, Snippet } from "./copy-button"

type Pair = { id: number; key: string; value: string }
type Row = {
  id: number
  name: string
  type: McpType
  command: string
  args: string
  env: Pair[]
  url: string
  headers: Pair[]
}

const pairs = (m?: Record<string, string>): Pair[] =>
  Object.entries(m ?? {}).map(([key, value]) => ({ id: newId(), key, value }))

const toRows = (s: McpServers): Row[] =>
  Object.entries(s).map(([name, v]) => ({
    id: newId(),
    name,
    type: v.type,
    command: v.command ?? "",
    args: (v.args ?? []).join("\n"),
    env: pairs(v.env),
    url: v.url ?? "",
    headers: pairs(v.headers),
  }))

const toMap = (ps: Pair[]) =>
  Object.fromEntries(ps.filter((p) => p.key).map((p) => [p.key, p.value]))

const toServers = (rows: Row[]): McpServers =>
  Object.fromEntries(
    rows.map((r) => [
      r.name,
      r.type === "stdio"
        ? {
            type: r.type,
            command: r.command,
            args: r.args.split("\n").filter((a) => a !== ""),
            env: toMap(r.env),
          }
        : { type: r.type, url: r.url, headers: toMap(r.headers) },
    ])
  )

function parsed(text: string): { rows: Row[] } | { error: string } {
  try {
    return { rows: toRows(parseMcp(text)) }
  } catch (e) {
    return { error: (e as Error).message }
  }
}

const cell =
  "h-8 w-full min-w-0 rounded-md border border-input bg-transparent px-2 font-mono text-[13px] outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30 disabled:opacity-70"

export function McpEditor({
  text,
  onChange,
  readOnly,
  revealAll,
}: {
  text: string
  onChange: (text: string) => void
  readOnly: boolean
  revealAll: boolean
}) {
  const [state, setState] = React.useState(() => parsed(text))
  const emitted = React.useRef(text)
  const [focusId, setFocusId] = React.useState<number | null>(null)

  React.useEffect(() => {
    if (text !== emitted.current) {
      emitted.current = text
      setState(parsed(text))
    }
  }, [text])

  if ("error" in state)
    return (
      <div className="flex items-start gap-2 p-6 text-sm text-muted-foreground">
        <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-warning" />
        <p>
          These MCP servers can't be shown as a list ({state.error}). Fix them
          in the JSON view.
        </p>
      </div>
    )
  const rows = state.rows

  const commit = (next: Row[]) => {
    setState({ rows: next })
    const out = serializeMcp(toServers(next))
    emitted.current = out
    onChange(out)
  }
  const update = (id: number, patch: Partial<Row>) =>
    commit(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  const add = (type: McpType) => {
    const id = newId()
    let name = type === "stdio" ? "server" : "remote"
    for (let i = 2; rows.some((r) => r.name === name); i++)
      name = `${type === "stdio" ? "server" : "remote"}-${i}`
    commit([
      ...rows,
      {
        id,
        name,
        type,
        command: "",
        args: "",
        env: [],
        url: "",
        headers: [],
      },
    ])
    setFocusId(id)
  }

  const counts = new Map<string, number>()
  for (const r of rows) counts.set(r.name, (counts.get(r.name) ?? 0) + 1)

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-2 text-xs text-muted-foreground">
        <span>
          {rows.length} server{rows.length === 1 ? "" : "s"}
        </span>
        <span className="ml-auto">
          <code className="font-mono">envslot pull</code> writes these for
          Claude, Codex, Antigravity and OpenCode.
        </span>
      </div>
      <div className="flex flex-col gap-3 p-3">
        {rows.map((r) => {
          const problem = !MCP_NAME_RE.test(r.name)
            ? "Use only letters, digits, _ and -"
            : (counts.get(r.name) ?? 0) > 1
              ? "Two servers have this name"
              : null
          return (
            <div key={r.id} className="rounded-lg border bg-background/40">
              <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
                {r.type === "stdio" ? (
                  <TerminalIcon className="size-4 shrink-0 text-muted-foreground" />
                ) : (
                  <PlugIcon className="size-4 shrink-0 text-muted-foreground" />
                )}
                <input
                  className={cn(
                    cell,
                    "w-56 flex-none border-transparent font-medium hover:border-input",
                    problem && "text-warning"
                  )}
                  value={r.name}
                  disabled={readOnly}
                  autoFocus={focusId === r.id}
                  spellCheck={false}
                  onChange={(e) =>
                    update(r.id, { name: e.target.value.replace(/\s/g, "-") })
                  }
                  aria-label="Server name"
                />
                {problem && (
                  <span className="text-xs text-warning">{problem}</span>
                )}
                <div className="ml-auto flex items-center gap-1">
                  <Select
                    value={r.type}
                    disabled={readOnly}
                    onValueChange={(v) => update(r.id, { type: v as McpType })}
                  >
                    <SelectTrigger size="sm" className="w-40">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper" align="end">
                      <SelectItem value="stdio">Local command</SelectItem>
                      <SelectItem value="http">HTTP</SelectItem>
                      <SelectItem value="sse">SSE (legacy)</SelectItem>
                    </SelectContent>
                  </Select>
                  {!readOnly && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => commit(rows.filter((x) => x.id !== r.id))}
                      aria-label={`Delete ${r.name}`}
                    >
                      <Trash2Icon />
                    </Button>
                  )}
                </div>
              </div>
              <div className="grid gap-3 p-3 sm:grid-cols-[7rem_minmax(0,1fr)] sm:items-start">
                {r.type === "stdio" ? (
                  <>
                    <Label>Command</Label>
                    <input
                      className={cell}
                      value={r.command}
                      disabled={readOnly}
                      placeholder="npx"
                      spellCheck={false}
                      onChange={(e) =>
                        update(r.id, { command: e.target.value })
                      }
                      aria-label="Command"
                    />
                    <Label>Arguments</Label>
                    <textarea
                      className={cn(cell, "h-auto min-h-16 py-1.5")}
                      rows={Math.max(2, r.args.split("\n").length)}
                      value={r.args}
                      disabled={readOnly}
                      placeholder={"-y\n@playwright/mcp@latest"}
                      spellCheck={false}
                      onChange={(e) => update(r.id, { args: e.target.value })}
                      aria-label="Arguments, one per line"
                    />
                    <Label>Environment</Label>
                    <Pairs
                      pairs={r.env}
                      onChange={(env) => update(r.id, { env })}
                      readOnly={readOnly}
                      revealAll={revealAll}
                      noun="variable"
                    />
                  </>
                ) : (
                  <>
                    <Label>URL</Label>
                    <input
                      className={cell}
                      value={r.url}
                      disabled={readOnly}
                      placeholder="https://example.com/mcp"
                      spellCheck={false}
                      onChange={(e) => update(r.id, { url: e.target.value })}
                      aria-label="URL"
                    />
                    <Label>Headers</Label>
                    <Pairs
                      pairs={r.headers}
                      onChange={(headers) => update(r.id, { headers })}
                      readOnly={readOnly}
                      revealAll={revealAll}
                      noun="header"
                    />
                  </>
                )}
                {r.type === "sse" && (
                  <p className="text-xs text-muted-foreground sm:col-start-2">
                    Only Claude Code supports SSE servers. The other tools leave
                    this one out.
                  </p>
                )}
              </div>
            </div>
          )
        })}
        {rows.length === 0 && (
          <div className="px-2 py-8 text-center text-sm text-muted-foreground">
            No MCP servers yet.
          </div>
        )}
      </div>
      {!readOnly && (
        <div className="flex gap-1 border-t p-2">
          <Button variant="ghost" size="sm" onClick={() => add("stdio")}>
            <PlusIcon />
            Local command
          </Button>
          <Button variant="ghost" size="sm" onClick={() => add("http")}>
            <PlusIcon />
            Remote server
          </Button>
        </div>
      )}
    </div>
  )
}

function Label({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-xs font-medium text-muted-foreground sm:pt-2">
      {children}
    </div>
  )
}

function Pairs({
  pairs: list,
  onChange,
  readOnly,
  revealAll,
  noun,
}: {
  pairs: Pair[]
  onChange: (p: Pair[]) => void
  readOnly: boolean
  revealAll: boolean
  noun: string
}) {
  const [revealed, setRevealed] = React.useState<Set<number>>(new Set())
  const toggle = (id: number) =>
    setRevealed((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const update = (id: number, patch: Partial<Pair>) =>
    onChange(list.map((p) => (p.id === id ? { ...p, ...patch } : p)))

  return (
    <div className="flex flex-col gap-1">
      {list.map((p) => {
        const visible = revealAll || revealed.has(p.id)
        return (
          <div
            key={p.id}
            className="grid grid-cols-[minmax(6rem,2fr)_minmax(0,3fr)_auto] items-center gap-1.5"
          >
            <input
              className={cn(cell, "font-medium")}
              value={p.key}
              disabled={readOnly}
              placeholder="NAME"
              spellCheck={false}
              onChange={(e) => update(p.id, { key: e.target.value.trim() })}
              aria-label={`${noun} name`}
            />
            {visible ? (
              <input
                className={cell}
                value={p.value}
                disabled={readOnly}
                placeholder="value"
                spellCheck={false}
                onChange={(e) => update(p.id, { value: e.target.value })}
                aria-label={`Value of ${p.key}`}
              />
            ) : (
              <button
                type="button"
                onClick={() => toggle(p.id)}
                className={cn(
                  cell,
                  "flex items-center overflow-hidden text-left text-muted-foreground hover:text-foreground"
                )}
                aria-label={`Reveal ${p.key}`}
              >
                {p.value ? (
                  <span className="truncate tracking-widest">
                    {"•".repeat(Math.min(Math.max(p.value.length, 8), 24))}
                  </span>
                ) : (
                  <span className="italic">empty</span>
                )}
              </button>
            )}
            <div className="flex items-center">
              {!revealAll && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => toggle(p.id)}
                  aria-label={visible ? "Hide value" : "Show value"}
                >
                  {visible ? <EyeOffIcon /> : <EyeIcon />}
                </Button>
              )}
              <CopyButton value={p.value} label="Copy value" />
              {!readOnly && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => onChange(list.filter((x) => x.id !== p.id))}
                  aria-label={`Delete ${p.key}`}
                >
                  <Trash2Icon />
                </Button>
              )}
            </div>
          </div>
        )
      })}
      {!readOnly && (
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          onClick={() =>
            onChange([...list, { id: newId(), key: "", value: "" }])
          }
        >
          <PlusIcon />
          Add {noun}
        </Button>
      )}
      {readOnly && list.length === 0 && (
        <span className="pt-1.5 text-xs text-muted-foreground">None</span>
      )}
    </div>
  )
}

export function McpFormats({
  text,
  name,
  revealAll,
}: {
  text: string
  name: string
  revealAll: boolean
}) {
  const [format, setFormat] = React.useState<McpFormatId>("claude")
  let servers: McpServers
  try {
    servers = parseMcp(text)
  } catch (e) {
    return (
      <p className="p-6 text-sm text-muted-foreground">
        Fix the JSON first: {(e as Error).message}
      </p>
    )
  }
  const info = MCP_FORMATS.find((f) => f.id === format)!
  const { text: out, skipped } = renderMcp(format, servers)
  const toml = [
    "[mcp]",
    `tools = [${MCP_FORMATS.map((f) => `"${f.id}"`).join(", ")}]`,
  ].join("\n")

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex flex-col gap-2">
        <p className="text-sm text-muted-foreground">
          Run <code className="font-mono text-foreground">envslot mcp</code> in
          your repo to pick the tools, or add this to its envslot.toml, then run{" "}
          <code className="font-mono text-foreground">envslot pull</code>. Each
          tool's project config is written in its format:{" "}
          {MCP_FORMATS.map((f) => f.path).join(", ")}. In Codex and OpenCode
          configs only the MCP section is replaced.
        </p>
        {name !== "mcp" && (
          <p className="text-sm text-destructive">
            The CLI only writes the MCP servers file named mcp. Rename this one
            to mcp to use it.
          </p>
        )}
        <Snippet>{toml}</Snippet>
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Tabs
            value={format}
            onValueChange={(v) => setFormat(v as McpFormatId)}
          >
            <TabsList>
              {MCP_FORMATS.map((f) => (
                <TabsTrigger key={f.id} value={f.id}>
                  {f.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <span className="font-mono text-xs text-muted-foreground">
            {info.path}
          </span>
          <CopyButton
            value={out}
            label={`Copy ${info.label} config`}
            variant="outline"
            className="ml-auto"
          />
        </div>
        {skipped.length > 0 && (
          <p className="text-xs text-warning">
            Left out: {skipped.join(", ")} ({info.label} doesn't support SSE
            servers).
          </p>
        )}
        <div className="relative overflow-hidden rounded-lg border bg-muted/50">
          <pre className="max-h-[28rem] overflow-auto p-3 font-mono text-[13px] leading-relaxed">
            {out || "# no servers"}
          </pre>
          {!revealAll && (
            <div className="absolute inset-0 flex items-center justify-center bg-card/60 text-sm text-muted-foreground backdrop-blur-md">
              Use the eye button to show values
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
