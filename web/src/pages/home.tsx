import * as React from "react"
import {
  FolderIcon,
  FolderPlusIcon,
  LayersIcon,
  PlusIcon,
  SearchIcon,
  TerminalIcon,
} from "lucide-react"
import { Link } from "wouter"
import { useCrumbs } from "@/components/app/crumbs"
import { Snippet } from "@/components/app/copy-button"
import { NewGroupDialog, NewProjectDialog } from "@/components/app/dialogs"
import { Page, PageHeader, Section } from "@/components/app/page"
import { ProjectGrid } from "@/components/app/project-card"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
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
import { useGroups, useMe, useProjects } from "@/lib/queries"
import { groupUrl } from "@/lib/routes"

export function HomePage() {
  useCrumbs([{ label: "Overview" }])
  const me = useMe()
  const groups = useGroups()
  const projects = useProjects()
  const [filter, setFilter] = React.useState("")
  const [newProject, setNewProject] = React.useState(false)
  const [newGroup, setNewGroup] = React.useState(false)

  const q = filter.trim().toLowerCase()
  const visible = (projects.data ?? []).filter(
    (p) =>
      !q || `${p.name} ${p.path} ${p.description}`.toLowerCase().includes(q)
  )
  const ungrouped = visible.filter((p) => !p.group_id)
  const isAdmin = !!me.data?.is_admin

  return (
    <Page>
      <PageHeader
        title="Overview"
        description={
          projects.data
            ? `${projects.data.length} project${projects.data.length === 1 ? "" : "s"}${groups.data?.length ? ` in ${groups.data.length} group${groups.data.length === 1 ? "" : "s"}` : ""}`
            : "Loading…"
        }
        actions={
          <>
            {isAdmin && (
              <Button variant="outline" onClick={() => setNewGroup(true)}>
                <FolderPlusIcon />
                New group
              </Button>
            )}
            <Button onClick={() => setNewProject(true)}>
              <PlusIcon />
              New project
            </Button>
          </>
        }
      />

      {projects.isPending ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-40 rounded-xl" />
          ))}
        </div>
      ) : projects.data?.length === 0 ? (
        <Empty className="border border-dashed">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <LayersIcon />
            </EmptyMedia>
            <EmptyTitle>No projects yet</EmptyTitle>
            <EmptyDescription>
              {isAdmin
                ? "Create a project for each app or repo. Each one starts with development and production environments."
                : "You don't have access to any projects yet. Ask an admin to give you access, or create your own."}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => setNewProject(true)}>
              <PlusIcon />
              Create a project
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <>
          <InputGroup className="max-w-sm">
            <InputGroupInput
              placeholder="Filter projects"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            <InputGroupAddon>
              <SearchIcon />
            </InputGroupAddon>
          </InputGroup>
          {(groups.data ?? []).map((g) => {
            const list = visible.filter((p) => p.group_id === g.id)
            if (!list.length && (q || !isAdmin)) return null
            return (
              <Section
                key={g.id}
                title={
                  <Link
                    href={groupUrl(g.slug)}
                    className="inline-flex items-center gap-2 hover:underline"
                  >
                    <FolderIcon className="size-4 text-muted-foreground" />
                    {g.name}
                  </Link>
                }
                description={g.description || undefined}
              >
                {list.length ? (
                  <ProjectGrid projects={list} />
                ) : (
                  <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
                    No projects in this group yet.
                  </div>
                )}
              </Section>
            )
          })}
          {ungrouped.length > 0 && (
            <Section
              title={groups.data?.length ? "Other projects" : "Projects"}
            >
              <ProjectGrid projects={ungrouped} />
            </Section>
          )}
          {q && visible.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No projects match “{filter}”.
            </p>
          )}
        </>
      )}

      <Card className="mt-2">
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="flex size-9 items-center justify-center rounded-lg bg-brand/10 text-brand">
              <TerminalIcon className="size-4" />
            </div>
            <div>
              <CardTitle>Use envslot from your terminal</CardTitle>
              <CardDescription>
                Log in once, then{" "}
                <code className="font-mono">envslot pull</code> in any repo with
                an envslot.toml.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <Snippet>{`envslot login ${window.location.origin}`}</Snippet>
        </CardContent>
      </Card>

      <NewProjectDialog open={newProject} onOpenChange={setNewProject} />
      <NewGroupDialog open={newGroup} onOpenChange={setNewGroup} />
    </Page>
  )
}
