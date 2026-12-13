import { useQuery } from "@tanstack/react-query"
import { LockIcon, UserIcon } from "lucide-react"
import { Link } from "wouter"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/lib/api"
import { keys } from "@/lib/queries"
import { projectUrl } from "@/lib/routes"
import type { Env, Project } from "@/lib/types"
import { ProjectAvatar } from "./avatars"

export function ProjectCard({ project }: { project: Project }) {
  const envs = useQuery({
    queryKey: keys.envs(project.path),
    queryFn: () =>
      api<Env[]>("GET", "/envs", { query: { project: project.path } }),
  })
  return (
    <Link
      href={projectUrl(project.path)}
      className="group flex flex-col gap-4 rounded-xl border bg-card p-4 text-card-foreground shadow-xs transition-all hover:border-foreground/15 hover:shadow-md"
    >
      <div className="flex items-center gap-3">
        <ProjectAvatar name={project.name} />
        <div className="min-w-0">
          <div className="truncate font-medium">{project.name}</div>
          <div className="truncate font-mono text-xs text-muted-foreground">
            {project.path}
          </div>
        </div>
      </div>
      <p className="line-clamp-2 min-h-10 text-sm text-muted-foreground">
        {project.description || "No description"}
      </p>
      <div className="flex min-h-5 flex-wrap gap-1.5">
        {envs.isPending && <Skeleton className="h-5 w-32" />}
        {envs.data?.map((e) => (
          <span
            key={e.id}
            className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground"
          >
            {e.owner ? (
              <UserIcon className="size-3" />
            ) : (
              !!e.protected && <LockIcon className="size-3 text-warning" />
            )}
            {e.slug}
          </span>
        ))}
        {envs.data?.length === 0 && (
          <span className="text-xs text-muted-foreground">
            No environments yet
          </span>
        )}
      </div>
    </Link>
  )
}

export function ProjectGrid({ projects }: { projects: Project[] }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {projects.map((p) => (
        <ProjectCard key={p.id} project={p} />
      ))}
    </div>
  )
}
