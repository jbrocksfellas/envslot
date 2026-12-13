export type Line =
  | { kind: "var"; id: number; prefix: string; key: string; value: string }
  | { kind: "other"; id: number; raw: string }

const VAR_RE = /^(\s*(?:export\s+)?)([A-Za-z_][A-Za-z0-9_.-]*)\s*=(.*)$/

let nextId = 1
export const newId = () => nextId++

export function looksLikeDotenv(name: string, text: string) {
  if (/\.json$|\.ya?ml$|\.toml$|\.pem$|\.key$/i.test(name)) return false
  const lines = text
    .split("\n")
    .filter((l) => l.trim() && !l.trim().startsWith("#"))
  if (lines.length === 0)
    return /(^|[./])env($|\.)/i.test(name) || name.endsWith(".env")
  const matching = lines.filter((l) => VAR_RE.test(l)).length
  return (
    matching / lines.length >= 0.8 &&
    !/\n[ \t]+\S/.test(text.replace(/"[^"]*"/g, ""))
  )
}

export function parse(text: string): Line[] {
  const raw = text.endsWith("\n") ? text.slice(0, -1) : text
  if (raw === "") return []
  return raw.split("\n").map((line) => {
    const m = VAR_RE.exec(line)
    if (m)
      return {
        kind: "var",
        id: newId(),
        prefix: m[1]!,
        key: m[2]!,
        value: m[3]!,
      }
    return { kind: "other", id: newId(), raw: line }
  })
}

export function serialize(lines: Line[], trailingNewline = true) {
  if (lines.length === 0) return ""
  const body = lines
    .map((l) => (l.kind === "var" ? `${l.prefix}${l.key}=${l.value}` : l.raw))
    .join("\n")
  return trailingNewline ? body + "\n" : body
}
