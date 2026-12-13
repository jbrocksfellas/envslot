import * as React from "react"
import { CheckIcon, CopyIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

export async function copyText(text: string, label = "Copied to clipboard") {
  await navigator.clipboard.writeText(text)
  toast.success(label)
}

export function CopyButton({
  value,
  label = "Copy",
  size = "icon-sm",
  variant = "ghost",
  className,
}: {
  value: string | (() => string | Promise<string>)
  label?: string
  size?: "icon-xs" | "icon-sm" | "icon"
  variant?: "ghost" | "outline"
  className?: string
}) {
  const [done, setDone] = React.useState(false)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size={size}
          variant={variant}
          className={className}
          aria-label={label}
          onFocus={(e) => {
            if (!e.currentTarget.matches(":focus-visible")) e.preventDefault()
          }}
          onClick={async (e) => {
            e.stopPropagation()
            const text = typeof value === "function" ? await value() : value
            await navigator.clipboard.writeText(text)
            setDone(true)
            setTimeout(() => setDone(false), 1200)
          }}
        >
          {done ? <CheckIcon className="text-success" /> : <CopyIcon />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{done ? "Copied" : label}</TooltipContent>
    </Tooltip>
  )
}

export function Snippet({
  children,
  copy,
}: {
  children: string
  copy?: string
}) {
  return (
    <div className="group relative rounded-lg border bg-muted/50">
      <pre className="overflow-x-auto p-3 pr-10 font-mono text-[13px] leading-relaxed">
        {children}
      </pre>
      <CopyButton
        value={copy ?? children}
        className="absolute top-1.5 right-1.5"
      />
    </div>
  )
}
