import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface DbExecutor {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
  exec(sql: string): Promise<void>;
}

export interface DbClient extends DbExecutor {
  transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  kind: 'pg' | 'pglite';
}

export async function createDbClient(options?: {
  databaseUrl?: string;
  pgliteDir?: string;
}): Promise<DbClient> {
  const databaseUrl = options?.databaseUrl ?? process.env.DATABASE_URL;
  if (databaseUrl && databaseUrl.trim().length > 0) {
    const pool = new pg.Pool({ connectionString: databaseUrl });
    return {
      kind: 'pg',
      async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
        const res = await pool.query(sql, params);
        return { rows: res.rows as T[], rowCount: res.rowCount ?? res.rows.length };
      },
      async exec(sql: string) {
        await pool.query(sql);
      },
      async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
        const client = await pool.connect();
        try {
          await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
          const tx: DbExecutor = {
            async query<R = Record<string, unknown>>(sql: string, params: unknown[] = []) {
              const res = await client.query(sql, params);
              return { rows: res.rows as R[], rowCount: res.rowCount ?? res.rows.length };
            },
            async exec(sql: string) {
              await client.query(sql);
            },
          };
          const result = await fn(tx);
          await client.query('COMMIT');
          return result;
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      },
      async close() {
        await pool.end();
      },
    };
  }

  const pgliteDir = options?.pgliteDir ?? process.env.PGLITE_DATA_DIR ?? './data/pglite';
  if (pgliteDir !== 'memory://') {
    await fs.mkdir(path.resolve(pgliteDir), { recursive: true });
  }
  const pglite = pgliteDir === 'memory://' ? new PGlite() : new PGlite(path.resolve(pgliteDir));
  await pglite.waitReady;

  // Serialize in-process transactions cleanly on single-connection PGlite
  let txQueue: Promise<void> = Promise.resolve();

  return {
    kind: 'pglite',
    async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
      const res = await pglite.query<T>(sql, params);
      return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
    },
    async exec(sql: string) {
      await pglite.exec(sql);
    },
    async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
      let release!: () => void;
      const next = new Promise<void>((resolve) => {
        release = resolve;
      });
      const prev = txQueue;
      txQueue = next;
      await prev;
      try {
        return await pglite.transaction(async (rawTx) => {
          const tx: DbExecutor = {
            async query<R = Record<string, unknown>>(sql: string, params: unknown[] = []) {
              const res = await rawTx.query<R>(sql, params);
              return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
            },
            async exec(sql: string) {
              await rawTx.exec(sql);
            },
          };
          return fn(tx);
        });
      } finally {
        release();
      }
    },
    async close() {
      await pglite.close();
    },
  };
}
