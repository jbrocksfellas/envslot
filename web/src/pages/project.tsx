import * as React from "react"
import {
  LockIcon,
  PlusIcon,
  Settings2Icon,
  ShieldCheckIcon,
  TerminalIcon,
  UserIcon,
  UserPlusIcon,
} from "lucide-react"
import { Link, Redirect, useLocation, useParams } from "wouter"
import { ProjectAvatar } from "@/components/app/avatars"
import { RoleBadge } from "@/components/app/badges"
import { CopyButton } from "@/components/app/copy-button"
import { useCrumbs, type Crumb } from "@/components/app/crumbs"
import { ConnectCliDialog, NewEnvDialog } from "@/components/app/dialogs"
import { Page, PageHeader } from "@/components/app/page"
import { ErrorState, PageSkeleton } from "@/components/app/states"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { ApiError, api } from "@/lib/api"
import { useAction } from "@/lib/mutate"
import { keys, useEnvs, useFiles, useMe, useProject } from "@/lib/queries"
import {
  envUrl,
  groupUrl,
  parseProjectRoute,
  projectTabUrl,
  projectUrl,
  type ProjectRoute,
} from "@/lib/routes"
import type { Env, Project } from "@/lib/types"
import { cn } from "@/lib/utils"
import { AccessView } from "./project-access"
import { EnvView } from "./project-env"
import { FileView } from "./project-file"
import { SettingsView } from "./project-settings"

function TabLink({
  href,
  active,
  children,
}: {
  href: string
  active: boolean
  children: React.ReactNode
}) {
  return (
    <Link
      href={href}
      data-active={active}
      className="relative inline-flex h-10 shrink-0 items-center gap-1.5 px-3 text-sm font-medium text-muted-foreground transition-colors after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-transparent hover:text-foreground data-[active=true]:text-foreground data-[active=true]:after:bg-foreground [&_svg]:size-3.5"
    >
      {children}
    </Link>
  )
}

function pickDefaultEnv(envs: Env[]) {
  return (
    envs.find((e) => e.mine) ??
    envs.find((e) => e.slug === "development") ??
    envs.find((e) => !e.protected) ??
    envs[0]
  )
}

export function ProjectPage() {
  const params = useParams<{ "*": string }>()
  const route = parseProjectRoute(params["*"] ?? "")
  if (!route)
    return <ErrorState error={new ApiError(404, "not found")} what="page" />
  return <ProjectRouteView key={route.path} route={route} />
}

function ProjectRouteView({ route }: { route: ProjectRoute }) {
  const me = useMe()
  const project = useProject(route.path)
  const envs = useEnvs(route.path)
  const [newEnv, setNewEnv] = React.useState(false)
  const [connect, setConnect] = React.useState(false)
  const [, navigate] = useLocation()
  const createMine = useAction(
    () =>
      api<{ slug: string }>("POST", "/envs/personal", {
        query: { project: route.path },
        body: {},
      }),
    {
      invalidate: [keys.envs(route.path)],
      success: "Created your own environment",
      onSuccess: (r) => navigate(envUrl(route.path, r.slug)),
    }
  )
  const envSlug =
    route.view === "env" || route.view === "file" ? route.env : undefined
  const files = useFiles(
    route.path,
    envSlug ?? "",
    !!envSlug && !!envs.data?.some((e) => e.slug === envSlug)
  )

  const p = project.data
  const crumbs: Crumb[] = [{ label: "Overview", href: "/" }]
  if (p?.group_slug)
    crumbs.push({ label: p.group_slug, href: groupUrl(p.group_slug) })
  crumbs.push({ label: p?.name ?? route.path, href: projectUrl(route.path) })
  if (envSlug)
    crumbs.push({ label: envSlug, href: envUrl(route.path, envSlug) })
  if (route.view === "file") crumbs.push({ label: route.file })
  if (route.view === "access") crumbs.push({ label: "Access" })
  if (route.view === "settings") crumbs.push({ label: "Settings" })
  useCrumbs(crumbs)

  if (project.isPending || envs.isPending) return <PageSkeleton />
  if (project.isError)
    return <ErrorState error={project.error} what="project" />
  if (envs.isError) return <ErrorState error={envs.error} what="project" />
  const isAdmin = !!me.data?.is_admin
  const canCreateEnv = isAdmin || p!.role === "admin"

  if (route.view === "overview") {
    const first = pickDefaultEnv(envs.data)
    if (first) return <Redirect to={envUrl(route.path, first.slug)} replace />
  }
  if ((route.view === "access" || route.view === "settings") && !isAdmin)
    return <ErrorState error={new ApiError(403, "admins only")} />

  const env = envSlug ? envs.data.find((e) => e.slug === envSlug) : undefined

  return (
    <Page className="gap-0">
      <ProjectHeader
        project={p!}
        onConnect={() => setConnect(true)}
        canConnect={!!env}
      />
      <nav
        className="-mx-1 mt-6 flex items-center overflow-x-auto border-b px-1"
        aria-label="Environments"
      >
        {envs.data.map((e) => (
          <TabLink
            key={e.id}
            href={envUrl(route.path, e.slug)}
            active={e.slug === envSlug}
          >
            {e.owner ? (
              <UserIcon />
            ) : (
              !!e.protected && <LockIcon className="text-warning" />
            )}
            {e.mine ? `${e.name} (you)` : e.name}
          </TabLink>
        ))}
        {!envs.data.some((e) => e.mine) && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="ml-1 shrink-0"
                disabled={createMine.isPending}
                onClick={() => createMine.mutate()}
                aria-label="Create my environment"
              >
                <UserPlusIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              Create your own environment, private to you
            </TooltipContent>
          </Tooltip>
        )}
        {canCreateEnv && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="ml-1 shrink-0"
                onClick={() => setNewEnv(true)}
                aria-label="New environment"
              >
                <PlusIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent>New environment</TooltipContent>
          </Tooltip>
        )}
        {isAdmin && (
          <div className="ml-auto flex">
            <TabLink
              href={projectTabUrl(route.path, "access")}
              active={route.view === "access"}
            >
              <ShieldCheckIcon />
              Access
            </TabLink>
            <TabLink
              href={projectTabUrl(route.path, "settings")}
              active={route.view === "settings"}
            >
              <Settings2Icon />
              Settings
            </TabLink>
          </div>
        )}
      </nav>

      <div className="pt-6">
        {envs.data.length === 0 && route.view === "overview" ? (
          <Empty className="border border-dashed">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <LockIcon />
              </EmptyMedia>
              <EmptyTitle>No environments yet</EmptyTitle>
              <EmptyDescription>
                {canCreateEnv
                  ? "Add an environment, like development or production, to start storing files."
                  : "Ask an admin to add an environment or give you access to one."}
              </EmptyDescription>
            </EmptyHeader>
            {canCreateEnv && (
              <EmptyContent>
                <Button onClick={() => setNewEnv(true)}>
                  <PlusIcon />
                  New environment
                </Button>
              </EmptyContent>
            )}
          </Empty>
        ) : (route.view === "env" || route.view === "file") && !env ? (
          <ErrorState
            error={new ApiError(404, "not found")}
            what="environment"
          />
        ) : route.view === "env" ? (
          <EnvView project={p!} env={env!} files={files} />
        ) : route.view === "file" ? (
          <FileView
            key={`${env!.slug}/${route.file}`}
            project={p!}
            env={env!}
            name={route.file}
          />
        ) : route.view === "access" ? (
          <AccessView project={p!} envs={envs.data} />
        ) : route.view === "settings" ? (
          <SettingsView project={p!} envs={envs.data} />
        ) : null}
      </div>

      <NewEnvDialog
        open={newEnv}
        onOpenChange={setNewEnv}
        project={route.path}
      />
      {env && (
        <ConnectCliDialog
          open={connect}
          onOpenChange={setConnect}
          project={route.path}
          env={env.slug}
          files={(files.data ?? []).map((f) => f.name)}
        />
      )}
    </Page>
  )
}

function ProjectHeader({
  project,
  onConnect,
  canConnect,
}: {
  project: Project
  onConnect: () => void
  canConnect: boolean
}) {
  return (
    <PageHeader
      media={
        <ProjectAvatar name={project.name} className="size-11 text-base" />
      }
      title={project.name}
      description={
        <span className="inline-flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-0.5 font-mono">
            {project.path}
            <CopyButton
              value={project.path}
              label="Copy project path"
              size="icon-xs"
            />
          </span>
          <RoleBadge role={project.role} />
          {project.description && (
            <span className={cn("text-muted-foreground")}>
              {project.description}
            </span>
          )}
        </span>
      }
      actions={
        canConnect && (
          <Button variant="outline" onClick={onConnect}>
            <TerminalIcon />
            Use with CLI
          </Button>
        )
      }
    />
  )
}
