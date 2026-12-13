import * as React from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Redirect, useLocation } from "wouter"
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
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { api, errorMessage } from "@/lib/api"

export function SetupPage() {
  const [, navigate] = useLocation()
  const qc = useQueryClient()
  const state = useQuery({
    queryKey: ["setup"],
    queryFn: () =>
      api<{ needs_setup: boolean; setup_enabled: boolean }>("GET", "/setup"),
  })
  const [token, setToken] = React.useState("")
  const [username, setUsername] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [confirm, setConfirm] = React.useState("")
  const [error, setError] = React.useState("")
  const [busy, setBusy] = React.useState(false)

  React.useEffect(() => {
    document.title = "Set up · envslot"
  }, [])

  if (state.data && !state.data.needs_setup) return <Redirect to="/login" />

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (password !== confirm) return setError("The passwords don't match")
    setBusy(true)
    setError("")
    try {
      await api("POST", "/setup", {
        body: { setup_token: token, username, password },
      })
      qc.removeQueries()
      navigate("/", { replace: true })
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
          <CardTitle className="text-xl">Create the first admin</CardTitle>
          <CardDescription>
            {state.data?.setup_enabled === false
              ? "Setup is disabled. Set ENVSLOT_SETUP_TOKEN on the server and restart it."
              : "This server has no users yet. Enter the setup token from the server's configuration to create the admin account."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="token">Setup token</FieldLabel>
                <Input
                  id="token"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  className="font-mono"
                  autoComplete="off"
                  autoFocus
                  required
                />
                <FieldDescription>
                  The value of ENVSLOT_SETUP_TOKEN.
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="username">Username</FieldLabel>
                <Input
                  id="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="password">Password</FieldLabel>
                <Input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  minLength={10}
                  required
                />
                <FieldDescription>At least 10 characters.</FieldDescription>
              </Field>
              <Field data-invalid={!!error}>
                <FieldLabel htmlFor="confirm">Confirm password</FieldLabel>
                <Input
                  id="confirm"
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  autoComplete="new-password"
                  required
                />
                {error && <FieldError>{error}</FieldError>}
              </Field>
              <Button
                type="submit"
                disabled={busy || state.data?.setup_enabled === false}
                className="w-full"
              >
                {busy && <Spinner />}
                Create admin
              </Button>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
    </AuthLayout>
  )
}
