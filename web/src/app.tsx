import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import { Redirect, Route, Switch, useLocation, useSearch } from "wouter"
import { Shell } from "@/components/app/shell"
import { ErrorState } from "@/components/app/states"
import { Spinner } from "@/components/ui/spinner"
import { ApiError, api } from "@/lib/api"
import { useMe } from "@/lib/queries"
import { AccountPage } from "@/pages/account"
import { AccessPage } from "@/pages/admin/access"
import { AuditPage } from "@/pages/admin/audit"
import { UsersPage } from "@/pages/admin/users"
import { DevicePage } from "@/pages/device"
import { GroupPage } from "@/pages/group"
import { HomePage } from "@/pages/home"
import { LoginPage } from "@/pages/login"
import { ProjectPage } from "@/pages/project"
import { SetupPage } from "@/pages/setup"
import { TokensPage } from "@/pages/tokens"

function FullScreenSpinner() {
  return (
    <div className="flex min-h-svh items-center justify-center">
      <Spinner className="size-6 text-muted-foreground" />
    </div>
  )
}

function RequireAuth({
  children,
}: {
  children: (
    me: NonNullable<ReturnType<typeof useMe>["data"]>
  ) => React.ReactNode
}) {
  const me = useMe()
  const [location] = useLocation()
  const search = useSearch()
  const setup = useQuery({
    queryKey: ["setup"],
    queryFn: () => api<{ needs_setup: boolean }>("GET", "/setup"),
    enabled: me.isError,
  })
  if (me.isPending) return <FullScreenSpinner />
  if (me.isError) {
    if (!(me.error instanceof ApiError) || me.error.status !== 401)
      return <ErrorState error={me.error} />
    if (setup.isPending) return <FullScreenSpinner />
    if (setup.data?.needs_setup) return <Redirect to="/setup" replace />
    const next =
      location === "/"
        ? ""
        : `?next=${encodeURIComponent(location + (search ? `?${search}` : ""))}`
    return <Redirect to={`/login${next}`} replace />
  }
  return <>{children(me.data)}</>
}

function AdminOnly({
  isAdmin,
  children,
}: {
  isAdmin: boolean
  children: React.ReactNode
}) {
  if (!isAdmin) return <ErrorState error={new ApiError(403, "admins only")} />
  return <>{children}</>
}

export function App() {
  return (
    <Switch>
      <Route path="/login" component={LoginPage} />
      <Route path="/setup" component={SetupPage} />
      <Route path="/device">
        <RequireAuth>{() => <DevicePage />}</RequireAuth>
      </Route>
      <Route>
        <RequireAuth>
          {(me) => (
            <Shell me={me}>
              <Switch>
                <Route path="/" component={HomePage} />
                <Route path="/g/:slug" component={GroupPage} />
                <Route path="/p/*" component={ProjectPage} />
                <Route path="/tokens" component={TokensPage} />
                <Route path="/account" component={AccountPage} />
                <Route path="/admin/users">
                  <AdminOnly isAdmin={me.is_admin}>
                    <UsersPage />
                  </AdminOnly>
                </Route>
                <Route path="/admin/access">
                  <AdminOnly isAdmin={me.is_admin}>
                    <AccessPage />
                  </AdminOnly>
                </Route>
                <Route path="/admin/audit">
                  <AdminOnly isAdmin={me.is_admin}>
                    <AuditPage />
                  </AdminOnly>
                </Route>
                <Route>
                  <ErrorState error={new ApiError(404, "not found")} />
                </Route>
              </Switch>
            </Shell>
          )}
        </RequireAuth>
      </Route>
    </Switch>
  )
}
