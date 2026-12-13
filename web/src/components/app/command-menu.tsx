import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import {
  FolderIcon,
  HistoryIcon,
  HomeIcon,
  KeyRoundIcon,
  LogOutIcon,
  MoonIcon,
  PlusIcon,
  ShieldCheckIcon,
  SunIcon,
  UserIcon,
  UsersIcon,
} from "lucide-react"
import { useLocation } from "wouter"
import { useTheme } from "@/components/theme-provider"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command"
import { useGroups, useProjects } from "@/lib/queries"
import { groupUrl, projectUrl } from "@/lib/routes"
import type { Me } from "@/lib/types"
import { ProjectAvatar } from "./avatars"
import { signOut } from "./user-menu"

export function CommandMenu({
  me,
  open,
  onOpenChange,
  onNewProject,
}: {
  me: Me
  open: boolean
  onOpenChange: (open: boolean) => void
  onNewProject: () => void
}) {
  const [, navigate] = useLocation()
  const projects = useProjects()
  const groups = useGroups()
  const { resolvedTheme, setTheme } = useTheme()
  const qc = useQueryClient()

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        onOpenChange(!open)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, onOpenChange])

  const run = (fn: () => void) => {
    onOpenChange(false)
    fn()
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Search"
      description="Jump to a project or page"
    >
      <Command>
        <CommandInput placeholder="Search projects, groups and pages…" />
        <CommandList>
          <CommandEmpty>Nothing found.</CommandEmpty>
          {!!projects.data?.length && (
            <CommandGroup heading="Projects">
              {projects.data.map((p) => (
                <CommandItem
                  key={p.id}
                  value={`project ${p.name} ${p.path}`}
                  onSelect={() => run(() => navigate(projectUrl(p.path)))}
                >
                  <ProjectAvatar
                    name={p.name}
                    className="size-5 rounded text-[9px]"
                  />
                  {p.name}
                  <span className="ml-auto font-mono text-xs text-muted-foreground">
                    {p.path}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {!!groups.data?.length && (
            <CommandGroup heading="Groups">
              {groups.data.map((g) => (
                <CommandItem
                  key={g.id}
                  value={`group ${g.name} ${g.slug}`}
                  onSelect={() => run(() => navigate(groupUrl(g.slug)))}
                >
                  <FolderIcon />
                  {g.name}
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          <CommandSeparator />
          <CommandGroup heading="Pages">
            <CommandItem onSelect={() => run(() => navigate("/"))}>
              <HomeIcon /> Overview
            </CommandItem>
            <CommandItem onSelect={() => run(() => navigate("/tokens"))}>
              <KeyRoundIcon /> Tokens & sessions
            </CommandItem>
            <CommandItem onSelect={() => run(() => navigate("/account"))}>
              <UserIcon /> Account
            </CommandItem>
            {me.is_admin && (
              <>
                <CommandItem
                  onSelect={() => run(() => navigate("/admin/users"))}
                >
                  <UsersIcon /> Users
                </CommandItem>
                <CommandItem
                  onSelect={() => run(() => navigate("/admin/access"))}
                >
                  <ShieldCheckIcon /> Access
                </CommandItem>
                <CommandItem
                  onSelect={() => run(() => navigate("/admin/audit"))}
                >
                  <HistoryIcon /> Audit log
                </CommandItem>
              </>
            )}
          </CommandGroup>
          <CommandGroup heading="Actions">
            <CommandItem onSelect={() => run(onNewProject)}>
              <PlusIcon /> New project
            </CommandItem>
            <CommandItem
              onSelect={() =>
                run(() => setTheme(resolvedTheme === "dark" ? "light" : "dark"))
              }
            >
              {resolvedTheme === "dark" ? <SunIcon /> : <MoonIcon />} Switch to{" "}
              {resolvedTheme === "dark" ? "light" : "dark"} theme
            </CommandItem>
            <CommandItem onSelect={() => run(() => signOut(qc, navigate))}>
              <LogOutIcon /> Sign out
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
