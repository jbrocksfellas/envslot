import { diffLines } from "diff"
import { cn } from "@/lib/utils"

type Row = {
  kind: "same" | "add" | "del"
  text: string
  a?: number
  b?: number
}

function rows(oldText: string, newText: string): Row[] {
  const out: Row[] = []
  let a = 1
  let b = 1
  for (const part of diffLines(oldText, newText)) {
    const lines = part.value.split("\n")
    if (lines[lines.length - 1] === "") lines.pop()
    for (const text of lines) {
      if (part.added) out.push({ kind: "add", text, b: b++ })
      else if (part.removed) out.push({ kind: "del", text, a: a++ })
      else out.push({ kind: "same", text, a: a++, b: b++ })
    }
  }
  return out
}

export function DiffView({
  oldText,
  newText,
}: {
  oldText: string
  newText: string
}) {
  const list = rows(oldText, newText)
  const added = list.filter((r) => r.kind === "add").length
  const removed = list.filter((r) => r.kind === "del").length
  if (!added && !removed)
    return (
      <div className="p-8 text-center text-sm text-muted-foreground">
        These versions are identical.
      </div>
    )
  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-3 border-b px-4 py-2 font-mono text-xs">
        <span className="text-success">+{added}</span>
        <span className="text-destructive">−{removed}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse font-mono text-[13px] leading-6">
          <tbody>
            {list.map((r, i) => (
              <tr
                key={i}
                className={cn(
                  r.kind === "add" && "bg-success/10",
                  r.kind === "del" && "bg-destructive/10"
                )}
              >
                <td className="w-10 px-2 text-right text-muted-foreground/60 select-none">
                  {r.a ?? ""}
                </td>
                <td className="w-10 px-2 text-right text-muted-foreground/60 select-none">
                  {r.b ?? ""}
                </td>
                <td
                  className={cn(
                    "w-5 text-center select-none",
                    r.kind === "add" && "text-success",
                    r.kind === "del" && "text-destructive"
                  )}
                >
                  {r.kind === "add" ? "+" : r.kind === "del" ? "−" : ""}
                </td>
                <td className="pr-4 break-all whitespace-pre-wrap">
                  {r.text || " "}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
