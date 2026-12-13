import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import {
  ArrowLeftIcon,
  CodeIcon,
  DownloadIcon,
  EllipsisIcon,
  EyeIcon,
  EyeOffIcon,
  GitCompareArrowsIcon,
  LayersIcon,
  ListIcon,
  PlugIcon,
  RotateCcwIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"
import { toast } from "sonner"
import { Link, useLocation } from "wouter"
import { UserAvatar } from "@/components/app/avatars"
import { ProtectedBadge } from "@/components/app/badges"
import type { EditorLanguage } from "@/components/app/code-editor"
import { ConfirmDialog } from "@/components/app/confirm"
import { CopyButton } from "@/components/app/copy-button"
import { DiffView } from "@/components/app/diff-view"
import { McpEditor, McpFormats } from "@/components/app/mcp-editor"
import { ErrorState } from "@/components/app/states"
import { VariablesEditor } from "@/components/app/variables-editor"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Kbd } from "@/components/ui/kbd"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  ApiError,
  api,
  decodeContent,
  encodeContent,
  errorMessage,
  isStatus,
} from "@/lib/api"
import { looksLikeDotenv } from "@/lib/dotenv"
import { fileSize, fullDate, timeAgo } from "@/lib/format"
import { useAction } from "@/lib/mutate"
import { keys, useFile, useHistory } from "@/lib/queries"
import { envUrl } from "@/lib/routes"
import type { Env, FileVersion, Project } from "@/lib/types"
import { cn } from "@/lib/utils"
import { canWrite, downloadBytes, fileIcon } from "./project-env"

const CodeEditor = React.lazy(() => import("@/components/app/code-editor"))

function languageFor(
  name: string,
  dotenv: boolean,
  mcp: boolean
): EditorLanguage {
  if (mcp || /\.json$/i.test(name)) return "json"
  return dotenv ? "env" : "text"
}

type Base = { version: number; text: string }

export function FileView({
  project,
  env,
  name,
}: {
  project: Project
  env: Env
  name: string
}) {
  const qc = useQueryClient()
  const [, navigate] = useLocation()
  const file = useFile(project.path, env.slug, name)
  const history = useHistory(project.path, env.slug, name)
  const writable = canWrite(env.role)

  const [base, setBase] = React.useState<Base | null>(null)
  const [draft, setDraft] = React.useState("")
  const [mode, setMode] = React.useState<"vars" | "raw" | "formats">("vars")
  const [dotenv, setDotenv] = React.useState(false)
  const [reveal, setReveal] = React.useState(false)
  const [message, setMessage] = React.useState("")
  const [compare, setCompare] = React.useState<number | null>(null)
  const [conflict, setConflict] = React.useState<number | null>(null)
  const [confirmDelete, setConfirmDelete] = React.useState(false)
  const [saving, setSaving] = React.useState(false)

  const decoded = React.useMemo(
    () => (file.data ? decodeContent(file.data.content) : null),
    [file.data]
  )
  const dirty = !!base && draft !== base.text
  const mcp = file.data?.kind === "mcp"

  React.useEffect(() => {
    if (!file.data || !decoded || decoded.text === null) return
    if (base && dirty) return
    if (
      base &&
      base.version === file.data.version &&
      base.text === decoded.text
    )
      return
    const isMcp = file.data.kind === "mcp"
    const isEnv = !isMcp && looksLikeDotenv(name, decoded.text)
    if (!base) {
      setDotenv(isEnv)
      setMode(isEnv || isMcp ? "vars" : "raw")
    }
    setBase({ version: file.data.version, text: decoded.text })
    setDraft(decoded.text)
  }, [file.data, decoded, base, dirty, name])

  React.useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])

  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({
        queryKey: keys.file(project.path, env.slug, name),
      }),
      qc.invalidateQueries({
        queryKey: keys.history(project.path, env.slug, name),
      }),
      qc.invalidateQueries({ queryKey: keys.files(project.path, env.slug) }),
    ])

  const save = React.useCallback(
    async (force = false) => {
      if (!base) return
      setSaving(true)
      try {
        const res = await api<{ version: number; unchanged: boolean }>(
          "PUT",
          "/file",
          {
            query: { project: project.path, env: env.slug, name },
            body: {
              content: encodeContent(draft),
              base_version: force ? null : base.version,
              message: message.trim() || "edited in the web UI",
            },
          }
        )
        setBase({ version: res.version, text: draft })
        setMessage("")
        setConflict(null)
        toast.success(
          res.unchanged ? "No changes to save" : `Saved as v${res.version}`
        )
        await refresh()
      } catch (err) {
        if (isStatus(err, 409))
          setConflict(Number((err as ApiError).extra.current_version) || null)
        else toast.error(errorMessage(err))
      } finally {
        setSaving(false)
      }
    },
    [base, draft, message, project.path, env.slug, name]
  )

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault()
        if (dirty && writable && !saving) void save()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [dirty, writable, saving, save])

  const discard = () => base && setDraft(base.text)

  const loadTheirs = async () => {
    setConflict(null)
    setBase(null)
    await refresh()
  }

  const remove = useAction(
    () =>
      api("DELETE", "/file", {
        query: { project: project.path, env: env.slug, name },
      }),
    {
      invalidate: [keys.files(project.path, env.slug)],
      success: `Deleted ${name}`,
      onSuccess: () => navigate(envUrl(project.path, env.slug)),
    }
  )

  if (file.isError) return <ErrorState error={file.error} what="file" />

  const Icon = fileIcon(name, file.data?.kind)
  const current = file.data?.version ?? 0
  const latest = history.data?.[0]

  return (
    <div className="flex flex-col gap-5 pb-24">
      <div className="flex flex-wrap items-start gap-3">
        <Button variant="ghost" size="icon-sm" asChild className="mt-0.5">
          <Link
            href={envUrl(project.path, env.slug)}
            aria-label={`Back to ${env.name}`}
          >
            <ArrowLeftIcon />
          </Link>
        </Button>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <Icon className="size-4 text-muted-foreground" />
            <h2 className="truncate font-mono text-lg font-semibold">{name}</h2>
            {file.data && (
              <Badge variant="secondary" className="font-mono">
                v{current}
              </Badge>
            )}
            {!!env.protected && <ProtectedBadge />}
            {!writable && <Badge variant="outline">Read only</Badge>}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
            {latest ? (
              <>
                {latest.created_by && (
                  <UserAvatar name={latest.created_by} className="size-4" />
                )}
                <span className="text-foreground">
                  {latest.created_by ?? "unknown"}
                </span>
                <span>updated {timeAgo(latest.created_at)}</span>
                <span>·</span>
                <span>{fileSize(latest.size)}</span>
              </>
            ) : (
              <Skeleton className="h-4 w-48" />
            )}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                onClick={() => setReveal((r) => !r)}
                aria-label={reveal ? "Hide values" : "Show values"}
              >
                {reveal ? <EyeOffIcon /> : <EyeIcon />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {reveal ? "Hide values" : "Show all values"}
            </TooltipContent>
          </Tooltip>
          {decoded?.text !== null && (
            <CopyButton
              value={() => draft}
              label="Copy contents"
              variant="outline"
              size="icon"
            />
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                onClick={() => decoded && downloadBytes(name, decoded.bytes)}
                aria-label="Download"
              >
                <DownloadIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Download v{current}</TooltipContent>
          </Tooltip>
          {writable && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label="More actions">
                  <EllipsisIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-auto min-w-40">
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => setConfirmDelete(true)}
                >
                  <Trash2Icon />
                  Delete file
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0 overflow-hidden rounded-xl border bg-card">
          {compare !== null ? (
            <CompareView
              project={project}
              env={env}
              name={name}
              version={compare}
              current={current}
              writable={writable}
              onClose={() => setCompare(null)}
              onRestored={async () => {
                setCompare(null)
                setBase(null)
                await refresh()
              }}
            />
          ) : !file.data || !decoded || (decoded.text !== null && !base) ? (
            <div className="flex flex-col gap-2 p-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-7 w-full" />
              ))}
            </div>
          ) : decoded.text === null ? (
            <div className="flex flex-col items-center gap-3 p-12 text-center text-sm text-muted-foreground">
              <p>This is a binary file, so it can't be edited here.</p>
              <Button
                variant="outline"
                onClick={() => downloadBytes(name, decoded.bytes)}
              >
                <DownloadIcon />
                Download
              </Button>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2 border-b bg-muted/30 px-3 py-2">
                {mcp ? (
                  <ToggleGroup
                    type="single"
                    value={mode}
                    onValueChange={(v) => v && setMode(v as typeof mode)}
                    variant="outline"
                    size="sm"
                  >
                    <ToggleGroupItem value="vars" aria-label="Servers view">
                      <PlugIcon />
                      Servers
                    </ToggleGroupItem>
                    <ToggleGroupItem value="raw" aria-label="JSON">
                      <CodeIcon />
                      JSON
                    </ToggleGroupItem>
                    <ToggleGroupItem
                      value="formats"
                      aria-label="Formats for each tool"
                    >
                      <LayersIcon />
                      Formats
                    </ToggleGroupItem>
                  </ToggleGroup>
                ) : dotenv ? (
                  <ToggleGroup
                    type="single"
                    value={mode}
                    onValueChange={(v) => v && setMode(v as typeof mode)}
                    variant="outline"
                    size="sm"
                  >
                    <ToggleGroupItem value="vars" aria-label="Variables view">
                      <ListIcon />
                      Variables
                    </ToggleGroupItem>
                    <ToggleGroupItem value="raw" aria-label="Raw text">
                      <CodeIcon />
                      Raw
                    </ToggleGroupItem>
                  </ToggleGroup>
                ) : (
                  <span className="text-sm font-medium">Contents</span>
                )}
                {dirty && (
                  <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-warning">
                    <span className="size-1.5 rounded-full bg-warning" />
                    Unsaved changes
                  </span>
                )}
              </div>
              {mode === "vars" && mcp ? (
                <McpEditor
                  text={draft}
                  onChange={setDraft}
                  readOnly={!writable}
                  revealAll={reveal}
                />
              ) : mode === "formats" ? (
                <McpFormats text={draft} name={name} revealAll={reveal} />
              ) : mode === "vars" ? (
                <VariablesEditor
                  text={draft}
                  onChange={setDraft}
                  readOnly={!writable}
                  revealAll={reveal}
                />
              ) : (
                <div className="relative">
                  <React.Suspense fallback={<Skeleton className="m-4 h-64" />}>
                    <CodeEditor
                      value={draft}
                      onChange={setDraft}
                      readOnly={!writable}
                      language={languageFor(name, dotenv, mcp)}
                    />
                  </React.Suspense>
                  {!reveal && (
                    <div className="absolute inset-0 flex items-center justify-center bg-card/60 backdrop-blur-md">
                      <Button variant="outline" onClick={() => setReveal(true)}>
                        <EyeIcon />
                        Show contents
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <HistoryPanel
          versions={history.data}
          loading={history.isPending}
          current={current}
          selected={compare}
          onSelect={setCompare}
        />
      </div>

      {dirty && writable && compare === null && (
        <div className="fixed inset-x-0 bottom-4 z-30 flex justify-center px-4 md:pl-[calc(var(--sidebar-width)+1rem)]">
          <form
            className="flex w-full max-w-2xl items-center gap-2 rounded-xl border bg-popover p-2 shadow-lg"
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
          >
            <Input
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Describe the change (optional)"
              className="h-8 flex-1 border-0 bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent"
            />
            <Button
              type="button"
              variant="ghost"
              onClick={discard}
              disabled={saving}
            >
              Discard
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <Spinner />}
              Save
              <Kbd className="ml-1 hidden bg-primary-foreground/15 text-primary-foreground sm:inline-flex">
                ⌘S
              </Kbd>
            </Button>
          </form>
        </div>
      )}

      <Dialog
        open={conflict !== null}
        onOpenChange={(o) => !o && setConflict(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Someone else changed this file</DialogTitle>
            <DialogDescription>
              While you were editing, {name} was saved as v{conflict}. You
              started from v{base?.version}. Load their version to start over,
              or overwrite it with yours. Their version stays in the history
              either way.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={loadTheirs}>
              <RotateCcwIcon />
              Discard mine, load v{conflict}
            </Button>
            <Button
              variant="destructive"
              onClick={() => save(true)}
              disabled={saving}
            >
              {saving && <Spinner />}
              Overwrite with mine
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${name}?`}
        description={
          <p>
            The file and its whole history are removed from {env.name}. Copies
            already pulled to machines stay where they are.
          </p>
        }
        typeToConfirm={name}
        onConfirm={() => remove.mutateAsync()}
      />
    </div>
  )
}

function HistoryPanel({
  versions,
  loading,
  current,
  selected,
  onSelect,
}: {
  versions: FileVersion[] | undefined
  loading: boolean
  current: number
  selected: number | null
  onSelect: (v: number | null) => void
}) {
  return (
    <aside className="flex flex-col overflow-hidden rounded-xl border bg-card lg:sticky lg:top-16 lg:max-h-[calc(100svh-6rem)] lg:self-start">
      <div className="flex items-center justify-between border-b px-4 py-2.5">
        <h3 className="text-sm font-semibold">History</h3>
        {versions && (
          <span className="text-xs text-muted-foreground">
            {versions.length} versions
          </span>
        )}
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <ol className="relative flex flex-col p-2">
          {loading &&
            Array.from({ length: 3 }).map((_, i) => (
              <li key={i} className="p-2">
                <Skeleton className="h-10 w-full" />
              </li>
            ))}
          {versions?.map((v, i) => {
            const active = selected === v.version
            return (
              <li key={v.version} className="relative">
                {i < versions.length - 1 && (
                  <span
                    className="absolute top-8 bottom-0 left-[1.15rem] w-px bg-border"
                    aria-hidden
                  />
                )}
                <button
                  onClick={() => onSelect(active ? null : v.version)}
                  className={cn(
                    "relative flex w-full gap-3 rounded-lg p-2 text-left transition-colors hover:bg-muted",
                    active && "bg-muted ring-1 ring-border"
                  )}
                >
                  <span
                    className={cn(
                      "z-10 mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border bg-background font-mono text-[9px]",
                      v.version === current &&
                        "border-brand bg-brand text-white"
                    )}
                  >
                    {v.version}
                  </span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate text-sm">
                      {v.message || (
                        <span className="text-muted-foreground">
                          No description
                        </span>
                      )}
                    </span>
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      {v.created_by ?? "unknown"} ·{" "}
                      <span title={fullDate(v.created_at)}>
                        {timeAgo(v.created_at)}
                      </span>
                      {v.version === current && (
                        <span className="text-brand">· current</span>
                      )}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ol>
      </ScrollArea>
      <p className="border-t px-4 py-2 text-xs text-muted-foreground">
        Pick a version to see what changed and restore it.
      </p>
    </aside>
  )
}

function CompareView({
  project,
  env,
  name,
  version,
  current,
  writable,
  onClose,
  onRestored,
}: {
  project: Project
  env: Env
  name: string
  version: number
  current: number
  writable: boolean
  onClose: () => void
  onRestored: () => void
}) {
  const [against, setAgainst] = React.useState<"previous" | "current">(
    "previous"
  )
  const otherVersion = against === "previous" ? version - 1 : current
  const target = useFile(project.path, env.slug, name, version)
  const other = useFile(
    project.path,
    env.slug,
    name,
    otherVersion,
    otherVersion >= 1
  )
  const restore = useAction(
    () =>
      api<{ version: number }>("POST", "/file/restore", {
        query: { project: project.path, env: env.slug, name },
        body: { version },
      }),
    {
      success: (r) => `Restored v${version} as v${r.version}`,
      onSuccess: onRestored,
    }
  )

  const text = (c?: { content: string }) =>
    c ? (decodeContent(c.content).text ?? "(binary)") : ""
  const ready = target.data && (otherVersion < 1 || other.data)

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b bg-muted/30 px-3 py-2">
        <GitCompareArrowsIcon className="size-4 text-muted-foreground" />
        <span className="text-sm font-medium">
          v{version}
          {version === current && " (current)"}
        </span>
        <ToggleGroup
          type="single"
          value={against}
          onValueChange={(v) => v && setAgainst(v as "previous" | "current")}
          variant="outline"
          size="sm"
        >
          <ToggleGroupItem value="previous">
            vs v{version - 1 < 1 ? "—" : version - 1}
          </ToggleGroupItem>
          <ToggleGroupItem value="current" disabled={version === current}>
            vs current
          </ToggleGroupItem>
        </ToggleGroup>
        <div className="ml-auto flex items-center gap-1.5">
          {writable && version !== current && (
            <Button
              size="sm"
              onClick={() => restore.mutate()}
              disabled={restore.isPending}
            >
              {restore.isPending ? <Spinner /> : <RotateCcwIcon />}
              Restore v{version}
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="Close comparison"
          >
            <XIcon />
          </Button>
        </div>
      </div>
      {!ready ? (
        <div className="p-4">
          <Skeleton className="h-40 w-full" />
        </div>
      ) : against === "previous" ? (
        <DiffView oldText={text(other.data)} newText={text(target.data)} />
      ) : (
        <DiffView oldText={text(target.data)} newText={text(other.data)} />
      )}
    </div>
  )
}
