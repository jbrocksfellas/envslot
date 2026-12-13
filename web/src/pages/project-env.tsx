import * as React from "react"
import type { UseQueryResult } from "@tanstack/react-query"
import {
  CopyIcon,
  DownloadIcon,
  EllipsisIcon,
  FileJsonIcon,
  FileKeyIcon,
  FileTextIcon,
  FileUpIcon,
  PlugIcon,
  PlusIcon,
  SearchIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react"
import { Link, useLocation } from "wouter"
import { UserAvatar } from "@/components/app/avatars"
import { ProtectedBadge, RoleBadge } from "@/components/app/badges"
import { ConfirmDialog } from "@/components/app/confirm"
import { copyText } from "@/components/app/copy-button"
import { NewFileDialog } from "@/components/app/dialogs"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { api, decodeContent } from "@/lib/api"
import { fileSize, fullDate, timeAgo } from "@/lib/format"
import { useAction } from "@/lib/mutate"
import { keys } from "@/lib/queries"
import { fileUrl } from "@/lib/routes"
import type {
  Env,
  FileContent,
  FileEntry,
  FileKind,
  Project,
} from "@/lib/types"
import { cn } from "@/lib/utils"

export function fileIcon(name: string, kind?: FileKind) {
  if (kind === "mcp") return PlugIcon
  if (/\.json$/i.test(name)) return FileJsonIcon
  if (/(^|\.)env$|\.env\.|^\.env/i.test(name)) return FileKeyIcon
  return FileTextIcon
}

export async function fetchFileBytes(
  project: string,
  env: string,
  name: string,
  version?: number
) {
  const f = await api<FileContent>("GET", "/file", {
    query: { project, env, name, version },
  })
  return decodeContent(f.content)
}

export function downloadBytes(name: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart]))
  const a = document.createElement("a")
  a.href = url
  a.download = name.split("/").pop() || name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const canWrite = (role: Env["role"]) =>
  role === "write" || role === "admin"

export function EnvView({
  project,
  env,
  files,
}: {
  project: Project
  env: Env
  files: UseQueryResult<FileEntry[]>
}) {
  const [, navigate] = useLocation()
  const writable = canWrite(env.role)
  const [filter, setFilter] = React.useState("")
  const [newFile, setNewFile] = React.useState<{
    open: boolean
    file: File | null
  }>({ open: false, file: null })
  const [dragging, setDragging] = React.useState(false)
  const [toDelete, setToDelete] = React.useState<FileEntry | null>(null)
  const dragDepth = React.useRef(0)
  const uploadRef = React.useRef<HTMLInputElement>(null)

  const remove = useAction(
    (name: string) =>
      api("DELETE", "/file", {
        query: { project: project.path, env: env.slug, name },
      }),
    {
      invalidate: [keys.files(project.path, env.slug)],
      success: (_, name) => `Deleted ${name}`,
    }
  )

  const q = filter.trim().toLowerCase()
  const list = (files.data ?? []).filter(
    (f) => !q || f.name.toLowerCase().includes(q)
  )

  const dropProps = writable
    ? {
        onDragEnter: (e: React.DragEvent) => {
          if (!e.dataTransfer.types.includes("Files")) return
          dragDepth.current++
          setDragging(true)
        },
        onDragLeave: () => {
          dragDepth.current = Math.max(0, dragDepth.current - 1)
          if (!dragDepth.current) setDragging(false)
        },
        onDragOver: (e: React.DragEvent) => {
          if (e.dataTransfer.types.includes("Files")) e.preventDefault()
        },
        onDrop: (e: React.DragEvent) => {
          e.preventDefault()
          dragDepth.current = 0
          setDragging(false)
          const file = e.dataTransfer.files[0]
          if (file) setNewFile({ open: true, file })
        },
      }
    : {}

  return (
    <div className="relative flex flex-col gap-4" {...dropProps}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold tracking-tight">{env.name}</h2>
          <span className="font-mono text-sm text-muted-foreground">
            {env.slug}
          </span>
          {!!env.protected && <ProtectedBadge />}
          {env.role !== project.role && <RoleBadge role={env.role} />}
        </div>
        <div className="ml-auto flex items-center gap-2">
          {(files.data?.length ?? 0) > 6 && (
            <InputGroup className="w-52">
              <InputGroupInput
                placeholder="Filter files"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              <InputGroupAddon>
                <SearchIcon />
              </InputGroupAddon>
            </InputGroup>
          )}
          {writable && (
            <>
              <Button
                variant="outline"
                onClick={() => uploadRef.current?.click()}
              >
                <UploadIcon />
                Upload
              </Button>
              <Button onClick={() => setNewFile({ open: true, file: null })}>
                <PlusIcon />
                New file
              </Button>
              <input
                ref={uploadRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) setNewFile({ open: true, file })
                  e.target.value = ""
                }}
              />
            </>
          )}
        </div>
      </div>

      {files.isPending ? (
        <Skeleton className="h-48 w-full rounded-xl" />
      ) : files.data?.length === 0 ? (
        <Empty className="border border-dashed py-16">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileUpIcon />
            </EmptyMedia>
            <EmptyTitle>No files in {env.name} yet</EmptyTitle>
            <EmptyDescription>
              {writable ? (
                <>
                  Drop a file here, add one by hand, or run{" "}
                  <code className="font-mono">envslot push</code> from a repo
                  that uses this environment.
                </>
              ) : (
                "Nobody has added files to this environment yet."
              )}
            </EmptyDescription>
          </EmptyHeader>
          {writable && (
            <EmptyContent className="flex-row justify-center">
              <Button
                variant="outline"
                onClick={() => uploadRef.current?.click()}
              >
                <UploadIcon />
                Upload
              </Button>
              <Button onClick={() => setNewFile({ open: true, file: null })}>
                <PlusIcon />
                New file
              </Button>
            </EmptyContent>
          )}
        </Empty>
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow>
                <TableHead className="pl-4">File</TableHead>
                <TableHead className="w-20">Version</TableHead>
                <TableHead className="hidden w-24 sm:table-cell">
                  Size
                </TableHead>
                <TableHead className="hidden md:table-cell">
                  Last change
                </TableHead>
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((f) => {
                const Icon = fileIcon(f.name, f.kind)
                const href = fileUrl(project.path, env.slug, f.name)
                return (
                  <TableRow
                    key={f.name}
                    className="cursor-pointer"
                    onClick={() => navigate(href)}
                  >
                    <TableCell className="pl-4">
                      <div className="flex items-center gap-2.5">
                        <Icon className="size-4 shrink-0 text-muted-foreground" />
                        <Link
                          href={href}
                          onClick={(e) => e.stopPropagation()}
                          className="font-mono text-[13px] font-medium hover:underline"
                        >
                          {f.name}
                        </Link>
                        {f.kind === "mcp" && (
                          <span className="rounded-md border px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                            MCP servers
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs">
                        v{f.version}
                      </span>
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground sm:table-cell">
                      {fileSize(f.size)}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <div className="flex items-center gap-2 text-muted-foreground">
                        {f.updated_by && (
                          <UserAvatar name={f.updated_by} className="size-5" />
                        )}
                        <span className="text-foreground">
                          {f.updated_by ?? "unknown"}
                        </span>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span>{timeAgo(f.updated_at)}</span>
                          </TooltipTrigger>
                          <TooltipContent>
                            {fullDate(f.updated_at)}
                          </TooltipContent>
                        </Tooltip>
                      </div>
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Actions for ${f.name}`}
                          >
                            <EllipsisIcon />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          align="end"
                          className="w-auto min-w-40"
                        >
                          <DropdownMenuItem
                            onSelect={async () => {
                              const { text } = await fetchFileBytes(
                                project.path,
                                env.slug,
                                f.name
                              )
                              if (text !== null)
                                await copyText(text, `Copied ${f.name}`)
                            }}
                          >
                            <CopyIcon />
                            Copy contents
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={async () =>
                              downloadBytes(
                                f.name,
                                (
                                  await fetchFileBytes(
                                    project.path,
                                    env.slug,
                                    f.name
                                  )
                                ).bytes
                              )
                            }
                          >
                            <DownloadIcon />
                            Download
                          </DropdownMenuItem>
                          {writable && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                variant="destructive"
                                onSelect={() => setToDelete(f)}
                              >
                                <Trash2Icon />
                                Delete
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                )
              })}
              {list.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={5}
                    className="py-8 text-center text-muted-foreground"
                  >
                    No files match “{filter}”.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      )}

      <div
        className={cn(
          "pointer-events-none absolute -inset-3 z-20 flex items-center justify-center rounded-2xl border-2 border-dashed border-brand bg-background/85 opacity-0 backdrop-blur-sm transition-opacity",
          dragging && "opacity-100"
        )}
      >
        <div className="flex flex-col items-center gap-2 text-sm font-medium">
          <UploadIcon className="size-6 text-brand" />
          Drop to add it to {env.name}
        </div>
      </div>

      <NewFileDialog
        open={newFile.open}
        onOpenChange={(open) => setNewFile((s) => ({ ...s, open }))}
        project={project.path}
        env={env.slug}
        initial={newFile.file}
      />
      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(o) => !o && setToDelete(null)}
        title={`Delete ${toDelete?.name}?`}
        description={
          <p>
            The file and all {toDelete?.version} of its versions are removed
            from {env.name}. Copies already pulled to machines stay where they
            are.
          </p>
        }
        onConfirm={() => remove.mutateAsync(toDelete!.name)}
      />
    </div>
  )
}
