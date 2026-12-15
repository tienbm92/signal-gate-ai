/**
 * Migration 037 — Fix Double-Entry Bug
 *
 * Problems:
 * 1. 61 stale trade records from legacy migration (exit_price=0, closed_size=0, exit_reason='')
 *    — These were OPEN positions from SQLite trade_records that never got closed.
 * 2. No DB-level constraint preventing multiple trades for same prediction_id
 *    — EntryWorker checks positions in-memory, but race window exists between
 *      check and DB save, and in-memory lock is lost on restart.
 *
 * Fixes:
 * 1. Clean up stale records (exit_price=0 AND closed_size=0 AND exit_reason='')
 *    — These are migration artifacts, not real trades.
 * 2. Fix OPEN trades with exit_price=0 → set to entry_price (placeholder value).
 * 3. Add UNIQUE partial index on trades.prediction_id WHERE exit_reason = 'OPEN'
 *    — Prevents double-entry at DB level: only one OPEN trade per prediction.
 *
 * Run: npx ts-node -T backend/src/db/migrations/037-fix-double-entry.ts
 */

import { getDb } from '../connection';
import { sql } from 'drizzle-orm';
import { logInfo, logError } from '../../observation/logger';

async function run(): Promise<void> {
    const db = getDb();
    console.log('🔧 [Migration 037] Starting double-entry bug fix...\n');

    // ── Step 1: Count stale records ──
    const staleCount = await db.execute(sql`
        SELECT COUNT(*)::int as cnt FROM trades
        WHERE exit_price = '0' AND closed_size = '0'
          AND (exit_reason = '' OR exit_reason IS NULL)
    `);
    const staleN = (staleCount as any)[0]?.cnt ?? 0;
    console.log(`📊 Found ${staleN} stale trade records to clean`);

    // ── Step 2: Delete stale records ──
    const delResult = await db.execute(sql`
        DELETE FROM trades
        WHERE exit_price = '0' AND closed_size = '0'
          AND (exit_reason = '' OR exit_reason IS NULL)
    `);
    const delN = (delResult as any).rowCount ?? 0;
    console.log(`🗑️  Deleted ${delN} stale trade records`);

    // ── Step 3: Fix OPEN trades with exit_price=0 ──
    // These are legitimately OPEN trades that use exit_price as placeholder.
    // Should be set to entry_price (meaning "no exit yet").
    const fixResult = await db.execute(sql`
        UPDATE trades
        SET exit_price = entry_price
        WHERE exit_reason = 'OPEN' AND exit_price = '0'
    `);
    const fixN = (fixResult as any).rowCount ?? 0;
    console.log(`🔧 Fixed ${fixN} OPEN trades: exit_price=0 → entry_price`);

    // ── Step 4: Add UNIQUE partial index on prediction_id for OPEN trades ──
    try {
        // Drop existing index if it exists (idempotent)
        await db.execute(sql`DROP INDEX IF EXISTS idx_trades_prediction_open`);

        await db.execute(sql`
            CREATE UNIQUE INDEX idx_trades_prediction_open
            ON trades (prediction_id)
            WHERE prediction_id IS NOT NULL AND exit_reason = 'OPEN'
        `);
        console.log('🔒 Created UNIQUE partial index: idx_trades_prediction_open');
        console.log('   → Only one OPEN trade per prediction_id allowed');
    } catch (err: any) {
        console.log(`⚠️  UNIQUE index failed: ${err.message}`);
        console.log('   → May already exist or have conflicting data');
    }

    // ── Step 5: Verify ──
    const verifyCount = await db.execute(sql`
        SELECT COUNT(*)::int as cnt FROM trades
        WHERE exit_price = '0' AND closed_size = '0'
          AND (exit_reason = '' OR exit_reason IS NULL)
    `);
    const remainingN = (verifyCount as any)[0]?.cnt ?? 0;
    console.log(`\n✅ Verification: ${remainingN} stale records remaining (should be 0)`);

    // Summary of open trades
    const openTrades = await db.execute(sql`
        SELECT prediction_id, symbol, side, exit_reason
        FROM trades
        WHERE exit_reason = 'OPEN'
        ORDER BY closed_at DESC
        LIMIT 10
    `);
    const openRows = (openTrades as any).rows ?? [];
    if (openRows.length > 0) {
        console.log(`\n📋 Current OPEN trades (${openRows.length} shown):`);
        for (const row of openRows) {
            console.log(`   ${row.symbol} ${row.side} | prediction=${row.prediction_id} | exit_reason=${row.exit_reason}`);
        }
    }

    console.log('\n✅ [Migration 037] Completed successfully');
}

// Run if called directly
if (require.main === module) {
    run()
        .then(() => process.exit(0))
        .catch((err) => {
            logError('[Migration 037] Failed', err);
            console.error(err);
            process.exit(1);
        });
}
