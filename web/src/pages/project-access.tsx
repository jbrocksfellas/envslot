import * as React from "react"
import { InfoIcon, LockIcon, PlusIcon, ShieldIcon } from "lucide-react"
import { UserAvatar } from "@/components/app/avatars"
import { GrantDialog, type GrantTarget } from "@/components/app/dialogs"
import { GrantsTable } from "@/components/app/grants-table"
import { Section } from "@/components/app/page"
import { Button } from "@/components/ui/button"
import { useGrants, useUsers } from "@/lib/queries"
import type { Env, Project } from "@/lib/types"

export function AccessView({
  project,
  envs,
}: {
  project: Project
  envs: Env[]
}) {
  const grants = useGrants()
  const users = useUsers()
  const [open, setOpen] = React.useState(false)

  const envTargets = new Set(envs.map((e) => `${project.path}:${e.slug}`))
  const relevant = (grants.data ?? []).filter(
    (g) =>
      (g.scope === "project" && g.target === project.path) ||
      (g.scope === "group" &&
        project.group_slug &&
        g.target === project.group_slug) ||
      (g.scope === "environment" && envTargets.has(g.target))
  )
  const admins = (users.data ?? []).filter((u) => u.is_admin && !u.disabled)
  const protectedEnvs = envs.filter((e) => e.protected && !e.owner)

  const targets: GrantTarget[] = [
    {
      scope: "project",
      target: project.path,
      label: `All of ${project.name}`,
      hint: " · own environment and open ones",
    },
    ...envs
      .filter((e) => !e.owner)
      .map((e) => ({
        scope: "environment" as const,
        target: `${project.path}:${e.slug}`,
        label: `Only ${e.name}`,
        hint: e.protected ? " · protected" : "",
      })),
    ...(project.group_slug
      ? [
          {
            scope: "group" as const,
            target: project.group_slug,
            label: `Everything in ${project.group_slug}`,
            hint: " · whole group",
          },
        ]
      : []),
  ]

  return (
    <div className="flex flex-col gap-8">
      <div className="flex gap-3 rounded-xl border bg-muted/30 p-4 text-sm">
        <InfoIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="flex flex-col gap-1">
          <p>
            Access given on the project
            {project.group_slug ? " or its group" : ""} gives each person their
            own private environment, plus every environment that isn't
            protected. Project admins also see protected ones.
            {protectedEnvs.length > 0 && (
              <>
                {" "}
                Protected here:{" "}
                {protectedEnvs.map((e, i) => (
                  <span key={e.id}>
                    {i > 0 && ", "}
                    <span className="inline-flex items-center gap-1 font-mono">
                      <LockIcon className="size-3 text-warning" />
                      {e.slug}
                    </span>
                  </span>
                ))}
                . Everyone else only sees those if they're given access to that
                environment directly.
              </>
            )}
          </p>
        </div>
      </div>

      <Section
        title="People with access"
        description="Read can pull, write can also push, admin can also add environments."
        actions={
          <Button onClick={() => setOpen(true)}>
            <PlusIcon />
            Give access
          </Button>
        }
      >
        <GrantsTable
          grants={relevant}
          loading={grants.isPending}
          empty="Nobody besides admins can see this project yet."
        />
      </Section>

      <Section
        title="Admins"
        description="Admins can see and change everything on this server."
      >
        <div className="flex flex-wrap gap-2">
          {admins.map((u) => (
            <span
              key={u.id}
              className="inline-flex items-center gap-2 rounded-full border bg-card py-1 pr-3 pl-1 text-sm"
            >
              <UserAvatar name={u.username} />
              {u.username}
              <ShieldIcon className="size-3.5 text-warning" />
            </span>
          ))}
        </div>
      </Section>

      <GrantDialog
        open={open}
        onOpenChange={setOpen}
        targets={targets}
        title={`Give access to ${project.name}`}
      />
    </div>
  )
}
