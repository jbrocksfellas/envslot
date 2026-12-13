import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { hueFor, initials } from "@/lib/format"
import { cn } from "@/lib/utils"

export function UserAvatar({
  name,
  className,
}: {
  name: string
  className?: string
}) {
  const hue = hueFor(name)
  return (
    <Avatar className={cn("size-6", className)}>
      <AvatarFallback
        className="text-[10px] font-semibold"
        style={{
          background: `oklch(0.9 0.06 ${hue})`,
          color: `oklch(0.35 0.12 ${hue})`,
        }}
      >
        {initials(name)}
      </AvatarFallback>
    </Avatar>
  )
}

export function ProjectAvatar({
  name,
  className,
}: {
  name: string
  className?: string
}) {
  const hue = hueFor(name)
  return (
    <div
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-lg text-sm font-semibold",
        className
      )}
      style={{
        background: `oklch(0.62 0.16 ${hue} / 0.14)`,
        color: `oklch(0.55 0.17 ${hue})`,
      }}
      aria-hidden
    >
      {initials(name)}
    </div>
  )
}
