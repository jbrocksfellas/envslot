import * as React from "react"
import { useQueries } from "@tanstack/react-query"
import { FileTextIcon, PlugIcon, UploadIcon } from "lucide-react"
import { useLocation } from "wouter"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { api, encodeBytes, encodeContent } from "@/lib/api"
import { slugify } from "@/lib/format"
import { importMcp, serializeMcp } from "@/lib/mcp"
import { useAction } from "@/lib/mutate"
import { keys, useGroups, useProjects, useUsers } from "@/lib/queries"
import { envUrl, fileUrl, groupUrl, projectUrl } from "@/lib/routes"
import type { Env, FileKind, Project, Role, Scope } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Snippet } from "./copy-button"
import { FormDialog } from "./form-dialog"

type DialogProps = { open: boolean; onOpenChange: (open: boolean) => void }

function useSlugged(open: boolean) {
  const [name, setName] = React.useState("")
  const [slug, setSlug] = React.useState("")
  const [touched, setTouched] = React.useState(false)
  React.useEffect(() => {
    if (open) {
      setName("")
      setSlug("")
      setTouched(false)
    }
  }, [open])
  return {
    name,
    slug,
    setName: (v: string) => {
      setName(v)
      if (!touched) setSlug(slugify(v))
    },
    setSlug: (v: string) => {
      setTouched(true)
      setSlug(slugify(v))
    },
  }
}

const NO_GROUP = "__none__"

export function NewProjectDialog({
  open,
  onOpenChange,
  group,
}: DialogProps & { group?: string }) {
  const groups = useGroups()
  const [, navigate] = useLocation()
  const f = useSlugged(open)
  const [groupSlug, setGroupSlug] = React.useState(group ?? NO_GROUP)
  const [description, setDescription] = React.useState("")
  const [withEnvs, setWithEnvs] = React.useState(true)
  React.useEffect(() => {
    if (open) {
      setGroupSlug(group ?? NO_GROUP)
      setDescription("")
      setWithEnvs(true)
    }
  }, [open, group])

  const create = useAction(
    async () => {
      const p = await api<Project>("POST", "/projects", {
        body: {
          slug: f.slug,
          name: f.name.trim(),
          group: groupSlug === NO_GROUP ? "" : groupSlug,
          description,
        },
      })
      if (withEnvs) {
        await api("POST", "/envs", {
          query: { project: p.path },
          body: { slug: "development", name: "Development" },
        })
        await api("POST", "/envs", {
          query: { project: p.path },
          body: { slug: "production", name: "Production" },
        })
      }
      return p
    },
    {
      invalidate: [keys.projects],
      success: (p) => `Created ${p.path}`,
      onSuccess: (p) => {
        onOpenChange(false)
        navigate(withEnvs ? envUrl(p.path, "development") : projectUrl(p.path))
      },
    }
  )

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="New project"
      description="A project holds the env files for one app or repo, split into environments."
      submitLabel="Create project"
      busy={create.isPending}
      disabled={!f.slug}
      onSubmit={() => create.mutate()}
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="project-name">Name</FieldLabel>
          <Input
            id="project-name"
            value={f.name}
            onChange={(e) => f.setName(e.target.value)}
            placeholder="Web app"
            autoFocus
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="project-slug">Slug</FieldLabel>
          <Input
            id="project-slug"
            value={f.slug}
            onChange={(e) => f.setSlug(e.target.value)}
            className="font-mono"
            placeholder="web"
          />
          <FieldDescription>
            Used by the CLI, e.g.{" "}
            <code className="font-mono">
              {groupSlug !== NO_GROUP ? `${groupSlug}/` : ""}
              {f.slug || "web"}
            </code>
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel>Group</FieldLabel>
          <Select value={groupSlug} onValueChange={setGroupSlug}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper" align="start">
              <SelectItem value={NO_GROUP}>No group</SelectItem>
              {(groups.data ?? []).map((g) => (
                <SelectItem key={g.id} value={g.slug}>
                  {g.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor="project-description">Description</FieldLabel>
          <Input
            id="project-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Optional"
          />
        </Field>
        <Field orientation="horizontal">
          <Switch
            id="project-envs"
            checked={withEnvs}
            onCheckedChange={setWithEnvs}
          />
          <div className="flex flex-col gap-0.5">
            <FieldLabel htmlFor="project-envs">
              Start with development and production
            </FieldLabel>
            <FieldDescription>
              Both are protected: members work in their own environment and only
              see these once you grant them.
            </FieldDescription>
          </div>
        </Field>
      </FieldGroup>
    </FormDialog>
  )
}

export function NewGroupDialog({ open, onOpenChange }: DialogProps) {
  const [, navigate] = useLocation()
  const f = useSlugged(open)
  const [description, setDescription] = React.useState("")
  const create = useAction(
    () =>
      api("POST", "/groups", {
        body: { slug: f.slug, name: f.name.trim(), description },
      }),
    {
      invalidate: [keys.groups],
      success: "Group created",
      onSuccess: () => {
        onOpenChange(false)
        navigate(groupUrl(f.slug))
      },
    }
  )
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="New group"
      description="Groups collect related projects, like a client or a team, so you can grant access to all of them at once."
      submitLabel="Create group"
      busy={create.isPending}
      disabled={!f.slug}
      onSubmit={() => create.mutate()}
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="group-name">Name</FieldLabel>
          <Input
            id="group-name"
            value={f.name}
            onChange={(e) => f.setName(e.target.value)}
            placeholder="Acme Corp"
            autoFocus
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="group-slug">Slug</FieldLabel>
          <Input
            id="group-slug"
            value={f.slug}
            onChange={(e) => f.setSlug(e.target.value)}
            className="font-mono"
            placeholder="acme"
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="group-description">Description</FieldLabel>
          <Input
            id="group-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Optional"
          />
        </Field>
      </FieldGroup>
    </FormDialog>
  )
}

export function NewEnvDialog({
  open,
  onOpenChange,
  project,
}: DialogProps & { project: string }) {
  const [, navigate] = useLocation()
  const f = useSlugged(open)
  const [isOpen, setIsOpen] = React.useState(false)
  React.useEffect(() => {
    if (open) setIsOpen(false)
  }, [open])
  const create = useAction(
    () =>
      api("POST", "/envs", {
        query: { project },
        body: { slug: f.slug, name: f.name.trim(), protected: !isOpen },
      }),
    {
      invalidate: [keys.envs(project)],
      success: "Environment created",
      onSuccess: () => {
        onOpenChange(false)
        navigate(envUrl(project, f.slug))
      },
    }
  )
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="New environment"
      description="Each environment has its own files, its own encryption key and its own access rules."
      submitLabel="Create environment"
      busy={create.isPending}
      disabled={!f.slug}
      onSubmit={() => create.mutate()}
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="env-name">Name</FieldLabel>
          <Input
            id="env-name"
            value={f.name}
            onChange={(e) => f.setName(e.target.value)}
            placeholder="Staging"
            autoFocus
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="env-slug">Slug</FieldLabel>
          <Input
            id="env-slug"
            value={f.slug}
            onChange={(e) => f.setSlug(e.target.value)}
            className="font-mono"
            placeholder="staging"
          />
          <FieldDescription>
            For a shared environment like staging. Everyone already gets their
            own private one.
          </FieldDescription>
        </Field>
        <Field orientation="horizontal">
          <Switch id="env-open" checked={isOpen} onCheckedChange={setIsOpen} />
          <div className="flex flex-col gap-0.5">
            <FieldLabel htmlFor="env-open">Open to the project</FieldLabel>
            <FieldDescription>
              Everyone with access to the project can use it. Off: only project
              admins and people you grant it to.
            </FieldDescription>
          </div>
        </Field>
      </FieldGroup>
    </FormDialog>
  )
}

const NAME_HINTS: Record<FileKind, string[]> = {
  file: ["root.env", "api.env", "web.env"],
  mcp: ["mcp"],
}
const MCP_FILE_RE = /(^|\/)(\.mcp\.json|mcp_config\.json|opencode\.json)$/

export function NewFileDialog({
  open,
  onOpenChange,
  project,
  env,
  initial,
}: DialogProps & { project: string; env: string; initial?: File | null }) {
  const [, navigate] = useLocation()
  const [name, setName] = React.useState("")
  const [kind, setKind] = React.useState<FileKind>("file")
  const [content, setContent] = React.useState("")
  const [upload, setUpload] = React.useState<{
    name: string
    bytes: Uint8Array
  } | null>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)

  const pick = React.useCallback(async (file: File) => {
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (MCP_FILE_RE.test(file.name)) {
      setKind("mcp")
      setContent(new TextDecoder().decode(bytes))
      setName((n) => n || "mcp")
      return
    }
    setUpload({ name: file.name, bytes })
    setName(
      (n) =>
        n || (file.name === ".env" ? "root.env" : file.name.replace(/^\./, ""))
    )
  }, [])

  React.useEffect(() => {
    if (open) {
      setName("")
      setKind("file")
      setContent("")
      setUpload(null)
      if (initial) void pick(initial)
    }
  }, [open, initial, pick])

  const create = useAction(
    async () => {
      const body =
        kind === "mcp"
          ? encodeContent(serializeMcp(importMcp(content)))
          : upload
            ? encodeBytes(upload.bytes)
            : encodeContent(content)
      return api("PUT", "/file", {
        query: { project, env, name: name.trim() },
        body: {
          content: body,
          base_version: 0,
          kind,
          message: "created in the web UI",
        },
      })
    },
    {
      invalidate: [keys.files(project, env)],
      success: "File saved",
      onSuccess: () => {
        onOpenChange(false)
        navigate(fileUrl(project, env, name.trim()))
      },
    }
  )

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={kind === "mcp" ? "Add MCP servers" : "Add a file"}
      description={
        kind === "mcp"
          ? "Keep MCP servers once and pull them as .mcp.json, Codex, Antigravity or OpenCode config. They're encrypted before they're stored."
          : "Paste the contents or upload a file. It's encrypted before it's stored."
      }
      submitLabel="Save file"
      busy={create.isPending}
      disabled={!name.trim()}
      onSubmit={() => create.mutate()}
      className="sm:max-w-xl"
    >
      <FieldGroup>
        <ToggleGroup
          type="single"
          value={kind}
          onValueChange={(v) => {
            if (!v) return
            const next = v as FileKind
            setKind(next)
            setUpload(null)
            setName((n) =>
              !n || NAME_HINTS[kind].includes(n) ? NAME_HINTS[next][0]! : n
            )
          }}
          variant="outline"
          className="w-full"
        >
          <ToggleGroupItem value="file" className="flex-1">
            <FileTextIcon />
            File
          </ToggleGroupItem>
          <ToggleGroupItem value="mcp" className="flex-1">
            <PlugIcon />
            MCP servers
          </ToggleGroupItem>
        </ToggleGroup>
        <Field>
          <FieldLabel htmlFor="file-name">Name in envslot</FieldLabel>
          <Input
            id="file-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="font-mono"
            placeholder="root.env"
            autoFocus
          />
          <div className="flex flex-wrap gap-1.5">
            {NAME_HINTS[kind].map((n) => (
              <button
                type="button"
                key={n}
                onClick={() => setName(n)}
                className="rounded-md border px-1.5 py-0.5 font-mono text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {n}
              </button>
            ))}
          </div>
          <FieldDescription>
            {kind === "mcp"
              ? "The [mcp] section of your repo's envslot.toml points to this name."
              : "Your repo's envslot.toml maps local paths like apps/api/.env to these names."}
          </FieldDescription>
        </Field>
        {upload ? (
          <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/40 px-3 py-2.5 text-sm">
            <span className="truncate font-mono">{upload.name}</span>
            <span className="shrink-0 text-muted-foreground">
              {upload.bytes.length} bytes ·{" "}
              <button
                type="button"
                className="underline underline-offset-2 hover:text-foreground"
                onClick={() => setUpload(null)}
              >
                remove
              </button>
            </span>
          </div>
        ) : (
          <Field>
            <div className="flex items-center justify-between">
              <FieldLabel htmlFor="file-content">
                {kind === "mcp" ? "Start from (optional)" : "Contents"}
              </FieldLabel>
              <button
                type="button"
                className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => inputRef.current?.click()}
              >
                <UploadIcon className="size-3.5" /> Upload instead
              </button>
            </div>
            <Textarea
              id="file-content"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className="min-h-48 font-mono text-[13px]"
              placeholder={
                kind === "mcp"
                  ? "Paste a .mcp.json, mcp_config.json or opencode.json, or leave empty to add servers one by one."
                  : "DATABASE_URL=postgres://…\nAPI_KEY=…"
              }
              spellCheck={false}
            />
          </Field>
        )}
        <input
          ref={inputRef}
          type="file"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void pick(file)
            e.target.value = ""
          }}
        />
      </FieldGroup>
    </FormDialog>
  )
}

export const ROLE_INFO: Record<Role, string> = {
  read: "Can pull files",
  write: "Can pull and push files",
  admin: "Can also manage environments in it",
}

export function RoleSelect({
  value,
  onChange,
  roles = ["read", "write", "admin"],
}: {
  value: Role
  onChange: (r: Role) => void
  roles?: Role[]
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as Role)}>
      <SelectTrigger className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" align="start">
        {roles.map((r) => (
          <SelectItem key={r} value={r}>
            <span className="capitalize">{r}</span>
            <span className="text-muted-foreground">· {ROLE_INFO[r]}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export type GrantTarget = {
  scope: Scope
  target: string
  label: string
  hint?: string
}

export function GrantDialog({
  open,
  onOpenChange,
  targets,
  defaultTarget,
  title = "Give access",
}: DialogProps & {
  targets: GrantTarget[]
  defaultTarget?: string
  title?: string
}) {
  const users = useUsers(open)
  const [user, setUser] = React.useState("")
  const [target, setTarget] = React.useState("")
  const [role, setRole] = React.useState<Role>("read")
  React.useEffect(() => {
    if (open) {
      setUser("")
      setRole("read")
      setTarget(
        defaultTarget ??
          (targets[0] ? `${targets[0].scope}|${targets[0].target}` : "")
      )
    }
  }, [open, defaultTarget, targets])

  const chosen = targets.find((t) => `${t.scope}|${t.target}` === target)
  const grant = useAction(
    () =>
      api("POST", "/grants", {
        body: { user, scope: chosen!.scope, target: chosen!.target, role },
      }),
    {
      invalidate: [keys.grants],
      success: `Gave ${user} ${role} access`,
      onSuccess: () => onOpenChange(false),
    }
  )

  const scopes: Scope[] = ["group", "project", "environment"]
  const nonAdmins = (users.data ?? []).filter((u) => !u.is_admin && !u.disabled)
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description="Admins can already see everything. Access to a group or project gives each person their own environment and covers every environment that isn't protected."
      submitLabel="Give access"
      busy={grant.isPending}
      disabled={!user || !chosen}
      onSubmit={() => grant.mutate()}
    >
      <FieldGroup>
        <Field>
          <FieldLabel>Person</FieldLabel>
          <Select
            value={user}
            onValueChange={setUser}
            disabled={!nonAdmins.length}
          >
            <SelectTrigger className="w-full">
              <SelectValue
                placeholder={
                  users.isPending
                    ? "Loading…"
                    : nonAdmins.length
                      ? "Choose someone"
                      : "No non-admin users yet"
                }
              />
            </SelectTrigger>
            <SelectContent position="popper" align="start">
              {nonAdmins.map((u) => (
                <SelectItem key={u.id} value={u.username}>
                  {u.username}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel>Access to</FieldLabel>
          <Select value={target} onValueChange={setTarget}>
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Choose what they can access" />
            </SelectTrigger>
            <SelectContent
              position="popper"
              align="start"
              className="max-w-(--radix-select-trigger-width)"
            >
              {scopes.map((s) => {
                const list = targets.filter((t) => t.scope === s)
                if (!list.length) return null
                return (
                  <SelectGroup key={s}>
                    <SelectLabel className="capitalize">
                      {s === "environment" ? "Environments" : `${s}s`}
                    </SelectLabel>
                    {list.map((t) => (
                      <SelectItem
                        key={`${t.scope}|${t.target}`}
                        value={`${t.scope}|${t.target}`}
                        title={t.hint ? `${t.label} ${t.hint}` : t.label}
                        className="*:[span]:last:min-w-0"
                      >
                        <span className="truncate">{t.label}</span>
                        {t.hint && (
                          <span className="min-w-0 shrink-[2] truncate text-muted-foreground">
                            {t.hint}
                          </span>
                        )}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                )
              })}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel>Role</FieldLabel>
          <RoleSelect
            value={role}
            onChange={setRole}
            roles={
              chosen?.scope === "environment" ? ["read", "write"] : undefined
            }
          />
        </Field>
      </FieldGroup>
    </FormDialog>
  )
}

export function useAllTargets(enabled: boolean) {
  const groups = useGroups()
  const projects = useProjects()
  const envs = useQueries({
    queries: (enabled ? (projects.data ?? []) : []).map((p) => ({
      queryKey: keys.envs(p.path),
      queryFn: () => api<Env[]>("GET", "/envs", { query: { project: p.path } }),
    })),
  })
  return React.useMemo(() => {
    const out: GrantTarget[] = []
    for (const g of groups.data ?? [])
      out.push({
        scope: "group",
        target: g.slug,
        label: g.name,
        hint: ` · ${g.slug}`,
      })
    for (const p of projects.data ?? [])
      out.push({
        scope: "project",
        target: p.path,
        label: p.name,
        hint: ` · ${p.path}`,
      })
    ;(projects.data ?? []).forEach((p, i) => {
      for (const e of envs[i]?.data ?? []) {
        out.push({
          scope: "environment",
          target: `${p.path}:${e.slug}`,
          label: `${p.path}:${e.slug}`,
          hint: e.protected ? " · protected" : "",
        })
      }
    })
    return out
  }, [groups.data, projects.data, envs])
}

function guessLocalPath(name: string) {
  if (name === "root.env") return ".env"
  if (name === "mcp.json") return ".mcp.json"
  const m = /^(.+)\.env$/.exec(name)
  if (m) return `apps/${m[1]}/.env`
  return name
}

export function ConnectCliDialog({
  open,
  onOpenChange,
  project,
  env,
  files,
}: DialogProps & { project: string; env: string; files: string[] }) {
  const origin = window.location.origin
  const names = files.length ? files : ["root.env"]
  const toml = [
    `project = "${project}"`,
    `env = "${env}"`,
    "",
    "[files]",
    ...names.map((n) => `"${guessLocalPath(n)}" = "${n}"`),
  ].join("\n")
  const steps: [string, React.ReactNode][] = [
    [
      "Log in from your terminal. Your browser opens to approve it.",
      <Snippet key="l">{`envslot login ${origin}`}</Snippet>,
    ],
    [
      "Add envslot.toml to the root of your repo. Adjust the paths on the left to where each file lives.",
      <Snippet key="t">{toml}</Snippet>,
    ],
    [
      "Pull the files. Run push after you change one locally.",
      <Snippet key="p">{"envslot pull"}</Snippet>,
    ],
  ]
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Use with the CLI"
      description={
        <>
          Don't have the CLI yet? See{" "}
          <a
            className="underline underline-offset-2"
            href="https://envslot.pages.dev/install/"
            target="_blank"
            rel="noreferrer"
          >
            installing envslot
          </a>
          .
        </>
      }
      submitLabel="Done"
      onSubmit={() => onOpenChange(false)}
      className="sm:max-w-xl"
    >
      <ol className="flex flex-col gap-4">
        {steps.map(([text, snippet], i) => (
          <li key={i} className="flex gap-3">
            <span
              className={cn(
                "flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium"
              )}
            >
              {i + 1}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-2 text-sm">
              <p>{text}</p>
              {snippet}
            </div>
          </li>
        ))}
      </ol>
    </FormDialog>
  )
}
