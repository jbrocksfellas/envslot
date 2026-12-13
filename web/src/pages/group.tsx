import * as React from "react"
import {
  FolderIcon,
  PlusIcon,
  Settings2Icon,
  ShieldCheckIcon,
  Trash2Icon,
} from "lucide-react"
import { useLocation, useParams } from "wouter"
import { RoleBadge } from "@/components/app/badges"
import { ConfirmDialog } from "@/components/app/confirm"
import { useCrumbs } from "@/components/app/crumbs"
import { GrantDialog, NewProjectDialog } from "@/components/app/dialogs"
import { GrantsTable } from "@/components/app/grants-table"
import { Page, PageHeader, Section } from "@/components/app/page"
import { ProjectGrid } from "@/components/app/project-card"
import { ErrorState, PageSkeleton } from "@/components/app/states"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardFooter } from "@/components/ui/card"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { api } from "@/lib/api"
import { useAction } from "@/lib/mutate"
import { keys, useGrants, useGroup, useMe, useProjects } from "@/lib/queries"

export function GroupPage() {
  const { slug } = useParams<{ slug: string }>()
  const me = useMe()
  const group = useGroup(slug)
  const projects = useProjects()
  const isAdmin = !!me.data?.is_admin
  const grants = useGrants(isAdmin)
  const [, navigate] = useLocation()
  const [newProject, setNewProject] = React.useState(false)
  const [grantOpen, setGrantOpen] = React.useState(false)
  const [confirmDelete, setConfirmDelete] = React.useState(false)
  const [name, setName] = React.useState("")
  const [description, setDescription] = React.useState("")

  React.useEffect(() => {
    if (group.data) {
      setName(group.data.name)
      setDescription(group.data.description)
    }
  }, [group.data])

  useCrumbs([
    { label: "Overview", href: "/" },
    { label: group.data?.name ?? slug },
  ])

  const save = useAction(
    () =>
      api("PATCH", `/groups/${encodeURIComponent(slug)}`, {
        body: { name, description },
      }),
    {
      invalidate: [keys.group(slug), keys.groups],
      success: "Group saved",
    }
  )
  const remove = useAction(
    () => api("DELETE", `/groups/${encodeURIComponent(slug)}`),
    {
      invalidate: [keys.groups],
      success: "Group deleted",
      onSuccess: () => navigate("/"),
    }
  )

  if (group.isPending) return <PageSkeleton />
  if (group.isError) return <ErrorState error={group.error} what="group" />
  const g = group.data
  const list = (projects.data ?? []).filter((p) => p.group_id === g.id)
  const groupGrants = (grants.data ?? []).filter(
    (gr) => gr.scope === "group" && gr.target === g.slug
  )
  const canCreate = isAdmin || g.role === "admin"

  return (
    <Page>
      <PageHeader
        media={
          <div className="flex size-10 items-center justify-center rounded-lg bg-muted">
            <FolderIcon className="size-5 text-muted-foreground" />
          </div>
        }
        title={g.name}
        description={
          g.description || <span className="font-mono">{g.slug}</span>
        }
        actions={
          canCreate && (
            <Button onClick={() => setNewProject(true)}>
              <PlusIcon />
              New project
            </Button>
          )
        }
      >
        <div className="mt-1">
          <RoleBadge role={g.role} />
        </div>
      </PageHeader>

      <Section title="Projects">
        {list.length ? (
          <ProjectGrid projects={list} />
        ) : (
          <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
            No projects in this group yet.
          </div>
        )}
      </Section>

      {isAdmin && (
        <>
          <Section
            title={
              <span className="inline-flex items-center gap-2">
                <ShieldCheckIcon className="size-4 text-muted-foreground" />
                Access
              </span>
            }
            description="People listed here get their role on every project in this group: their own environment there, plus every environment that isn't protected."
            actions={
              <Button
                variant="outline"
                size="sm"
                onClick={() => setGrantOpen(true)}
              >
                <PlusIcon />
                Give access
              </Button>
            }
          >
            <GrantsTable
              grants={groupGrants}
              loading={grants.isPending}
              empty="Only admins can see this group."
            />
          </Section>

          <Section
            title={
              <span className="inline-flex items-center gap-2">
                <Settings2Icon className="size-4 text-muted-foreground" />
                Settings
              </span>
            }
          >
            <Card>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  save.mutate()
                }}
              >
                <CardContent>
                  <FieldGroup className="max-w-lg">
                    <Field>
                      <FieldLabel htmlFor="g-name">Name</FieldLabel>
                      <Input
                        id="g-name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="g-desc">Description</FieldLabel>
                      <Input
                        id="g-desc"
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                      />
                    </Field>
                  </FieldGroup>
                </CardContent>
                <CardFooter className="mt-6 justify-between border-t pt-4">
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={() => setConfirmDelete(true)}
                  >
                    <Trash2Icon />
                    Delete group
                  </Button>
                  <Button type="submit" disabled={save.isPending}>
                    {save.isPending && <Spinner />}
                    Save
                  </Button>
                </CardFooter>
              </form>
            </Card>
          </Section>
        </>
      )}

      <NewProjectDialog
        open={newProject}
        onOpenChange={setNewProject}
        group={g.slug}
      />
      <GrantDialog
        open={grantOpen}
        onOpenChange={setGrantOpen}
        targets={[{ scope: "group", target: g.slug, label: g.name }]}
        title={`Give access to ${g.name}`}
      />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${g.name}?`}
        description={
          list.length ? (
            <p>
              This group still has {list.length} project
              {list.length === 1 ? "" : "s"}. Move or delete them first.
            </p>
          ) : (
            <p>
              The group and its access grants are removed. This can't be undone.
            </p>
          )
        }
        onConfirm={() => remove.mutateAsync()}
      />
    </Page>
  )
}
