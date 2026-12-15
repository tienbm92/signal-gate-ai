/**
 * BalanceSnapshotWorker — Record balance snapshots every cycle
 *
 * Purpose: Record balance snapshots to `balance_snapshots` table so that
 * daily PnL% calculations have accurate starting balance references.
 *
 * Called from EntryWorker getBalance() after balance is fetched.
 * Uses direct SQL INSERT into balance_snapshots.
 *
 * Table schema:
 *   id (text PK), user_id, exchange, total_balance_usdt, available_usdt,
 *   unrealized_pnl_usdt, peak_balance_usdt, drawdown_from_peak_pct,
 *   snapshot_type ('cycle'|'daily'), created_at
 */

import { getPool } from '../db/connection';
import { logInfo, logWarn, logError } from '../observation/logger';

const USER_ID = 'default';
const EXCHANGE = 'binance';

export class BalanceSnapshotWorker {
    private lastSnapshotMs = 0;
    private readonly MIN_INTERVAL_MS = 2 * 60 * 1000; // Min 2 min between snapshots

    /**
     * Record a balance snapshot.
     * Accepts pre-fetched balance values (no extra API call).
     * Skips if called too frequently (MIN_INTERVAL_MS).
     * Returns true if snapshot was recorded, false if skipped.
     */
    async recordSnapshot(totalUsdt: number, freeUsdt: number): Promise<boolean> {
        const now = Date.now();
        if (now - this.lastSnapshotMs < this.MIN_INTERVAL_MS) {
            return false;
        }

        if (totalUsdt <= 0) {
            logWarn('[BalanceSnapshotWorker] Balance is zero or negative, skipping snapshot');
            return false;
        }

        try {
            const pool = getPool();

            // Check if today's daily snapshot already exists
            const dailyCheck = await pool.query(`
                SELECT id FROM balance_snapshots
                WHERE user_id = $1 AND snapshot_type = 'daily'
                  AND created_at::timestamp >= DATE_TRUNC('day', NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')
                LIMIT 1
            `, [USER_ID]);

            const snapshotType = (dailyCheck.rows?.length ?? 0) > 0 ? 'cycle' : 'daily';

            // Insert snapshot
            const id = `snap-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;
            await pool.query(`
                INSERT INTO balance_snapshots (
                    id, user_id, exchange, total_balance_usdt, available_usdt,
                    unrealized_pnl_usdt, peak_balance_usdt, drawdown_from_peak_pct,
                    snapshot_type, created_at
                ) VALUES ($1, $2, $3, $4, $5, 0, 0, 0, $6, NOW())
            `, [id, USER_ID, EXCHANGE, totalUsdt, freeUsdt, snapshotType]);

            this.lastSnapshotMs = now;
            logInfo(
                `[BalanceSnapshotWorker] Snapshot recorded: $${totalUsdt.toFixed(2)} USDT (type: ${snapshotType})`,
            );
            return true;
        } catch (err: any) {
            logError(`[BalanceSnapshotWorker] Failed to record snapshot: ${err.message}`);
            return false;
        }
    }
}
