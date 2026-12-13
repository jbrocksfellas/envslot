import { LockIcon, ShieldIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import type { Role } from "@/lib/types"

const ROLE_STYLE: Record<Role, string> = {
  read: "bg-muted text-muted-foreground",
  write: "bg-brand/10 text-brand",
  admin: "bg-warning/15 text-warning",
}

export function RoleBadge({
  role,
  className,
}: {
  role: Role | null | undefined
  className?: string
}) {
  if (!role) return null
  return (
    <Badge
      variant="secondary"
      className={cn("capitalize", ROLE_STYLE[role], className)}
    >
      {role === "admin" && <ShieldIcon />}
      {role}
    </Badge>
  )
}

export function ProtectedBadge({ className }: { className?: string }) {
  return (
    <Badge
      variant="secondary"
      className={cn("bg-warning/15 text-warning", className)}
    >
      <LockIcon />
      Protected
    </Badge>
  )
}
