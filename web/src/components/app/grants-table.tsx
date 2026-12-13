import { FolderIcon, LayersIcon, ServerIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { api } from "@/lib/api"
import { timeAgo } from "@/lib/format"
import { useAction } from "@/lib/mutate"
import { keys } from "@/lib/queries"
import type { Grant, Role } from "@/lib/types"
import { UserAvatar } from "./avatars"

const SCOPE_ICON = {
  group: FolderIcon,
  project: LayersIcon,
  environment: ServerIcon,
}

export function GrantsTable({
  grants,
  loading,
  empty,
  showTarget = false,
}: {
  grants: Grant[]
  loading?: boolean
  empty: string
  showTarget?: boolean
}) {
  const update = useAction(
    (g: { grant: Grant; role: Role }) =>
      api("POST", "/grants", {
        body: {
          user: g.grant.username,
          scope: g.grant.scope,
          target: g.grant.target,
          role: g.role,
        },
      }),
    {
      invalidate: [keys.grants],
      success: (_, v) => `${v.grant.username} now has ${v.role} access`,
    }
  )
  const revoke = useAction(
    (g: Grant) =>
      api("DELETE", "/grants", {
        body: { user: g.username, scope: g.scope, target: g.target },
      }),
    {
      invalidate: [keys.grants],
      success: (_, g) => `Removed ${g.username}'s access`,
    }
  )

  if (loading) return <Skeleton className="h-24 w-full rounded-xl" />
  if (!grants.length)
    return (
      <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
        {empty}
      </div>
    )

  return (
    <div className="overflow-hidden rounded-xl border">
      <Table>
        <TableHeader className="bg-muted/40">
          <TableRow>
            <TableHead className="pl-4">Person</TableHead>
            <TableHead>{showTarget ? "Access to" : "Through"}</TableHead>
            <TableHead className="w-40">Role</TableHead>
            <TableHead className="hidden md:table-cell">Added</TableHead>
            <TableHead className="w-12" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {grants.map((g) => {
            const Icon = SCOPE_ICON[g.scope]
            return (
              <TableRow key={g.id}>
                <TableCell className="pl-4">
                  <div className="flex items-center gap-2 font-medium">
                    <UserAvatar name={g.username} />
                    {g.username}
                  </div>
                </TableCell>
                <TableCell>
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <Icon className="size-3.5" />
                    {showTarget ? (
                      <span className="font-mono text-foreground">
                        {g.target}
                      </span>
                    ) : (
                      <span className="capitalize">{g.scope}</span>
                    )}
                    {!showTarget && g.scope !== "project" && (
                      <span className="font-mono text-xs">{g.target}</span>
                    )}
                  </span>
                </TableCell>
                <TableCell>
                  <Select
                    value={g.role}
                    onValueChange={(role) =>
                      update.mutate({ grant: g, role: role as Role })
                    }
                  >
                    <SelectTrigger size="sm" className="w-28 capitalize">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper" align="start">
                      {(["read", "write", "admin"] as Role[]).map((r) => (
                        <SelectItem key={r} value={r} className="capitalize">
                          {r}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
                <TableCell className="hidden text-muted-foreground md:table-cell">
                  {timeAgo(g.created_at)}
                </TableCell>
                <TableCell>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => revoke.mutate(g)}
                        aria-label="Remove access"
                      >
                        <XIcon />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Remove access</TooltipContent>
                  </Tooltip>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
