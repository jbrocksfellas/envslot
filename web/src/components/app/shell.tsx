import * as React from "react"
import { Link } from "wouter"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Separator } from "@/components/ui/separator"
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import type { Me } from "@/lib/types"
import { AppSidebar } from "./app-sidebar"
import { CommandMenu } from "./command-menu"
import { CrumbProvider, useCrumbState } from "./crumbs"
import { NewProjectDialog } from "./dialogs"

function Crumbs() {
  const crumbs = useCrumbState()
  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap">
        {crumbs.map((c, i) => (
          <React.Fragment key={i}>
            {i > 0 && <BreadcrumbSeparator />}
            <BreadcrumbItem className="min-w-0">
              {c.href && i < crumbs.length - 1 ? (
                <BreadcrumbLink asChild className="truncate">
                  <Link href={c.href}>{c.label}</Link>
                </BreadcrumbLink>
              ) : (
                <BreadcrumbPage className="truncate">{c.label}</BreadcrumbPage>
              )}
            </BreadcrumbItem>
          </React.Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  )
}

export function Shell({ me, children }: { me: Me; children: React.ReactNode }) {
  const [search, setSearch] = React.useState(false)
  const [newProject, setNewProject] = React.useState(false)
  return (
    <CrumbProvider>
      <SidebarProvider>
        <AppSidebar me={me} onSearch={() => setSearch(true)} />
        <SidebarInset className="min-w-0">
          <header className="sticky top-0 z-10 flex h-12 shrink-0 items-center gap-2 rounded-t-xl border-b bg-background/80 px-4 backdrop-blur">
            <SidebarTrigger className="-ml-1" />
            <Separator
              orientation="vertical"
              className="mr-1 data-vertical:h-4 data-vertical:self-center"
            />
            <Crumbs />
          </header>
          <main className="flex-1">{children}</main>
        </SidebarInset>
        <CommandMenu
          me={me}
          open={search}
          onOpenChange={setSearch}
          onNewProject={() => setNewProject(true)}
        />
        <NewProjectDialog open={newProject} onOpenChange={setNewProject} />
      </SidebarProvider>
    </CrumbProvider>
  )
}
