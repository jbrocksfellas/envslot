import * as React from "react"
import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react"
import { UserAvatar } from "@/components/app/avatars"
import { RoleBadge } from "@/components/app/badges"
import { useCrumbs } from "@/components/app/crumbs"
import { Page, PageHeader } from "@/components/app/page"
import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { api } from "@/lib/api"
import { useAction } from "@/lib/mutate"
import { keys, useMe } from "@/lib/queries"

export function AccountPage() {
  useCrumbs([{ label: "Account" }])
  const me = useMe()
  const { theme, setTheme } = useTheme()
  const [current, setCurrent] = React.useState("")
  const [next, setNext] = React.useState("")
  const [confirm, setConfirm] = React.useState("")
  const mismatch = !!confirm && next !== confirm

  const change = useAction(
    () =>
      api("PATCH", `/users/${encodeURIComponent(me.data!.username)}`, {
        body: { password: next, current_password: current },
      }),
    {
      invalidate: [keys.tokens],
      success:
        "Password changed. Your other sessions and CLI logins were signed out.",
      onSuccess: () => {
        setCurrent("")
        setNext("")
        setConfirm("")
      },
    }
  )

  if (!me.data) return null
  return (
    <Page className="max-w-3xl">
      <PageHeader
        media={
          <UserAvatar name={me.data.username} className="size-12 text-base" />
        }
        title={me.data.username}
        description={<RoleBadge role={me.data.is_admin ? "admin" : null} />}
      />
      <Card>
        <CardHeader>
          <CardTitle>Appearance</CardTitle>
          <CardDescription>Saved in this browser.</CardDescription>
        </CardHeader>
        <CardContent className="mt-4">
          <ToggleGroup
            type="single"
            variant="outline"
            value={theme}
            onValueChange={(v) => v && setTheme(v as typeof theme)}
          >
            <ToggleGroupItem value="light">
              <SunIcon /> Light
            </ToggleGroupItem>
            <ToggleGroupItem value="dark">
              <MoonIcon /> Dark
            </ToggleGroupItem>
            <ToggleGroupItem value="system">
              <MonitorIcon /> System
            </ToggleGroupItem>
          </ToggleGroup>
        </CardContent>
      </Card>
      <Card>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!mismatch) change.mutate()
          }}
        >
          <CardHeader>
            <CardTitle>Password</CardTitle>
            <CardDescription>
              Changing it signs out your other browser sessions and CLI logins.
              Machine tokens keep working.
            </CardDescription>
          </CardHeader>
          <CardContent className="mt-4">
            <FieldGroup className="max-w-sm">
              <Field>
                <FieldLabel htmlFor="cur">Current password</FieldLabel>
                <Input
                  id="cur"
                  type="password"
                  value={current}
                  onChange={(e) => setCurrent(e.target.value)}
                  autoComplete="current-password"
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="new">New password</FieldLabel>
                <Input
                  id="new"
                  type="password"
                  value={next}
                  onChange={(e) => setNext(e.target.value)}
                  autoComplete="new-password"
                  minLength={10}
                  required
                />
                <FieldDescription>At least 10 characters.</FieldDescription>
              </Field>
              <Field data-invalid={mismatch}>
                <FieldLabel htmlFor="confirm">Confirm new password</FieldLabel>
                <Input
                  id="confirm"
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  autoComplete="new-password"
                  aria-invalid={mismatch}
                  required
                />
                {mismatch && <FieldError>The passwords don't match</FieldError>}
              </Field>
            </FieldGroup>
          </CardContent>
          <CardFooter className="mt-6 justify-end border-t pt-4">
            <Button type="submit" disabled={change.isPending || mismatch}>
              {change.isPending && <Spinner />}
              Change password
            </Button>
          </CardFooter>
        </form>
      </Card>
    </Page>
  )
}
