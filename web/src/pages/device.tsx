import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import { CircleCheckIcon, CircleXIcon, TerminalIcon } from "lucide-react"
import { Link, useLocation, useSearch } from "wouter"
import { AuthLayout } from "@/components/app/auth-layout"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { api, errorMessage } from "@/lib/api"
import { timeAgo } from "@/lib/format"
import { useMe } from "@/lib/queries"
import type { DeviceRequest } from "@/lib/types"

function CodeEntry({ error }: { error?: string }) {
  const [, navigate] = useLocation()
  const [code, setCode] = React.useState("")
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Log in the CLI</CardTitle>
        <CardDescription>
          Enter the code shown by{" "}
          <code className="font-mono">envslot login</code> in your terminal.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            navigate(`/device?code=${encodeURIComponent(code)}`)
          }}
        >
          <Field data-invalid={!!error}>
            <FieldLabel htmlFor="code">Code</FieldLabel>
            <Input
              id="code"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="XXXX-XXXX"
              className="h-11 text-center font-mono text-lg tracking-[0.3em]"
              autoComplete="off"
              autoFocus
              required
            />
            {error && <FieldError>{error}</FieldError>}
          </Field>
          <Button type="submit" className="w-full">
            Continue
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}

export function DevicePage() {
  const code = new URLSearchParams(useSearch()).get("code") ?? ""
  const me = useMe()
  const [answer, setAnswer] = React.useState<{
    approved: boolean
    client: string
  } | null>(null)
  const [busy, setBusy] = React.useState<"approve" | "deny" | null>(null)
  const [error, setError] = React.useState("")
  const req = useQuery({
    queryKey: ["device", code],
    queryFn: () => api<DeviceRequest>("GET", "/device", { query: { code } }),
    enabled: !!code && !answer,
    retry: false,
  })

  React.useEffect(() => {
    document.title = "Log in the CLI · envslot"
  }, [])

  async function respond(approve: boolean) {
    setBusy(approve ? "approve" : "deny")
    setError("")
    try {
      const res = await api<{ client_name: string; approved: boolean }>(
        "POST",
        "/device/answer",
        { body: { code, approve } }
      )
      setAnswer({ approved: res.approved, client: res.client_name })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  let body: React.ReactNode
  if (answer) {
    body = (
      <Card>
        <CardHeader className="items-center text-center">
          {answer.approved ? (
            <CircleCheckIcon className="mx-auto mb-2 size-10 text-success" />
          ) : (
            <CircleXIcon className="mx-auto mb-2 size-10 text-muted-foreground" />
          )}
          <CardTitle className="text-xl">
            {answer.approved ? "CLI logged in" : "Request denied"}
          </CardTitle>
          <CardDescription>
            {answer.approved
              ? `You can close this tab and go back to the terminal on ${answer.client}.`
              : "The CLI was not given access. You can close this tab."}
          </CardDescription>
        </CardHeader>
        <CardFooter className="justify-center">
          <Button variant="ghost" asChild>
            <Link href="/">Go to envslot</Link>
          </Button>
        </CardFooter>
      </Card>
    )
  } else if (!code) {
    body = <CodeEntry />
  } else if (req.isPending) {
    body = <Skeleton className="h-72 w-full rounded-xl" />
  } else if (req.isError) {
    body = <CodeEntry error={errorMessage(req.error)} />
  } else {
    const r = req.data
    body = (
      <Card>
        <CardHeader>
          <div className="mb-2 flex size-10 items-center justify-center rounded-lg bg-brand/10 text-brand">
            <TerminalIcon className="size-5" />
          </div>
          <CardTitle className="text-xl">Log in the CLI?</CardTitle>
          <CardDescription>
            <span className="font-medium text-foreground">{r.client_name}</span>{" "}
            wants to use envslot as{" "}
            <span className="font-medium text-foreground">
              {me.data?.username}
            </span>
            , with all of your access.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="rounded-lg border bg-muted/50 py-4 text-center font-mono text-2xl font-semibold tracking-[0.25em]">
            {r.user_code}
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Requested</dt>
            <dd>{timeAgo(r.created_at)}</dd>
            <dt className="text-muted-foreground">From</dt>
            <dd className="font-mono">{r.client_ip || "unknown address"}</dd>
          </dl>
          <p className="text-sm text-muted-foreground">
            Only approve if you just ran envslot login and this code matches
            your terminal.
          </p>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </CardContent>
        <CardFooter className="grid grid-cols-2 gap-2">
          <Button
            variant="outline"
            onClick={() => respond(false)}
            disabled={!!busy}
          >
            {busy === "deny" && <Spinner />}
            Deny
          </Button>
          <Button onClick={() => respond(true)} disabled={!!busy}>
            {busy === "approve" && <Spinner />}
            Approve
          </Button>
        </CardFooter>
      </Card>
    )
  }
  return <AuthLayout>{body}</AuthLayout>
}
