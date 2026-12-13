import type { D1Database } from "@cloudflare/workers-types";
import type { DB, Param, RunResult, Stmt } from "./db";

export function d1(db: D1Database): DB {
  const prep = (sql: string, params: Param[]) => db.prepare(sql).bind(...params);
  return {
    async all<T>(sql: string, ...params: Param[]) {
      const res = await prep(sql, params).all<T>();
      return res.results;
    },
    async first<T>(sql: string, ...params: Param[]) {
      return (await prep(sql, params).first<T>()) ?? null;
    },
    async run(sql: string, ...params: Param[]): Promise<RunResult> {
      const res = await prep(sql, params).run();
      return { changes: res.meta.changes ?? 0 };
    },
    async batch(stmts: Stmt[]): Promise<RunResult[]> {
      const res = await db.batch(stmts.map((s) => prep(s.sql, s.params)));
      return res.map((r) => ({ changes: r.meta.changes ?? 0 }));
    },
  };
}
