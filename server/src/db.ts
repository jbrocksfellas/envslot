export type Param = string | number | null;

export interface Stmt {
  sql: string;
  params: Param[];
}

export interface RunResult {
  changes: number;
}

export interface DB {
  all<T>(sql: string, ...params: Param[]): Promise<T[]>;
  first<T>(sql: string, ...params: Param[]): Promise<T | null>;
  run(sql: string, ...params: Param[]): Promise<RunResult>;
  batch(stmts: Stmt[]): Promise<RunResult[]>;
}

export const stmt = (sql: string, ...params: Param[]): Stmt => ({ sql, params });
