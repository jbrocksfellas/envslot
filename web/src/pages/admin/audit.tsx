import * as React from "react"
import { SearchIcon } from "lucide-react"
import { UserAvatar } from "@/components/app/avatars"
import { useCrumbs } from "@/components/app/crumbs"
import { Page, PageHeader } from "@/components/app/page"
import { ErrorState } from "@/components/app/states"
import { Badge } from "@/components/ui/badge"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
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
import { fullDate, timeAgo } from "@/lib/format"
import { useAudit } from "@/lib/queries"
import { cn } from "@/lib/utils"

function tone(action: string) {
  if (/failed|deny|delete|remove|revoke|disable/.test(action))
    return "bg-destructive/10 text-destructive"
  if (/push|create|add|approve|restore|put/.test(action))
    return "bg-success/12 text-success"
  if (/login|logout|session/.test(action)) return "bg-brand/10 text-brand"
  return "bg-muted text-muted-foreground"
}

export function AuditPage() {
  useCrumbs([{ label: "Administration" }, { label: "Audit log" }])
  const audit = useAudit()
  const [filter, setFilter] = React.useState("")
  const q = filter.trim().toLowerCase()
  const list = (audit.data ?? []).filter(
    (a) =>
      !q ||
      `${a.username} ${a.action} ${a.target} ${a.detail} ${a.ip}`
        .toLowerCase()
        .includes(q)
  )

  if (audit.isError) return <ErrorState error={audit.error} />
  return (
    <Page>
      <PageHeader
        title="Audit log"
        description="Every sign-in, pull, push and change, newest first. Shows the last 1,000 events."
      />
      <InputGroup className="max-w-sm">
        <InputGroupInput
          placeholder="Filter by user, action, project or IP"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
      </InputGroup>
      {audit.isPending ? (
        <Skeleton className="h-96 rounded-xl" />
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow>
                <TableHead className="w-32 pl-4">When</TableHead>
                <TableHead>Who</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Target</TableHead>
                <TableHead className="hidden lg:table-cell">Details</TableHead>
                <TableHead className="hidden md:table-cell">IP</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="pl-4 whitespace-nowrap text-muted-foreground">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span>{timeAgo(a.created_at)}</span>
                      </TooltipTrigger>
                      <TooltipContent>{fullDate(a.created_at)}</TooltipContent>
                    </Tooltip>
                  </TableCell>
                  <TableCell>
                    {a.username ? (
                      <span className="inline-flex items-center gap-2">
                        <UserAvatar name={a.username} className="size-5" />
                        {a.username}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant="secondary"
                      className={cn("font-mono text-[11px]", tone(a.action))}
                    >
                      {a.action}
                    </Badge>
                  </TableCell>
                  <TableCell className="max-w-56 truncate font-mono text-[13px]">
                    {a.target}
                  </TableCell>
                  <TableCell className="hidden max-w-64 truncate text-muted-foreground lg:table-cell">
                    {a.detail}
                  </TableCell>
                  <TableCell className="hidden font-mono text-xs text-muted-foreground md:table-cell">
                    {a.ip}
                  </TableCell>
                </TableRow>
              ))}
              {list.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className="py-10 text-center text-muted-foreground"
                  >
                    {q ? "Nothing matches that filter." : "No events yet."}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      )}
    </Page>
  )
}
