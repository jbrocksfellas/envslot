import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { DB, Param, RunResult, Stmt } from "./db";

export function openSqlite(path: string): Database {
  const db = new Database(path, { create: true, strict: true });
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 5000");
  return db;
}

export function migrate(db: Database, dir: string): string[] {
  db.exec("CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)");
  const done = new Set(db.query<{ name: string }, []>("SELECT name FROM _migrations").all().map((r) => r.name));
  const applied: string[] = [];
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(name)) continue;
    const sql = readFileSync(join(dir, name), "utf8");
    db.transaction(() => {
      db.exec(sql);
      db.query("INSERT INTO _migrations (name, applied_at) VALUES (?, ?)").run(name, Date.now());
    })();
    applied.push(name);
  }
  return applied;
}

export function bunDB(db: Database): DB {
  return {
    async all<T>(sql: string, ...params: Param[]) {
      return db.query(sql).all(...params) as T[];
    },
    async first<T>(sql: string, ...params: Param[]) {
      return (db.query(sql).get(...params) as T | null) ?? null;
    },
    async run(sql: string, ...params: Param[]): Promise<RunResult> {
      return { changes: db.query(sql).run(...params).changes };
    },
    async batch(stmts: Stmt[]): Promise<RunResult[]> {
      return db.transaction(() => stmts.map((s) => ({ changes: db.query(s.sql).run(...s.params).changes })))();
    },
  };
}
