export const MCP_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TYPES = ["stdio", "http", "sse"] as const;
const FIELDS: Record<(typeof TYPES)[number], string[]> = {
  stdio: ["type", "command", "args", "env"],
  http: ["type", "url", "headers"],
  sse: ["type", "url", "headers"],
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function stringMap(v: unknown, where: string) {
  if (v === undefined) return;
  if (!isObject(v) || Object.values(v).some((x) => typeof x !== "string")) throw new Error(`${where} must be an object of strings`);
}

export function validateMcp(bytes: Uint8Array): string | null {
  let doc: unknown;
  try {
    doc = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return "MCP servers must be valid JSON";
  }
  try {
    if (!isObject(doc) || Object.keys(doc).some((k) => k !== "servers") || !isObject(doc.servers))
      throw new Error('MCP servers must look like {"servers": {...}}');
    for (const [name, s] of Object.entries(doc.servers)) {
      if (!MCP_NAME_RE.test(name)) throw new Error(`server name "${name}" may only use letters, digits, _ and -`);
      if (!isObject(s)) throw new Error(`server "${name}" must be an object`);
      const type = s.type as (typeof TYPES)[number];
      if (!TYPES.includes(type)) throw new Error(`server "${name}": type must be stdio, http or sse`);
      const extra = Object.keys(s).filter((k) => !FIELDS[type].includes(k));
      if (extra.length) throw new Error(`server "${name}": unknown field${extra.length > 1 ? "s" : ""} ${extra.join(", ")} for type ${type}`);
      if (type === "stdio") {
        if (typeof s.command !== "string" || !s.command.trim()) throw new Error(`server "${name}": command is required`);
        if (s.args !== undefined && (!Array.isArray(s.args) || s.args.some((a) => typeof a !== "string")))
          throw new Error(`server "${name}": args must be a list of strings`);
        stringMap(s.env, `server "${name}": env`);
      } else {
        if (typeof s.url !== "string" || !/^https?:\/\/\S+$/.test(s.url)) throw new Error(`server "${name}": url must start with http:// or https://`);
        stringMap(s.headers, `server "${name}": headers`);
      }
    }
  } catch (e) {
    return (e as Error).message;
  }
  return null;
}
