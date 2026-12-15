import { Pool, PoolConfig } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';

let pool: Pool | null = null;

export function getPool(): Pool {
  if (pool) return pool;

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL environment variable is required');
  }

  const poolConfig: PoolConfig = {
    connectionString: databaseUrl,
    max: parseInt(process.env.DB_POOL_MAX || '20', 10),
    idleTimeoutMillis: parseInt(process.env.DB_POOL_IDLE_TIMEOUT || '30000', 10),
    connectionTimeoutMillis: parseInt(process.env.DB_POOL_CONNECT_TIMEOUT || '5000', 10),
  };

  pool = new Pool(poolConfig);

  pool.on('error', (err) => {
    console.error('Unexpected PostgreSQL error:', err.message);
  });

  pool.on('connect', () => {
    console.debug('PostgreSQL connection established');
  });

  return pool;
}

/**
 * SQLite-compatible wrapper around PostgreSQL pool.
 * Provides .get(), .all(), .run(), .exec() matching sqlite3 API.
 * Auto-converts ? -> $1,$2,...
 */
class SqliteCompatDb {
  private p: Pool;

  constructor(pool: Pool) {
    this.p = pool;
  }

  /** Convert SQL ? placeholders to $1,$2,... */
  private convertSql(sql: string, params: any[]): string {
    let idx = 1;
    return sql.replace(/\?/g, () => `$${idx++}`);
  }

  /** Get single row */
  async get(sql: string, params: any[] = []): Promise<any> {
    const result = await this.p.query(this.convertSql(sql, params), params);
    return result.rows[0] || null;
  }

  /** Get all rows */
  async all(sql: string, params: any[] = []): Promise<any[]> {
    const result = await this.p.query(this.convertSql(sql, params), params);
    return result.rows;
  }

  /** Run statement (no return value) */
  async run(sql: string, params: any[] = []): Promise<{ lastID?: number; changes?: number }> {
    const result = await this.p.query(this.convertSql(sql, params), params);
    return { lastID: parseInt(result.rows[0]?.id ?? '0', 10), changes: result.rowCount ?? 0 };
  }

  /** Execute raw SQL (no params) */
  async exec(sql: string): Promise<void> {
    await this.p.query(sql);
  }

  /** Close pool (no-op) */
  close() { /* no-op */ }

  /** Get underlying pool */
  getPool(): Pool {
    return this.p;
  }
}

// Singleton
let sqliteDb: SqliteCompatDb | null = null;

/** SQLite-compatible DB (.get/.all/.run/.exec) for legacy code */
export function getSqliteCompat(): SqliteCompatDb {
  if (!sqliteDb) {
    sqliteDb = new SqliteCompatDb(getPool());
  }
  return sqliteDb;
}

/** Drizzle ORM instance for typed queries */
export function getDb(): any {
  return drizzle(getPool());
}

/** Alias for Drizzle (explicit) */
export function getDrizzle(): any {
  return drizzle(getPool());
}

export async function testConnection(): Promise<void> {
  const p = getPool();
  const client = await p.connect();
  try {
    const result = await client.query('SELECT NOW()');
    console.log(`PostgreSQL connected: ${result.rows[0].now}`);
  } finally {
    client.release();
  }
}
