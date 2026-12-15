import { getPool } from './connection';

export async function gracefulShutdown(timeoutMs: number = 10000): Promise<void> {
  const pool = getPool();
  if (!pool) return;

  console.log('Closing PostgreSQL connection pool...');

  const timeout = setTimeout(() => {
    console.error('PostgreSQL shutdown timeout — forcing close');
    process.exit(1);
  }, timeoutMs);

  try {
    await pool.end();
    clearTimeout(timeout);
    console.log('PostgreSQL pool closed');
  } catch (err) {
    clearTimeout(timeout);
    console.error('Error closing PostgreSQL pool:', err);
  }
}

export function registerShutdownHandlers(timeoutMs?: number): void {
  const handler = async (signal: string) => {
    console.log(`${signal} received — shutting down PostgreSQL`);
    await gracefulShutdown(timeoutMs);
  };

  process.on('SIGTERM', () => handler('SIGTERM'));
  process.on('SIGINT', () => handler('SIGINT'));
}
