import { useQuery } from "@tanstack/react-query"
import { api } from "./api"
import type {
  AuditEntry,
  Env,
  FileContent,
  FileEntry,
  FileVersion,
  Grant,
  Group,
  Me,
  Project,
  Token,
  User,
} from "./types"

export const keys = {
  me: ["me"] as const,
  groups: ["groups"] as const,
  group: (slug: string) => ["group", slug] as const,
  projects: ["projects"] as const,
  project: (path: string) => ["project", path] as const,
  envs: (path: string) => ["envs", path] as const,
  files: (path: string, env: string) => ["files", path, env] as const,
  file: (path: string, env: string, name: string, version?: number) =>
    ["file", path, env, name, version ?? "current"] as const,
  history: (path: string, env: string, name: string) =>
    ["history", path, env, name] as const,
  users: ["users"] as const,
  grants: ["grants"] as const,
  tokens: ["tokens"] as const,
  audit: ["audit"] as const,
}

export const useMe = () =>
  useQuery({
    queryKey: keys.me,
    queryFn: () => api<Me>("GET", "/me"),
    staleTime: 60_000,
  })
export const useGroups = () =>
  useQuery({
    queryKey: keys.groups,
    queryFn: () => api<Group[]>("GET", "/groups"),
  })
export const useGroup = (slug: string) =>
  useQuery({
    queryKey: keys.group(slug),
    queryFn: () => api<Group>("GET", `/groups/${encodeURIComponent(slug)}`),
  })
export const useProjects = () =>
  useQuery({
    queryKey: keys.projects,
    queryFn: () => api<Project[]>("GET", "/projects"),
  })
export const useProject = (path: string) =>
  useQuery({
    queryKey: keys.project(path),
    queryFn: () =>
      api<Project>("GET", "/project", { query: { project: path } }),
  })
export const useEnvs = (path: string) =>
  useQuery({
    queryKey: keys.envs(path),
    queryFn: () => api<Env[]>("GET", "/envs", { query: { project: path } }),
  })
export const useFiles = (path: string, env: string, enabled = true) =>
  useQuery({
    queryKey: keys.files(path, env),
    queryFn: () =>
      api<FileEntry[]>("GET", "/files", { query: { project: path, env } }),
    enabled,
  })
export const useFile = (
  path: string,
  env: string,
  name: string,
  version?: number,
  enabled = true
) =>
  useQuery({
    queryKey: keys.file(path, env, name, version),
    queryFn: () =>
      api<FileContent>("GET", "/file", {
        query: { project: path, env, name, version },
      }),
    enabled,
    staleTime: version ? Infinity : 0,
  })
export const useHistory = (path: string, env: string, name: string) =>
  useQuery({
    queryKey: keys.history(path, env, name),
    queryFn: () =>
      api<FileVersion[]>("GET", "/history", {
        query: { project: path, env, name },
      }),
  })
export const useUsers = (enabled = true) =>
  useQuery({
    queryKey: keys.users,
    queryFn: () => api<User[]>("GET", "/users"),
    enabled,
  })
export const useGrants = (enabled = true) =>
  useQuery({
    queryKey: keys.grants,
    queryFn: () => api<Grant[]>("GET", "/grants"),
    enabled,
  })
export const useTokens = () =>
  useQuery({
    queryKey: keys.tokens,
    queryFn: () => api<Token[]>("GET", "/tokens"),
  })
export const useAudit = () =>
  useQuery({
    queryKey: keys.audit,
    queryFn: () =>
      api<AuditEntry[]>("GET", "/audit", { query: { limit: 1000 } }),
  })
