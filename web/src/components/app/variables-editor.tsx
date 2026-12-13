import * as React from "react"
import {
  EyeIcon,
  EyeOffIcon,
  PlusIcon,
  SearchIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { newId, parse, serialize, type Line } from "@/lib/dotenv"
import { cn } from "@/lib/utils"
import { CopyButton } from "./copy-button"

type VarLine = Extract<Line, { kind: "var" }>

const cell =
  "h-8 w-full min-w-0 rounded-md border border-transparent bg-transparent px-2 font-mono text-[13px] outline-none transition-colors hover:border-input focus:border-ring focus:ring-3 focus:ring-ring/30 disabled:hover:border-transparent"

export function VariablesEditor({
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
  const [lines, setLines] = React.useState<Line[]>(() => parse(text))
  const emitted = React.useRef(text)
  const trailing = React.useRef(text === "" || text.endsWith("\n"))
  const [revealed, setRevealed] = React.useState<Set<number>>(new Set())
  const [filter, setFilter] = React.useState("")
  const [focusId, setFocusId] = React.useState<number | null>(null)

  React.useEffect(() => {
    if (text !== emitted.current) {
      emitted.current = text
      trailing.current = text === "" || text.endsWith("\n")
      setLines(parse(text))
    }
  }, [text])

  const commit = (next: Line[]) => {
    setLines(next)
    const out = serialize(next, trailing.current)
    emitted.current = out
    onChange(out)
  }

  const update = (id: number, patch: Partial<VarLine>) =>
    commit(
      lines.map((l) =>
        l.id === id && l.kind === "var" ? { ...l, ...patch } : l
      )
    )

  const remove = (id: number) => commit(lines.filter((l) => l.id !== id))

  const add = () => {
    const id = newId()
    commit([...lines, { kind: "var", id, prefix: "", key: "", value: "" }])
    setFocusId(id)
    setFilter("")
  }

  const pasteInto = (id: number, e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text")
    if (!pasted.includes("=") || readOnly) return
    const parsed = parse(pasted).filter((l): l is VarLine => l.kind === "var")
    if (!parsed.length) return
    e.preventDefault()
    const i = lines.findIndex((l) => l.id === id)
    const current = lines[i]
    const replace = current?.kind === "var" && !current.key && !current.value
    const next = [...lines]
    next.splice(replace ? i : i + 1, replace ? 1 : 0, ...parsed)
    commit(next)
  }

  const counts = new Map<string, number>()
  for (const l of lines)
    if (l.kind === "var" && l.key)
      counts.set(l.key, (counts.get(l.key) ?? 0) + 1)

  const q = filter.trim().toLowerCase()
  const vars = lines.filter((l) => l.kind === "var")
  const shown = lines.filter((l) =>
    l.kind === "var"
      ? !q || l.key.toLowerCase().includes(q)
      : !q && l.raw.trim() !== ""
  )

  const toggle = (id: number) =>
    setRevealed((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <InputGroup className="h-8 max-w-64">
          <InputGroupInput
            placeholder="Filter keys"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
        </InputGroup>
        <span className="ml-auto text-xs text-muted-foreground">
          {vars.length} variable{vars.length === 1 ? "" : "s"}
        </span>
      </div>
      <div className="grid grid-cols-[minmax(8rem,2fr)_minmax(0,3fr)_auto] items-center gap-x-2 gap-y-0.5 p-2">
        <div className="px-2 pb-1 text-xs font-medium text-muted-foreground">
          Key
        </div>
        <div className="px-2 pb-1 text-xs font-medium text-muted-foreground">
          Value
        </div>
        <div />
        {shown.map((l) => {
          if (l.kind === "other") {
            return (
              <div
                key={l.id}
                className="col-span-3 truncate px-2 py-1 font-mono text-[13px] text-muted-foreground/70"
              >
                {l.raw}
              </div>
            )
          }
          const visible = revealAll || revealed.has(l.id)
          const dup = (counts.get(l.key) ?? 0) > 1
          return (
            <React.Fragment key={l.id}>
              <div className="relative flex items-center">
                <input
                  className={cn(cell, "font-medium", dup && "text-warning")}
                  value={l.key}
                  disabled={readOnly}
                  placeholder="KEY"
                  spellCheck={false}
                  autoFocus={focusId === l.id}
                  onChange={(e) =>
                    update(l.id, { key: e.target.value.replace(/\s/g, "_") })
                  }
                  onPaste={(e) => pasteInto(l.id, e)}
                  aria-label="Key"
                />
                {dup && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <TriangleAlertIcon className="absolute right-2 size-3.5 text-warning" />
                    </TooltipTrigger>
                    <TooltipContent>
                      This key appears more than once. The last one usually
                      wins.
                    </TooltipContent>
                  </Tooltip>
                )}
              </div>
              <div className="min-w-0">
                {visible ? (
                  <input
                    className={cell}
                    value={l.value}
                    disabled={readOnly}
                    placeholder="empty"
                    spellCheck={false}
                    onChange={(e) => update(l.id, { value: e.target.value })}
                    aria-label={`Value of ${l.key}`}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => toggle(l.id)}
                    className={cn(
                      cell,
                      "flex items-center overflow-hidden text-left text-muted-foreground hover:text-foreground"
                    )}
                    aria-label={`Reveal ${l.key}`}
                  >
                    {l.value ? (
                      <span className="truncate tracking-widest">
                        {"•".repeat(Math.min(Math.max(l.value.length, 8), 24))}
                      </span>
                    ) : (
                      <span className="italic">empty</span>
                    )}
                  </button>
                )}
              </div>
              <div className="flex items-center opacity-60 transition-opacity focus-within:opacity-100 hover:opacity-100">
                {!revealAll && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => toggle(l.id)}
                    aria-label={visible ? "Hide value" : "Show value"}
                  >
                    {visible ? <EyeOffIcon /> : <EyeIcon />}
                  </Button>
                )}
                <CopyButton value={l.value} label="Copy value" />
                {!readOnly && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => remove(l.id)}
                    aria-label={`Delete ${l.key}`}
                  >
                    <Trash2Icon />
                  </Button>
                )}
              </div>
            </React.Fragment>
          )
        })}
        {shown.length === 0 && (
          <div className="col-span-3 px-2 py-8 text-center text-sm text-muted-foreground">
            {q
              ? `No keys match “${filter}”.`
              : "This file has no variables yet."}
          </div>
        )}
      </div>
      {!readOnly && (
        <div className="border-t p-2">
          <Button variant="ghost" size="sm" onClick={add}>
            <PlusIcon />
            Add variable
          </Button>
          <span className="ml-2 text-xs text-muted-foreground">
            Tip: paste KEY=value lines into a key field to add several at once.
          </span>
        </div>
      )}
    </div>
  )
}
