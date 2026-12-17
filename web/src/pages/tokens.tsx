import * as React from "react"
import { useQueries, useQuery } from "@tanstack/react-query"
import { CpuIcon, GlobeIcon, PlusIcon, TerminalIcon, XIcon } from "lucide-react"
import { Snippet } from "@/components/app/copy-button"
import { useCrumbs } from "@/components/app/crumbs"
import { FormDialog } from "@/components/app/form-dialog"
import { Page, PageHeader, Section } from "@/components/app/page"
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
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { api } from "@/lib/api"
import { fullDate, timeAgo } from "@/lib/format"
import { useAction } from "@/lib/mutate"
import { keys, useProjects, useTokens } from "@/lib/queries"
import type { Env, Token } from "@/lib/types"

const ALL_PROJECTS = "*"
const MY_ENV = "@me"

function scopeLabel(target: string | null) {
  if (!target?.startsWith(`${ALL_PROJECTS}:`)) return target
  const env = target.slice(ALL_PROJECTS.length + 1)
  return `Every project · ${env === MY_ENV ? "my own env" : env}`
}

type Created = { token: string; project: string; env: string }

function TokenTable({
  tokens,
  kind,
  empty,
}: {
  tokens: Token[]
  kind: Token["kind"]
  empty: string
}) {
  const revoke = useAction((t: Token) => api("DELETE", `/tokens/${t.id}`), {
    invalidate: [keys.tokens],
    success: (_, t) => `Revoked ${t.name}`,
  })
  if (!tokens.length)
    return (
      <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
        {empty}
      </div>
    )
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <Table>
        <TableHeader className="bg-muted/40">
          <TableRow>
            <TableHead className="pl-4">Name</TableHead>
            {kind === "machine" && <TableHead>Scope</TableHead>}
            <TableHead>Last used</TableHead>
            <TableHead className="hidden md:table-cell">
              {kind === "machine" ? "Expires" : "Created"}
            </TableHead>
            <TableHead className="w-24" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {tokens.map((t) => (
            <TableRow key={t.id}>
              <TableCell className="pl-4 font-medium">
                <span className="inline-flex items-center gap-2">
                  {t.name}
                  {!!t.current && (
                    <Badge variant="secondary">This browser</Badge>
                  )}
                </span>
              </TableCell>
              {kind === "machine" && (
                <TableCell>
                  <span className="font-mono text-[13px]">
                    {scopeLabel(t.target)}
                  </span>{" "}
                  <Badge variant="outline" className="ml-1 capitalize">
                    {t.role_cap}
                  </Badge>
                </TableCell>
              )}
              <TableCell
                className="text-muted-foreground"
                title={fullDate(t.last_used_at)}
              >
                {timeAgo(t.last_used_at)}
              </TableCell>
              <TableCell className="hidden text-muted-foreground md:table-cell">
                {kind === "machine"
                  ? t.expires_at
                    ? fullDate(t.expires_at)
                    : "Never"
                  : timeAgo(t.created_at)}
              </TableCell>
              <TableCell className="text-right">
                {!t.current && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => revoke.mutate(t)}
                  >
                    <XIcon />
                    Revoke
                  </Button>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

function NewTokenDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  onCreated: (t: Created) => void
}) {
  const projects = useProjects()
  const [name, setName] = React.useState("")
  const [project, setProject] = React.useState(ALL_PROJECTS)
  const [env, setEnv] = React.useState(MY_ENV)
  const [role, setRole] = React.useState<"read" | "write">("read")
  const [ttl, setTtl] = React.useState("0")
  const every = project === ALL_PROJECTS
  const envs = useQuery({
    queryKey: keys.envs(project),
    queryFn: () => api<Env[]>("GET", "/envs", { query: { project } }),
    enabled: !!project && !every,
  })
  const allEnvs = useQueries({
    queries: (every ? (projects.data ?? []) : []).map((p) => ({
      queryKey: keys.envs(p.path),
      queryFn: () => api<Env[]>("GET", "/envs", { query: { project: p.path } }),
    })),
  })
  const envChoices = every
    ? [
        ...new Set(
          allEnvs.flatMap((q) =>
            (q.data ?? []).filter((e) => !e.owner).map((e) => e.slug)
          )
        ),
      ].sort()
    : (envs.data ?? []).filter((e) => !e.mine).map((e) => e.slug)
  React.useEffect(() => {
    if (open) {
      setName("")
      setProject(ALL_PROJECTS)
      setEnv(MY_ENV)
      setRole("read")
      setTtl("0")
    }
  }, [open])

  const create = useAction(
    () =>
      api<Created>("POST", "/tokens", {
        body: {
          name,
          project,
          env,
          role,
          ...(Number(ttl) ? { ttl_days: Number(ttl) } : {}),
        },
      }),
    {
      invalidate: [keys.tokens],
      onSuccess: (r) => {
        onOpenChange(false)
        onCreated(r)
      },
    }
  )

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="New machine token"
      description="For servers, CI and agents. It reaches one environment, or the same environment in every project, and never more than you can."
      submitLabel="Create token"
      busy={create.isPending}
      disabled={!name.trim() || !project || !env}
      onSubmit={() => create.mutate()}
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="t-name">Name</FieldLabel>
          <Input
            id="t-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="prod-vm-1"
            autoFocus
          />
          <FieldDescription>
            Something that tells you where it's used.
          </FieldDescription>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field>
            <FieldLabel>Project</FieldLabel>
            <Select
              value={project}
              onValueChange={(v) => {
                setProject(v)
                setEnv(MY_ENV)
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Choose" />
              </SelectTrigger>
              <SelectContent position="popper" align="start">
                <SelectItem value={ALL_PROJECTS}>All projects</SelectItem>
                {!!projects.data?.length && <SelectSeparator />}
                {(projects.data ?? []).map((p) => (
                  <SelectItem key={p.id} value={p.path}>
                    {p.path}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel>Environment</FieldLabel>
            <Select value={env} onValueChange={setEnv} disabled={!project}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Choose" />
              </SelectTrigger>
              <SelectContent position="popper" align="start">
                <SelectItem value={MY_ENV}>My own environment</SelectItem>
                {!!envChoices.length && <SelectSeparator />}
                {envChoices.map((slug) => (
                  <SelectItem key={slug} value={slug}>
                    {slug}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
        {every && env && (
          <FieldDescription>
            {env === MY_ENV
              ? "Reaches your own environment in every project, including new ones. Never development, production or anyone else's."
              : `Reaches ${env} in every project where you have access to it, including new ones.`}
          </FieldDescription>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field>
            <FieldLabel>Access</FieldLabel>
            <Select
              value={role}
              onValueChange={(v) => setRole(v as "read" | "write")}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" align="start">
                <SelectItem value="read">Read · pull only</SelectItem>
                <SelectItem value="write">Write · pull and push</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel>Expires</FieldLabel>
            <Select value={ttl} onValueChange={setTtl}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" align="start">
                <SelectItem value="0">Never</SelectItem>
                <SelectItem value="30">In 30 days</SelectItem>
                <SelectItem value="90">In 90 days</SelectItem>
                <SelectItem value="365">In a year</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        </div>
      </FieldGroup>
    </FormDialog>
  )
}

export function TokensPage() {
  useCrumbs([{ label: "Tokens & sessions" }])
  const tokens = useTokens()
  const [open, setOpen] = React.useState(false)
  const [created, setCreated] = React.useState<Created | null>(null)
  const by = (k: Token["kind"]) =>
    (tokens.data ?? []).filter((t) => t.kind === k)

  return (
    <Page>
      <PageHeader
        title="Tokens & sessions"
        description="Everywhere you're signed in, and the machine tokens you've created."
        actions={
          <Button onClick={() => setOpen(true)}>
            <PlusIcon />
            New machine token
          </Button>
        }
      />
      {tokens.isPending ? (
        <Skeleton className="h-64 w-full rounded-xl" />
      ) : (
        <>
          <Section
            title={
              <span className="inline-flex items-center gap-2">
                <CpuIcon className="size-4 text-muted-foreground" /> Machine
                tokens
              </span>
            }
            description="Used by servers and CI pipelines through ENVSLOT_TOKEN."
          >
            <TokenTable
              tokens={by("machine")}
              kind="machine"
              empty="No machine tokens yet."
            />
          </Section>
          <Section
            title={
              <span className="inline-flex items-center gap-2">
                <TerminalIcon className="size-4 text-muted-foreground" /> CLI
                logins
              </span>
            }
            description="Computers where you ran envslot login."
          >
            <TokenTable
              tokens={by("cli")}
              kind="cli"
              empty="You haven't logged in from the CLI yet."
            />
          </Section>
          <Section
            title={
              <span className="inline-flex items-center gap-2">
                <GlobeIcon className="size-4 text-muted-foreground" /> Browser
                sessions
              </span>
            }
            description="Sessions expire after 7 days."
          >
            <TokenTable
              tokens={by("session")}
              kind="session"
              empty="No browser sessions."
            />
          </Section>
        </>
      )}
      <NewTokenDialog
        open={open}
        onOpenChange={setOpen}
        onCreated={setCreated}
      />
      <Dialog open={!!created} onOpenChange={(o) => !o && setCreated(null)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Copy your token now</DialogTitle>
            <DialogDescription>
              It's only shown once. If you lose it, revoke it and create a new
              one.
            </DialogDescription>
          </DialogHeader>
          {created && (
            <div className="flex min-w-0 flex-col gap-3 text-sm">
              <Snippet>{created.token}</Snippet>
              <p className="text-muted-foreground">
                On the machine, set these and run envslot pull in the repo:
              </p>
              <Snippet>{`export ENVSLOT_SERVER=${window.location.origin}\nexport ENVSLOT_TOKEN=${created.token}\n${
                created.project === ALL_PROJECTS
                  ? `export ENVSLOT_ENV=${created.env}\nenvslot pull`
                  : `envslot pull --project ${created.project} --env ${created.env}`
              }`}</Snippet>
            </div>
          )}
          <DialogFooter>
            <Button onClick={() => setCreated(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  )
}
