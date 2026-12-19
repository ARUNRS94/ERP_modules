/** The part of a pg Client the modules need. PGlite, Neon's driver and node-postgres all fit. */
export interface Queryable {
  query(text: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

/** The part of a pg Pool the modules need. */
export interface Pool extends Queryable {
  connect(): Promise<Queryable & { release(error?: boolean): void }>;
}

/**
 * How a module talks to the database. Build one from a pool with `toDb(pool)`, or from an open
 * transaction with `inTransaction(client)` to run several modules' changes in one transaction.
 */
export interface Db {
  query(text: string, params?: unknown[]): Promise<{ rows: any[] }>;
  /** Runs `run` in a transaction. Inside `inTransaction`, it joins the transaction already open. */
  tx<T>(run: (q: Queryable) => Promise<T>): Promise<T>;
}

const isDb = (source: Pool | Db): source is Db => typeof (source as Db).tx === "function";

/** Accepts a pg Pool (or anything shaped like one) or a Db, and returns a Db. */
export function toDb(source: Pool | Db): Db {
  if (isDb(source)) return source;
  const pool = source;
  return {
    query: (text, params) => pool.query(text, params),
    async tx(run) {
      const client = await pool.connect();
      let broken = false;
      try {
        await client.query("begin");
        const result = await run(client);
        await client.query("commit");
        return result;
      } catch (error) {
        await client.query("rollback").catch(() => (broken = true));
        throw error;
      } finally {
        client.release(broken);
      }
    },
  };
}

/**
 * A Db bound to a transaction that is already open. Every module built on it writes inside that
 * transaction, so a quotation, the order made from it and the audit records commit or fail together.
 */
export function inTransaction(client: Queryable): Db {
  return { query: (text, params) => client.query(text, params), tx: (run) => run(client) };
}
