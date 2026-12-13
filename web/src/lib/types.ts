export type Role = "read" | "write" | "admin"
export type Scope = "group" | "project" | "environment"

export interface Me {
  username: string
  is_admin: boolean
  token: { id: number; kind: "session" | "cli" | "machine"; name: string }
}

export interface Group {
  id: number
  slug: string
  name: string
  description: string
  created_at: number
  role?: Role | null
}

export interface Project {
  id: number
  group_id: number | null
  group_slug: string | null
  slug: string
  name: string
  description: string
  created_at: number
  path: string
  role?: Role | null
}

export interface Env {
  id: number
  project_id: number
  slug: string
  name: string
  protected: number
  owner: string | null
  mine: boolean
  created_at: number
  role: Role
}

export type FileKind = "file" | "mcp"

export interface FileEntry {
  name: string
  kind: FileKind
  version: number
  size: number | null
  updated_at: number
  updated_by: string | null
}

export interface FileContent {
  name: string
  kind: FileKind
  version: number
  current_version: number
  content: string
}

export interface FileVersion {
  version: number
  size: number
  message: string
  created_by: string | null
  created_at: number
}

export interface User {
  id: number
  username: string
  is_admin: number
  disabled: number
  created_at: number
}

export interface Grant {
  id: number
  user_id: number
  username: string
  scope: Scope
  scope_id: number
  role: Role
  target: string
  created_at: number
}

export interface Token {
  id: number
  kind: "session" | "cli" | "machine"
  name: string
  environment_id: number | null
  role_cap: "read" | "write" | null
  expires_at: number | null
  last_used_at: number | null
  created_at: number
  target: string | null
  current: number
}

export interface AuditEntry {
  id: number
  username: string
  action: string
  target: string
  detail: string
  ip: string
  created_at: number
}

export interface DeviceRequest {
  user_code: string
  client_name: string
  client_ip: string
  created_at: number
  expires_at: number
}
