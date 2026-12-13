import * as React from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Redirect, useLocation, useSearch } from "wouter"
import { AuthLayout } from "@/components/app/auth-layout"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { api, errorMessage } from "@/lib/api"
import { keys } from "@/lib/queries"
import { safeNext } from "@/lib/routes"
import type { Me } from "@/lib/types"

export function LoginPage() {
  const search = new URLSearchParams(useSearch())
  const next = safeNext(search.get("next"))
  const [, navigate] = useLocation()
  const qc = useQueryClient()
  const [username, setUsername] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [error, setError] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const setup = useQuery({
    queryKey: ["setup"],
    queryFn: () => api<{ needs_setup: boolean }>("GET", "/setup"),
  })

  React.useEffect(() => {
    document.title = "Sign in · envslot"
  }, [])

  if (setup.data?.needs_setup) return <Redirect to="/setup" />

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError("")
    try {
      await api("POST", "/session", { body: { username, password } })
      qc.removeQueries()
      await qc.fetchQuery({
        queryKey: keys.me,
        queryFn: () => api<Me>("GET", "/me"),
      })
      navigate(next, { replace: true })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthLayout>
      <Card>
        <CardHeader>
          <CardTitle className="text-xl">Sign in</CardTitle>
          <CardDescription>
            {next.startsWith("/device")
              ? "Sign in to approve the CLI login."
              : "Welcome back. Sign in to your envslot server."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="username">Username</FieldLabel>
                <Input
                  id="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  autoFocus
                  required
                />
              </Field>
              <Field data-invalid={!!error}>
                <FieldLabel htmlFor="password">Password</FieldLabel>
                <Input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                  aria-invalid={!!error}
                />
                {error && <FieldError>{error}</FieldError>}
              </Field>
              <Button type="submit" disabled={busy} className="w-full">
                {busy && <Spinner />}
                Sign in
              </Button>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
      <p className="mt-4 text-center text-xs text-muted-foreground">
        Forgot your password? Ask an admin to reset it.
      </p>
    </AuthLayout>
  )
}
