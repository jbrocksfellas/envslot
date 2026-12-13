import * as React from "react"
import {
  ChevronRightIcon,
  FolderIcon,
  HistoryIcon,
  HomeIcon,
  KeyRoundIcon,
  PlusIcon,
  SearchIcon,
  ShieldCheckIcon,
  UsersIcon,
} from "lucide-react"
import { Link, useLocation } from "wouter"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Kbd } from "@/components/ui/kbd"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
} from "@/components/ui/sidebar"
import { useGroups, useProjects } from "@/lib/queries"
import { groupUrl, projectUrl } from "@/lib/routes"
import type { Me, Project } from "@/lib/types"
import { ProjectAvatar } from "./avatars"
import { NewProjectDialog } from "./dialogs"
import { Logo } from "./logo"
import { UserMenu } from "./user-menu"

function isUnder(location: string, href: string) {
  return location === href || location.startsWith(href + "/")
}

export function AppSidebar({ me, onSearch }: { me: Me; onSearch: () => void }) {
  const [location] = useLocation()
  const groups = useGroups()
  const projects = useProjects()
  const [newProject, setNewProject] = React.useState(false)

  const byGroup = React.useMemo(() => {
    const map = new Map<number | null, Project[]>()
    for (const p of projects.data ?? []) {
      const list = map.get(p.group_id) ?? []
      list.push(p)
      map.set(p.group_id, list)
    }
    return map
  }, [projects.data])

  const ungrouped = byGroup.get(null) ?? []
  const visibleGroups = (groups.data ?? []).filter(
    (g) => me.is_admin || (byGroup.get(g.id)?.length ?? 0) > 0
  )

  return (
    <Sidebar variant="inset" collapsible="offcanvas">
      <SidebarHeader>
        <div className="flex h-8 items-center px-2">
          <Link href="/">
            <Logo />
          </Link>
        </div>
        <button
          onClick={onSearch}
          className="flex h-8 w-full items-center gap-2 rounded-md border bg-background px-2 text-sm text-muted-foreground shadow-xs transition-colors hover:bg-accent hover:text-foreground"
        >
          <SearchIcon className="size-4" />
          <span className="flex-1 text-left">Search…</span>
          <Kbd>⌘K</Kbd>
        </button>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton asChild isActive={location === "/"}>
                <Link href="/">
                  <HomeIcon />
                  Overview
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton
                asChild
                isActive={isUnder(location, "/tokens")}
              >
                <Link href="/tokens">
                  <KeyRoundIcon />
                  Tokens
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>Projects</SidebarGroupLabel>
          <SidebarGroupAction
            title="New project"
            onClick={() => setNewProject(true)}
          >
            <PlusIcon />
            <span className="sr-only">New project</span>
          </SidebarGroupAction>
          <SidebarGroupContent>
            <SidebarMenu>
              {projects.isPending &&
                Array.from({ length: 3 }).map((_, i) => (
                  <SidebarMenuItem key={i}>
                    <SidebarMenuSkeleton showIcon />
                  </SidebarMenuItem>
                ))}
              {visibleGroups.map((g) => {
                const list = byGroup.get(g.id) ?? []
                const active =
                  isUnder(location, groupUrl(g.slug)) ||
                  list.some((p) => isUnder(location, projectUrl(p.path)))
                return (
                  <Collapsible
                    key={g.id}
                    defaultOpen
                    className="group/collapsible"
                    asChild
                  >
                    <SidebarMenuItem>
                      <CollapsibleTrigger asChild>
                        <SidebarMenuButton
                          isActive={active && location === groupUrl(g.slug)}
                        >
                          <FolderIcon />
                          <span className="truncate">{g.name}</span>
                          <ChevronRightIcon className="ml-auto transition-transform group-data-[state=open]/collapsible:rotate-90" />
                        </SidebarMenuButton>
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <SidebarMenuSub>
                          <SidebarMenuSubItem>
                            <SidebarMenuSubButton
                              asChild
                              isActive={location === groupUrl(g.slug)}
                              className="text-muted-foreground"
                            >
                              <Link href={groupUrl(g.slug)}>
                                <span className="truncate">
                                  All in {g.name}
                                </span>
                              </Link>
                            </SidebarMenuSubButton>
                          </SidebarMenuSubItem>
                          {list.map((p) => (
                            <SidebarMenuSubItem key={p.id}>
                              <SidebarMenuSubButton
                                asChild
                                isActive={isUnder(location, projectUrl(p.path))}
                              >
                                <Link href={projectUrl(p.path)}>
                                  <span className="truncate">{p.name}</span>
                                </Link>
                              </SidebarMenuSubButton>
                            </SidebarMenuSubItem>
                          ))}
                        </SidebarMenuSub>
                      </CollapsibleContent>
                    </SidebarMenuItem>
                  </Collapsible>
                )
              })}
              {ungrouped.map((p) => (
                <SidebarMenuItem key={p.id}>
                  <SidebarMenuButton
                    asChild
                    isActive={isUnder(location, projectUrl(p.path))}
                  >
                    <Link href={projectUrl(p.path)}>
                      <ProjectAvatar
                        name={p.name}
                        className="size-4 rounded text-[8px]"
                      />
                      <span className="truncate">{p.name}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
              {projects.data?.length === 0 && (
                <SidebarMenuItem>
                  <SidebarMenuButton
                    onClick={() => setNewProject(true)}
                    className="text-muted-foreground"
                  >
                    <PlusIcon />
                    New project
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {me.is_admin && (
          <SidebarGroup className="mt-auto">
            <SidebarGroupLabel>Administration</SidebarGroupLabel>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={isUnder(location, "/admin/users")}
                >
                  <Link href="/admin/users">
                    <UsersIcon />
                    Users
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={isUnder(location, "/admin/access")}
                >
                  <Link href="/admin/access">
                    <ShieldCheckIcon />
                    Access
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={isUnder(location, "/admin/audit")}
                >
                  <Link href="/admin/audit">
                    <HistoryIcon />
                    Audit log
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroup>
        )}
      </SidebarContent>
      <SidebarFooter>
        <UserMenu me={me} />
      </SidebarFooter>
      <SidebarRail />
      <NewProjectDialog open={newProject} onOpenChange={setNewProject} />
    </Sidebar>
  )
}
