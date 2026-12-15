/**
 * Integration Test Database Setup
 * 
 * Provides real DB connection for integration tests.
 * Uses transaction rollback pattern for test isolation.
 * 
 * Setup:
 * 1. Create test database: createdb signal_gate_test
 * 2. Run migrations on test DB
 * 3. Set DATABASE_URL and TEST_DATABASE_URL to test DB
 */

import { Pool, PoolClient } from 'pg';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import * as schema from './schema';

const TEST_DB_URL = process.env.TEST_DATABASE_URL || 'postgresql://localhost:5432/signal_gate_test';

let testPool: Pool | null = null;
let testClient: PoolClient | null = null;
let testDb: NodePgDatabase<typeof schema> | null = null;

/**
 * Get test database connection (shared across tests)
 */
export function getTestDb(): NodePgDatabase<typeof schema> {
  if (!testDb) {
    testPool = new Pool({ connectionString: TEST_DB_URL, max: 1 });
    testDb = drizzle(testPool, { schema });
  }
  return testDb;
}

/**
 * Wrap test in transaction with automatic rollback
 * Usage: await withTransaction(async (db) => { ... });
 */
export async function withTransaction<T>(
  fn: (db: NodePgDatabase<typeof schema>) => Promise<T>
): Promise<T> {
  const pool = new Pool({ connectionString: TEST_DB_URL, max: 1 });
  const client = await pool.connect();
  
  try {
    await client.query('BEGIN');
    const db = drizzle(client, { schema });
    const result = await fn(db);
    await client.query('ROLLBACK');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

/**
 * Clean data tables (keep users table intact)
 */
export async function cleanDatabase(): Promise<void> {
  const db = getTestDb();
  
  // Only clean data tables, not users
  const tables = [
    'symbol_cooldowns',
    'trades',
    'positions',
    'predictions',
    'symbol_profiles',
    'user_preferences',
    'user_configs',
    'user_exchanges',
  ];

  for (const table of tables) {
    await db.execute(sql.raw(`TRUNCATE TABLE ${table} CASCADE`));
  }
}

/**
 * Setup test database (create tables + seed test user)
 */
export async function setupTestDatabase(): Promise<void> {
  const pool = new Pool({ connectionString: TEST_DB_URL });
  
  try {
    await pool.query('SELECT NOW()');
    console.log('✓ Test database connected');
    
    // Insert test user if not exists (for FK constraints)
    await pool.query(`
      INSERT INTO users (id, telegram_user_id, telegram_username, telegram_display_name, role, status)
      VALUES ('test-user', 'test-telegram-user', 'testuser', 'Test User', 'user', 'active')
      ON CONFLICT (id) DO NOTHING
    `);
    // Also seed 'default' user — used by updateExit fallback paths
    await pool.query(`
      INSERT INTO users (id, telegram_user_id, telegram_username, telegram_display_name, role, status)
      VALUES ('default', 'default-telegram', 'defaultuser', 'Default User', 'user', 'active')
      ON CONFLICT (id) DO NOTHING
    `);
    console.log('✓ Test users seeded');
  } catch (error) {
    console.error('✗ Test database setup failed:', error);
    throw error;
  } finally {
    await pool.end();
  }
}

/**
 * Teardown test database connection
 */
export async function teardownTestDatabase(): Promise<void> {
  if (testClient) {
    testClient.release();
    testClient = null;
  }
  if (testPool) {
    await testPool.end();
    testPool = null;
  }
  testDb = null;
}

/**
 * Seed test data for integration tests
 */
export async function seedTestData(data: {
  symbols?: Array<{ symbol: string; longWinRate: number; shortWinRate: number; totalTrades: number }>;
}) {
  const db = getTestDb();

  if (data.symbols) {
    for (const symbol of data.symbols) {
      const id = `test-${symbol.symbol}-${Date.now()}`;
      await db.insert(schema.symbolProfiles)
        .values({
          id,
          userId: 'test-user',
          exchange: 'binance',
          symbol: symbol.symbol,
          displayName: symbol.symbol,
          longWinRate: symbol.longWinRate.toString(),
          shortWinRate: symbol.shortWinRate.toString(),
          totalTrades: symbol.totalTrades,
          totalWins: Math.round(symbol.totalTrades * symbol.longWinRate),
          totalLosses: Math.round(symbol.totalTrades * (1 - symbol.longWinRate)),
          totalPnlUsdt: '0',
          lastTradeAt: new Date().toISOString(),
        })
        .onConflictDoNothing();
    }
  }
}
