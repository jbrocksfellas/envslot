import { cn } from "@/lib/utils"

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      className={cn("size-6 text-brand", className)}
      aria-hidden
    >
      <rect
        x="3"
        y="5"
        width="26"
        height="22"
        rx="5"
        stroke="currentColor"
        strokeWidth="2.5"
      />
      <rect
        x="8"
        y="11"
        width="16"
        height="3.5"
        rx="1.75"
        fill="currentColor"
      />
      <rect
        x="8"
        y="17.5"
        width="10"
        height="3.5"
        rx="1.75"
        fill="currentColor"
        opacity=".55"
      />
    </svg>
  )
}

export function Logo({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 font-semibold tracking-tight",
        className
      )}
    >
      <LogoMark />
      envslot
    </span>
  )
}
