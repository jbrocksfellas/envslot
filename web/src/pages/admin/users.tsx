import * as React from "react"
import {
  EllipsisIcon,
  KeyRoundIcon,
  PlusIcon,
  ShieldIcon,
  ShieldOffIcon,
  UserCheckIcon,
  UserXIcon,
  WandSparklesIcon,
} from "lucide-react"
import { UserAvatar } from "@/components/app/avatars"
import { useCrumbs } from "@/components/app/crumbs"
import { FormDialog } from "@/components/app/form-dialog"
import { Page, PageHeader } from "@/components/app/page"
import { ErrorState } from "@/components/app/states"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { api } from "@/lib/api"
import { timeAgo } from "@/lib/format"
import { useAction } from "@/lib/mutate"
import { keys, useMe, useUsers } from "@/lib/queries"
import type { User } from "@/lib/types"

function generatePassword() {
  const alphabet = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
  const bytes = crypto.getRandomValues(new Uint8Array(20))
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("")
}

function PasswordInput({
  value,
  onChange,
  id,
}: {
  value: string
  onChange: (v: string) => void
  id: string
}) {
  return (
    <InputGroup>
      <InputGroupInput
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="font-mono"
        autoComplete="new-password"
        minLength={10}
        required
      />
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          size="xs"
          onClick={() => onChange(generatePassword())}
        >
          <WandSparklesIcon />
          Generate
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  )
}

function NewUserDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
}) {
  const [username, setUsername] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [admin, setAdmin] = React.useState(false)
  React.useEffect(() => {
    if (open) {
      setUsername("")
      setPassword(generatePassword())
      setAdmin(false)
    }
  }, [open])
  const create = useAction(
    () =>
      api("POST", "/users", { body: { username, password, is_admin: admin } }),
    {
      invalidate: [keys.users],
      success: `Created ${username}. Share the password with them securely.`,
      onSuccess: () => onOpenChange(false),
    }
  )
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="New user"
      description="They can change the password after signing in. New users see nothing until you give them access."
      submitLabel="Create user"
      busy={create.isPending}
      disabled={!username || password.length < 10}
      onSubmit={() => create.mutate()}
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="u-name">Username</FieldLabel>
          <Input
            id="u-name"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="off"
            autoFocus
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="u-pass">Initial password</FieldLabel>
          <PasswordInput id="u-pass" value={password} onChange={setPassword} />
          <FieldDescription>
            Copy it before you create the user. It isn't shown again.
          </FieldDescription>
        </Field>
        <Field orientation="horizontal">
          <Switch id="u-admin" checked={admin} onCheckedChange={setAdmin} />
          <div className="flex flex-col gap-0.5">
            <FieldLabel htmlFor="u-admin">Admin</FieldLabel>
            <FieldDescription>
              Can see and change everything, including protected environments.
            </FieldDescription>
          </div>
        </Field>
      </FieldGroup>
    </FormDialog>
  )
}

function ResetPasswordDialog({
  user,
  onOpenChange,
}: {
  user: User | null
  onOpenChange: (o: boolean) => void
}) {
  const [password, setPassword] = React.useState("")
  React.useEffect(() => {
    if (user) setPassword(generatePassword())
  }, [user])
  const reset = useAction(
    () =>
      api("PATCH", `/users/${encodeURIComponent(user!.username)}`, {
        body: { password },
      }),
    {
      success: `Password reset. ${user?.username}'s sessions were signed out.`,
      onSuccess: () => onOpenChange(false),
    }
  )
  return (
    <FormDialog
      open={!!user}
      onOpenChange={onOpenChange}
      title={`Reset ${user?.username}'s password`}
      description="This signs them out everywhere except machine tokens."
      submitLabel="Reset password"
      busy={reset.isPending}
      disabled={password.length < 10}
      onSubmit={() => reset.mutate()}
    >
      <Field>
        <FieldLabel htmlFor="r-pass">New password</FieldLabel>
        <PasswordInput id="r-pass" value={password} onChange={setPassword} />
      </Field>
    </FormDialog>
  )
}

export function UsersPage() {
  useCrumbs([{ label: "Administration" }, { label: "Users" }])
  const me = useMe()
  const users = useUsers()
  const [open, setOpen] = React.useState(false)
  const [resetFor, setResetFor] = React.useState<User | null>(null)
  const patch = useAction(
    (v: { user: User; body: Record<string, boolean>; msg: string }) =>
      api("PATCH", `/users/${encodeURIComponent(v.user.username)}`, {
        body: v.body,
      }),
    { invalidate: [keys.users], success: (_, v) => v.msg }
  )

  if (users.isError) return <ErrorState error={users.error} />
  return (
    <Page>
      <PageHeader
        title="Users"
        description="People who can sign in to this server."
        actions={
          <Button onClick={() => setOpen(true)}>
            <PlusIcon />
            New user
          </Button>
        }
      />
      {users.isPending ? (
        <Skeleton className="h-64 rounded-xl" />
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow>
                <TableHead className="pl-4">User</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden md:table-cell">Joined</TableHead>
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.data.map((u) => {
                const self = u.username === me.data?.username
                return (
                  <TableRow
                    key={u.id}
                    className={u.disabled ? "opacity-60" : undefined}
                  >
                    <TableCell className="pl-4">
                      <div className="flex items-center gap-2.5 font-medium">
                        <UserAvatar name={u.username} className="size-7" />
                        {u.username}
                        {self && <Badge variant="secondary">You</Badge>}
                      </div>
                    </TableCell>
                    <TableCell>
                      {u.is_admin ? (
                        <Badge
                          variant="secondary"
                          className="bg-warning/15 text-warning"
                        >
                          <ShieldIcon /> Admin
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground">Member</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <span className="inline-flex items-center gap-1.5 text-sm">
                        <span
                          className={
                            u.disabled
                              ? "size-1.5 rounded-full bg-muted-foreground"
                              : "size-1.5 rounded-full bg-success"
                          }
                        />
                        {u.disabled ? "Disabled" : "Active"}
                      </span>
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground md:table-cell">
                      {timeAgo(u.created_at)}
                    </TableCell>
                    <TableCell>
                      {!self && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Actions for ${u.username}`}
                            >
                              <EllipsisIcon />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent
                            align="end"
                            className="w-auto min-w-40"
                          >
                            <DropdownMenuItem
                              onSelect={() =>
                                patch.mutate({
                                  user: u,
                                  body: { is_admin: !u.is_admin },
                                  msg: u.is_admin
                                    ? `${u.username} is no longer an admin`
                                    : `${u.username} is now an admin`,
                                })
                              }
                            >
                              {u.is_admin ? <ShieldOffIcon /> : <ShieldIcon />}
                              {u.is_admin ? "Remove admin" : "Make admin"}
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => setResetFor(u)}>
                              <KeyRoundIcon />
                              Reset password
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              variant={u.disabled ? "default" : "destructive"}
                              onSelect={() =>
                                patch.mutate({
                                  user: u,
                                  body: { disabled: !u.disabled },
                                  msg: u.disabled
                                    ? `${u.username} can sign in again`
                                    : `${u.username} is disabled and signed out`,
                                })
                              }
                            >
                              {u.disabled ? <UserCheckIcon /> : <UserXIcon />}
                              {u.disabled ? "Enable" : "Disable"}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
      <NewUserDialog open={open} onOpenChange={setOpen} />
      <ResetPasswordDialog
        user={resetFor}
        onOpenChange={(o) => !o && setResetFor(null)}
      />
    </Page>
  )
}
