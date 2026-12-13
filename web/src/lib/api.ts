export class ApiError extends Error {
  status: number
  extra: Record<string, unknown>
  constructor(
    status: number,
    message: string,
    extra: Record<string, unknown> = {}
  ) {
    super(message)
    this.status = status
    this.extra = extra
  }
}

type Query = Record<string, string | number | undefined | null>

export async function api<T = unknown>(
  method: string,
  path: string,
  opts: { query?: Query; body?: unknown } = {}
): Promise<T> {
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v !== undefined && v !== null && v !== "") params.set(k, String(v))
  }
  const qs = params.toString()
  const res = await fetch(`/api/v1${path}${qs ? `?${qs}` : ""}`, {
    method,
    credentials: "same-origin",
    headers:
      opts.body === undefined
        ? undefined
        : { "content-type": "application/json" },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  const text = await res.text()
  let data: unknown = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = null
  }
  if (!res.ok) {
    const { error, ...extra } = (data ?? {}) as { error?: string }
    throw new ApiError(
      res.status,
      error ?? `request failed (${res.status})`,
      extra
    )
  }
  return data as T
}

export const isStatus = (err: unknown, status: number) =>
  err instanceof ApiError && err.status === status

export function errorMessage(err: unknown) {
  if (err instanceof Error) return err.message
  return "Something went wrong"
}

export function encodeContent(text: string) {
  const bytes = new TextEncoder().encode(text)
  let bin = ""
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(bin)
}

export function encodeBytes(bytes: Uint8Array) {
  let bin = ""
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(bin)
}

export function decodeContent(b64: string): {
  text: string | null
  bytes: Uint8Array
} {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  if (bytes.includes(0)) return { text: null, bytes }
  try {
    return {
      text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      bytes,
    }
  } catch {
    return { text: null, bytes }
  }
}
