import type { Queryable } from "./db";

/**
 * Column kinds. `date` is read back as YYYY-MM-DD text (never a JS Date, which would shift with the
 * server's time zone), `num` as a JS number, `time` (timestamptz) as an ISO string.
 */
export type ColumnType = "text" | "int" | "num" | "date" | "time" | "bool" | "json";

export type Columns<T> = { [K in keyof T]-?: ColumnType };

export interface FindOptions {
  /** Trusted SQL written by module code, e.g. "line_no" or "created_at desc". */
  orderBy?: string;
  lock?: boolean;
  limit?: number;
  offset?: number;
}

export interface Table<T> {
  readonly name: string;
  /** The select list for this table under `alias`, with each column renamed to its camelCase key. */
  cols(alias?: string): string;
  /** Converts a row selected with `cols()` into T. */
  map(row: any): T;
  insert(q: Queryable, values: Partial<T>): Promise<T>;
  insertMany(q: Queryable, rows: Partial<T>[]): Promise<T[]>;
  /** Updates the rows matching `where` (which must not be empty) and returns them. */
  update(q: Queryable, where: Partial<T>, values: Partial<T>): Promise<T[]>;
  find(q: Queryable, where: Partial<T>, options?: FindOptions): Promise<T[]>;
  one(q: Queryable, where: Partial<T>, options?: { lock?: boolean }): Promise<T | null>;
  remove(q: Queryable, where: Partial<T>): Promise<number>;
  /** The SQL column name of a key, e.g. "grandTotal" → "grand_total". */
  column(key: keyof T): string;
}

export const snake = (key: string) => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

const CAST: Record<ColumnType, string> = {
  text: "",
  int: "::int",
  num: "::float8",
  date: "::text",
  time: "",
  bool: "",
  json: "",
};

/** Describes a table once, so every module reads and writes rows the same way. */
export function defineTable<T>(name: string, columns: Columns<T>): Table<T> {
  const entries = Object.entries(columns as Record<string, ColumnType>).map(([key, type]) => ({
    key,
    column: snake(key),
    type,
  }));
  const byKey = new Map(entries.map((e) => [e.key, e]));

  const spec = (key: string) => {
    const e = byKey.get(key);
    if (!e) throw new Error(`${name} has no column for "${key}".`);
    return e;
  };

  const encode = (type: ColumnType, value: unknown) =>
    type === "json" && value !== null && value !== undefined ? JSON.stringify(value) : value;
  const placeholder = (type: ColumnType, n: number) => (type === "json" ? `$${n}::jsonb` : `$${n}`);

  function cols(alias: string = name) {
    return entries.map((e) => `${alias}.${e.column}${CAST[e.type]} as "${e.key}"`).join(", ");
  }

  function map(row: any): T {
    const out: Record<string, unknown> = {};
    for (const e of entries) {
      let v = row[e.key];
      if (v !== null && v !== undefined) {
        if (e.type === "num" || e.type === "int") v = Number(v);
        else if (e.type === "time") v = new Date(v).toISOString();
        else if (e.type === "json" && typeof v === "string") v = JSON.parse(v);
        else if (e.type === "date" && v instanceof Date) v = v.toISOString().slice(0, 10);
      }
      out[e.key] = v ?? null;
    }
    return out as T;
  }

  function conditions(where: Partial<T>, params: unknown[]) {
    const parts: string[] = [];
    for (const [key, value] of Object.entries(where as Record<string, unknown>)) {
      if (value === undefined) continue;
      const e = spec(key);
      if (value === null) parts.push(`${e.column} is null`);
      else {
        params.push(encode(e.type, value));
        parts.push(`${e.column} = ${placeholder(e.type, params.length)}`);
      }
    }
    return parts;
  }

  async function insertMany(q: Queryable, rows: Partial<T>[]): Promise<T[]> {
    const out: T[] = [];
    for (const values of rows) {
      const params: unknown[] = [];
      const names: string[] = [];
      const holes: string[] = [];
      for (const [key, value] of Object.entries(values as Record<string, unknown>)) {
        if (value === undefined) continue;
        const e = spec(key);
        params.push(encode(e.type, value));
        names.push(e.column);
        holes.push(placeholder(e.type, params.length));
      }
      const sql = names.length
        ? `insert into ${name} as t (${names.join(", ")}) values (${holes.join(", ")}) returning ${cols("t")}`
        : `insert into ${name} as t default values returning ${cols("t")}`;
      const { rows: inserted } = await q.query(sql, params);
      out.push(map(inserted[0]));
    }
    return out;
  }

  const table: Table<T> = {
    name,
    cols,
    map,
    column: (key) => spec(key as string).column,
    insertMany,
    async insert(q, values) {
      const [row] = await insertMany(q, [values]);
      return row!;
    },
    async update(q, where, values) {
      const params: unknown[] = [];
      const sets: string[] = [];
      for (const [key, value] of Object.entries(values as Record<string, unknown>)) {
        if (value === undefined) continue;
        const e = spec(key);
        params.push(encode(e.type, value));
        sets.push(`${e.column} = ${placeholder(e.type, params.length)}`);
      }
      const conds = conditions(where, params);
      if (!conds.length) throw new Error(`Refusing to update every row of ${name}.`);
      if (!sets.length) return table.find(q, where);
      const { rows } = await q.query(
        `update ${name} as t set ${sets.join(", ")} where ${conds.join(" and ")} returning ${cols("t")}`,
        params,
      );
      return rows.map(map);
    },
    async find(q, where, options = {}) {
      const params: unknown[] = [];
      const conds = conditions(where, params);
      let sql = `select ${cols("t")} from ${name} t`;
      if (conds.length) sql += ` where ${conds.join(" and ")}`;
      if (options.orderBy) sql += ` order by ${options.orderBy}`;
      if (options.limit) sql += ` limit ${Math.floor(options.limit)}`;
      if (options.offset) sql += ` offset ${Math.floor(options.offset)}`;
      if (options.lock) sql += " for update";
      const { rows } = await q.query(sql, params);
      return rows.map(map);
    },
    async one(q, where, options = {}) {
      const rows = await table.find(q, where, { lock: options.lock, limit: 2 });
      return rows[0] ?? null;
    },
    async remove(q, where) {
      const params: unknown[] = [];
      const conds = conditions(where, params);
      if (!conds.length) throw new Error(`Refusing to delete every row of ${name}.`);
      const { rows } = await q.query(`delete from ${name} where ${conds.join(" and ")} returning 1`, params);
      return rows.length;
    },
  };
  return table;
}
