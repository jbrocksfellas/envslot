import * as React from "react"
import { LockIcon, Trash2Icon } from "lucide-react"
import { useLocation } from "wouter"
import { ConfirmDialog } from "@/components/app/confirm"
import { Section } from "@/components/app/page"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { api } from "@/lib/api"
import { useAction } from "@/lib/mutate"
import { keys, useGroups } from "@/lib/queries"
import { projectTabUrl } from "@/lib/routes"
import type { Env, Project } from "@/lib/types"

const NO_GROUP = "__none__"

export function SettingsView({
  project,
  envs,
}: {
  project: Project
  envs: Env[]
}) {
  const [, navigate] = useLocation()
  const groups = useGroups()
  const [name, setName] = React.useState(project.name)
  const [description, setDescription] = React.useState(project.description)
  const [group, setGroup] = React.useState(project.group_slug ?? NO_GROUP)
  const [deleteEnv, setDeleteEnv] = React.useState<Env | null>(null)
  const [deleteProject, setDeleteProject] = React.useState(false)

  const save = useAction(
    () =>
      api("PATCH", "/project", {
        query: { project: project.path },
        body: { name, description },
      }),
    {
      invalidate: [keys.project(project.path), keys.projects],
      success: "Project saved",
    }
  )
  const move = useAction(
    () =>
      api<Project>("PATCH", "/project", {
        query: { project: project.path },
        body: { group: group === NO_GROUP ? null : group },
      }),
    {
      invalidate: [keys.projects],
      success: (p) => `Moved to ${p.path}`,
      onSuccess: (p) =>
        navigate(projectTabUrl(p.path, "settings"), { replace: true }),
    }
  )
  const updateEnv = useAction(
    (v: { env: Env; protected: boolean }) =>
      api("PATCH", "/env", {
        query: { project: project.path, env: v.env.slug },
        body: { protected: v.protected },
      }),
    {
      invalidate: [keys.envs(project.path)],
      success: (_, v) =>
        `${v.env.name} is now ${v.protected ? "protected" : "unprotected"}`,
    }
  )
  const renameEnv = useAction(
    (v: { env: Env; name: string }) =>
      api("PATCH", "/env", {
        query: { project: project.path, env: v.env.slug },
        body: { name: v.name },
      }),
    { invalidate: [keys.envs(project.path)], success: "Environment renamed" }
  )
  const removeEnv = useAction(
    (env: Env) =>
      api("DELETE", "/env", {
        query: { project: project.path, env: env.slug },
      }),
    {
      invalidate: [keys.envs(project.path)],
      success: (_, env) => `Deleted ${env.name}`,
    }
  )
  const removeProject = useAction(
    () => api("DELETE", "/project", { query: { project: project.path } }),
    {
      invalidate: [keys.projects],
      success: `Deleted ${project.path}`,
      onSuccess: () => navigate("/"),
    }
  )

  return (
    <div className="flex flex-col gap-8">
      <Card>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            save.mutate()
          }}
        >
          <CardHeader>
            <CardTitle>General</CardTitle>
          </CardHeader>
          <CardContent className="mt-4">
            <FieldGroup className="max-w-lg">
              <Field>
                <FieldLabel htmlFor="p-name">Name</FieldLabel>
                <Input
                  id="p-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="p-desc">Description</FieldLabel>
                <Input
                  id="p-desc"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Optional"
                />
              </Field>
            </FieldGroup>
          </CardContent>
          <CardFooter className="mt-6 justify-end border-t pt-4">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Spinner />}
              Save
            </Button>
          </CardFooter>
        </form>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Group</CardTitle>
          <CardDescription>
            Moving the project changes its path, so update{" "}
            <code className="font-mono">project</code> in envslot.toml in repos
            that use it.
          </CardDescription>
        </CardHeader>
        <CardContent className="mt-4 flex max-w-lg items-end gap-2">
          <Field className="flex-1">
            <Select value={group} onValueChange={setGroup}>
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
          <Button
            variant="outline"
            onClick={() => move.mutate()}
            disabled={
              move.isPending || group === (project.group_slug ?? NO_GROUP)
            }
          >
            {move.isPending && <Spinner />}
            Move
          </Button>
        </CardContent>
      </Card>

      <Section
        title="Environments"
        description="Protected environments are hidden from everyone who isn't an admin or given access to them directly."
      >
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow>
                <TableHead className="pl-4">Slug</TableHead>
                <TableHead>Name</TableHead>
                <TableHead className="w-32">Protected</TableHead>
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {envs.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="pl-4 font-mono text-[13px]">
                    <span className="inline-flex items-center gap-1.5">
                      {!!e.protected && (
                        <LockIcon className="size-3.5 text-warning" />
                      )}
                      {e.slug}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Input
                      defaultValue={e.name}
                      className="h-8 max-w-56"
                      onBlur={(ev) => {
                        const v = ev.target.value.trim()
                        if (v && v !== e.name)
                          renameEnv.mutate({ env: e, name: v })
                      }}
                      aria-label={`Name of ${e.slug}`}
                    />
                  </TableCell>
                  <TableCell>
                    <Switch
                      checked={!!e.protected}
                      onCheckedChange={(v) =>
                        updateEnv.mutate({ env: e, protected: v })
                      }
                      aria-label={`Protect ${e.slug}`}
                    />
                  </TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => setDeleteEnv(e)}
                      aria-label={`Delete ${e.slug}`}
                    >
                      <Trash2Icon />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Section>

      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle>Delete project</CardTitle>
          <CardDescription>
            Deletes every environment, file, version, access grant and machine
            token in this project.
          </CardDescription>
        </CardHeader>
        <CardFooter className="mt-4">
          <Button variant="destructive" onClick={() => setDeleteProject(true)}>
            <Trash2Icon />
            Delete {project.path}
          </Button>
        </CardFooter>
      </Card>

      <ConfirmDialog
        open={!!deleteEnv}
        onOpenChange={(o) => !o && setDeleteEnv(null)}
        title={`Delete ${deleteEnv?.name}?`}
        description={
          <p>
            All files and versions in this environment, and machine tokens tied
            to it, are deleted. This can't be undone.
          </p>
        }
        typeToConfirm={deleteEnv?.slug}
        onConfirm={() => removeEnv.mutateAsync(deleteEnv!)}
      />
      <ConfirmDialog
        open={deleteProject}
        onOpenChange={setDeleteProject}
        title={`Delete ${project.name}?`}
        description={
          <p>
            This deletes {envs.length} environment{envs.length === 1 ? "" : "s"}{" "}
            and everything in them. This can't be undone.
          </p>
        }
        typeToConfirm={project.path}
        onConfirm={() => removeProject.mutateAsync()}
      />
    </div>
  )
}
