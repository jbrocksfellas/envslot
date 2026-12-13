import * as React from "react"
import { Logo } from "./logo"

export function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-svh flex-col items-center justify-center gap-8 bg-muted/40 p-6">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 [background-image:radial-gradient(circle_at_1px_1px,var(--border)_1px,transparent_0)] [mask-image:radial-gradient(ellipse_at_center,black,transparent_70%)] [background-size:24px_24px] opacity-60"
      />
      <Logo className="relative text-lg" />
      <div className="relative w-full max-w-sm">{children}</div>
    </div>
  )
}
