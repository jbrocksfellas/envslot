const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" })
const dtf = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
})

export function timeAgo(ms: number | null | undefined) {
  if (!ms) return "never"
  const diff = (ms - Date.now()) / 1000
  const abs = Math.abs(diff)
  if (abs < 45) return "just now"
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["minute", 60],
    ["hour", 3600],
    ["day", 86400],
    ["week", 604800],
    ["month", 2592000],
    ["year", 31536000],
  ]
  let unit: Intl.RelativeTimeFormatUnit = "minute"
  let div = 60
  for (const [u, d] of units) {
    if (abs >= d) {
      unit = u
      div = d
    }
  }
  return rtf.format(Math.round(diff / div), unit)
}

export const fullDate = (ms: number | null | undefined) =>
  ms ? dtf.format(ms) : ""

export function fileSize(n: number | null | undefined) {
  if (n === null || n === undefined) return "—"
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

export const initials = (name: string) =>
  name
    .split(/[\s._@-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("") || "?"

const HUES = [262, 200, 160, 25, 330, 290, 45, 180]
export function hueFor(text: string) {
  let h = 0
  for (const c of text) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return HUES[h % HUES.length]!
}

export const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
