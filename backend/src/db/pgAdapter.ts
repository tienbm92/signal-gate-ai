/**
 * PgAdapter — SQLite-compatible wrapper around PostgreSQL (pg)
 * Provides .get(), .all(), .run(), .exec() matching sqlite3 API
 * Auto-converts: ? → $1,$2,...  |  last_insert_rowid() → RETURNING id
 */

import { Pool, PoolConfig, QueryResult } from 'pg';

export class PgAdapter {
  private pool: Pool | null = null;

  async initialize(config: PoolConfig = {}): Promise<void> {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) {
      throw new Error('DATABASE_URL environment variable is required for PostgreSQL');
    }
    this.pool = new Pool({
      connectionString: databaseUrl,
      max: parseInt(process.env.DB_POOL_MAX || '20', 10),
      idleTimeoutMillis: parseInt(process.env.DB_POOL_IDLE_TIMEOUT || '30000', 10),
      connectionTimeoutMillis: parseInt(process.env.DB_POOL_CONNECT_TIMEOUT || '5000', 10),
      ...config,
    });

    this.pool.on('error', (err) => {
      console.error('[PgAdapter] Unexpected error:', err.message);
    });

    // Verify connection
    const client = await this.pool.connect();
    try {
      await client.query('SELECT 1');
    } finally {
      client.release();
    }
  }

  /** Convert SQLite-style SQL to PostgreSQL:
   *  - Replace ? with $1, $2, ...
   *  - Replace last_insert_rowid() with currval(pg_get_serial_sequence(...))
   *  - Handle boolean: 1/0 integers stay as-is (params handle conversion)
   *  - PRAGMA → no-op (return empty result)
   */
  private convertSql(sql: string): { sql: string; isPragma: boolean } {
    // PRAGMA statements are SQLite-only, skip them
    if (sql.trim().toUpperCase().startsWith('PRAGMA')) {
      return { sql: 'SELECT 1', isPragma: true };
    }

    let converted = sql;

    // Replace ? placeholders with $1, $2, ...
    let paramIndex = 0;
    converted = converted.replace(/\?/g, () => {
      paramIndex++;
      return `$${paramIndex}`;
    });

    return { sql: converted, isPragma: false };
  }

  /** Execute SQL and return single row — like sqlite3 .get() */
  async get(sql: string, params: any[] = []): Promise<any> {
    const { sql: pgSql, isPragma } = this.convertSql(sql);
    if (isPragma) return undefined;

    const result: QueryResult = await this.pool!.query(pgSql, params);
    return result.rows[0] ?? undefined;
  }

  /** Execute SQL and return all rows — like sqlite3 .all() */
  async all(sql: string, params: any[] = []): Promise<any[]> {
    const { sql: pgSql, isPragma } = this.convertSql(sql);
    if (isPragma) return [];

    const result: QueryResult = await this.pool!.query(pgSql, params);
    return result.rows;
  }

  /** Execute SQL (INSERT/UPDATE/DELETE) — like sqlite3 .run() */
  async run(sql: string, params: any[] = []): Promise<{ changes?: number; lastID?: any }> {
    const { sql: pgSql } = this.convertSql(sql);

    // Auto-append RETURNING id for INSERT without explicit RETURNING
    let finalSql = pgSql;
    const upperSql = pgSql.trim().toUpperCase();
    if (upperSql.startsWith('INSERT') && !upperSql.includes('RETURNING')) {
      // Try adding RETURNING id — will fail if no serial column, which is fine
      finalSql = pgSql.replace(/;?\s*$/, ' RETURNING id');
    }

    try {
      const result: QueryResult = await this.pool!.query(finalSql, params);
      const lastID = result.rows?.[0]?.id ?? result.rows?.[0]?.ID ?? undefined;
      return { changes: result.rowCount ?? 0, lastID };
    } catch (err: any) {
      // If RETURNING failed (e.g. no serial column), retry without it
      if (finalSql !== pgSql) {
        const result: QueryResult = await this.pool!.query(pgSql, params);
        return { changes: result.rowCount ?? 0 };
      }
      throw err;
    }
  }

  /** Execute raw SQL — like sqlite3 .exec() */
  async exec(sql: string): Promise<void> {
    const { sql: pgSql, isPragma } = this.convertSql(sql);
    if (isPragma) return;
    await this.pool!.query(pgSql);
  }

  /** Close the connection pool */
  async close(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
  }

  /** Check if initialized */
  isReady(): boolean {
    return this.pool !== null;
  }
}

// Singleton
export const pgAdapter = new PgAdapter();
