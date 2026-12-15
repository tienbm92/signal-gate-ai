/**
 * Trade Frequency Adjuster — reduces position size during overtrading or heavy losses.
 *
 * Logic:
 * - If trades_last_4h > 10 OR losses_last_4h > 3 → multiplier = 0.5
 * - If trades_last_24h > 20 → multiplier = 0.7
 * - Otherwise → multiplier = 1.0
 *
 * Cached for 5 minutes to avoid excessive DB queries.
 */

import { getPool } from '../db/connection.js';
import { logInfo, logWarn } from '../observation/logger.js';

// ─── Types ─────────────────────────────────────────────────────────────────

export interface TradeFrequencyResult {
  /** Position size multiplier (0.5, 0.7, or 1.0) */
  multiplier: number;
  /** Number of trades in last 4 hours */
  tradesLast4h: number;
  /** Number of losses in last 4 hours */
  lossesLast4h: number;
  /** Number of trades in last 24 hours */
  tradesLast24h: number;
  /** Reason for the multiplier (for logging) */
  reason: string;
}

// ─── Cache ─────────────────────────────────────────────────────────────────

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
let cachedResult: TradeFrequencyResult | null = null;
let cacheTime = 0;

// ─── Public API ────────────────────────────────────────────────────────────

/**
 * Get the trade frequency multiplier based on recent trading activity.
 *
 * @returns TradeFrequencyResult with multiplier and statistics
 */
export async function getTradeFrequencyMultiplier(): Promise<TradeFrequencyResult> {
  const now = Date.now();

  // Return cached result if within TTL
  if (cachedResult && now - cacheTime < CACHE_TTL_MS) {
    return cachedResult;
  }

  try {
    const pool = getPool();

    // Query trades in last 4 hours
    const { rows: rows4h } = await pool.query(`
      SELECT
        COUNT(*) AS total_trades,
        COUNT(CASE WHEN net_pnl_usdt < 0 THEN 1 END) AS loss_trades
      FROM trades
      WHERE created_at::timestamp > NOW() - INTERVAL '4 hours'
    `);

    const tradesLast4h = parseInt(rows4h[0]?.total_trades ?? '0', 10);
    const lossesLast4h = parseInt(rows4h[0]?.loss_trades ?? '0', 10);

    // Query trades in last 24 hours
    const { rows: rows24h } = await pool.query(`
      SELECT COUNT(*) AS total_trades
      FROM trades
      WHERE created_at::timestamp > NOW() - INTERVAL '24 hours'
    `);

    const tradesLast24h = parseInt(rows24h[0]?.total_trades ?? '0', 10);

    // Determine multiplier
    let multiplier = 1.0;
    let reason = 'normal';

    if (tradesLast4h > 10 || lossesLast4h > 3) {
      multiplier = 0.5;
      reason = tradesLast4h > 10
        ? `overtrading: ${tradesLast4h} trades in 4h (>10)`
        : `heavy_losses: ${lossesLast4h} losses in 4h (>3)`;
    } else if (tradesLast24h > 20) {
      multiplier = 0.7;
      reason = `high_activity: ${tradesLast24h} trades in 24h (>20)`;
    }

    const result: TradeFrequencyResult = {
      multiplier,
      tradesLast4h,
      lossesLast4h,
      tradesLast24h,
      reason,
    };

    // Cache the result
    cachedResult = result;
    cacheTime = now;

    if (multiplier !== 1.0) {
      logInfo(`[TradeFrequency] multiplier=${multiplier} — ${reason} (4h: ${tradesLast4h} trades, ${lossesLast4h} losses; 24h: ${tradesLast24h} trades)`);
    }

    return result;
  } catch (err) {
    logWarn('[TradeFrequency] DB query failed, using default multiplier=1.0', err);
    // Return safe default on error
    return {
      multiplier: 1.0,
      tradesLast4h: 0,
      lossesLast4h: 0,
      tradesLast24h: 0,
      reason: 'error_fallback',
    };
  }
}

/**
 * Force reload — clear cache.
 */
export function reloadTradeFrequency(): void {
  cachedResult = null;
  cacheTime = 0;
}
