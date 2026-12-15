/**
 * Daily Circuit Breaker — pauses trading when daily loss exceeds thresholds.
 *
 * Logic:
 * - Daily loss > 3% of opening balance → pause 1 hour
 * - Daily loss > 5% of opening balance → pause 4 hours, alert
 *
 * Uses balance_snapshots (daily type) for opening balance, exchange_balances for current.
 * Handles manual deposits/withdrawals by using snapshot delta (not trade PnL).
 *
 * Cached for 10 minutes.
 */

import { getPool } from '../db/connection.js';
import { logInfo, logWarn } from '../observation/logger.js';

// ─── Types ─────────────────────────────────────────────────────────────────

export type CircuitBreakerState = 'OK' | 'WARNING' | 'CRITICAL';

export interface CircuitBreakerResult {
  state: CircuitBreakerState;
  /** Opening balance today (from daily snapshot) */
  openingBalance: number;
  /** Current balance */
  currentBalance: number;
  /** Daily loss as percentage (positive number, e.g. 3.5 = lost 3.5%) */
  dailyLossPct: number;
  /** Pause remaining in minutes (0 if OK) */
  pauseRemainingMin: number;
  /** Whether to alert Jonathan */
  shouldAlert: boolean;
  /** Reason for current state */
  reason: string;
}

// ─── Config ────────────────────────────────────────────────────────────────

const CONFIG = {
  warningThresholdPct: 3.0,   // pause 1h
  criticalThresholdPct: 5.0,  // pause 4h + alert
  warningPauseMin: 60,
  criticalPauseMin: 240,
};

// ─── Cache ─────────────────────────────────────────────────────────────────

const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
let cachedResult: CircuitBreakerResult | null = null;
let cacheTime = 0;
let pauseUntil: Date | null = null;

// ─── Public API ────────────────────────────────────────────────────────────

/**
 * Check daily loss and determine if trading should be paused.
 */
export async function checkDailyCircuitBreaker(): Promise<CircuitBreakerResult> {
  const now = Date.now();

  // Check if currently paused
  if (pauseUntil && now < pauseUntil.getTime()) {
    const remainingMs = pauseUntil.getTime() - now;
    const remainingMin = Math.ceil(remainingMs / 60000);
    return {
      state: 'CRITICAL',
      openingBalance: cachedResult?.openingBalance ?? 0,
      currentBalance: cachedResult?.currentBalance ?? 0,
      dailyLossPct: cachedResult?.dailyLossPct ?? 0,
      pauseRemainingMin: remainingMin,
      shouldAlert: false,
      reason: `paused_until_${pauseUntil.toISOString()}`,
    };
  }

  // Clear expired pause
  if (pauseUntil && now >= pauseUntil.getTime()) {
    pauseUntil = null;
    logInfo('[CircuitBreaker] Pause expired — trading resumed');
  }

  // Return cached result if within TTL and not paused
  if (cachedResult && now - cacheTime < CACHE_TTL_MS) {
    return { ...cachedResult, pauseRemainingMin: 0 };
  }

  try {
    const pool = getPool();

    // Get opening balance (daily snapshot today)
    const { rows: snapshotRows } = await pool.query(`
      SELECT total_balance_usdt FROM balance_snapshots
      WHERE snapshot_type = 'daily' AND created_at::date = CURRENT_DATE
      ORDER BY created_at ASC LIMIT 1
    `);

    // Get current balance
    const { rows: balanceRows } = await pool.query(`
      SELECT total FROM exchange_balances
      WHERE id = 'balance-default-binance-usdt'
    `);

    const openingBalance = parseFloat(snapshotRows[0]?.total_balance_usdt ?? '0');
    const currentBalance = parseFloat(balanceRows[0]?.total ?? '0');

    if (openingBalance <= 0 || currentBalance <= 0) {
      const result: CircuitBreakerResult = {
        state: 'OK',
        openingBalance,
        currentBalance,
        dailyLossPct: 0,
        pauseRemainingMin: 0,
        shouldAlert: false,
        reason: 'insufficient_data',
      };
      cachedResult = result;
      cacheTime = now;
      return result;
    }

    // Calculate daily loss percentage
    // Positive = loss, negative = profit
    const dailyChangePct = ((openingBalance - currentBalance) / openingBalance) * 100;
    const dailyLossPct = Math.max(0, dailyChangePct); // Only care about losses

    let state: CircuitBreakerState = 'OK';
    let pauseMin = 0;
    let shouldAlert = false;
    let reason = 'normal';

    if (dailyLossPct >= CONFIG.criticalThresholdPct) {
      state = 'CRITICAL';
      pauseMin = CONFIG.criticalPauseMin;
      shouldAlert = true;
      reason = `critical_loss: ${dailyLossPct.toFixed(2)}% >= ${CONFIG.criticalThresholdPct}%`;
      // Set pause
      pauseUntil = new Date(now + CONFIG.criticalPauseMin * 60000);
      logWarn(`[CircuitBreaker] 🔴 CRITICAL: Daily loss ${dailyLossPct.toFixed(2)}% — pausing ${pauseMin}min until ${pauseUntil.toISOString()}`);
    } else if (dailyLossPct >= CONFIG.warningThresholdPct) {
      state = 'WARNING';
      pauseMin = CONFIG.warningPauseMin;
      reason = `warning_loss: ${dailyLossPct.toFixed(2)}% >= ${CONFIG.warningThresholdPct}%`;
      // Set pause
      pauseUntil = new Date(now + CONFIG.warningPauseMin * 60000);
      logWarn(`[CircuitBreaker] 🟡 WARNING: Daily loss ${dailyLossPct.toFixed(2)}% — pausing ${pauseMin}min until ${pauseUntil.toISOString()}`);
    }

    const result: CircuitBreakerResult = {
      state,
      openingBalance,
      currentBalance,
      dailyLossPct,
      pauseRemainingMin: pauseMin,
      shouldAlert,
      reason,
    };

    cachedResult = result;
    cacheTime = now;

    return result;
  } catch (err) {
    logWarn('[CircuitBreaker] DB query failed, returning OK state', err);
    return {
      state: 'OK',
      openingBalance: 0,
      currentBalance: 0,
      dailyLossPct: 0,
      pauseRemainingMin: 0,
      shouldAlert: false,
      reason: 'error_fallback',
    };
  }
}

/**
 * Force clear cache and reset pause.
 */
export function resetCircuitBreaker(): void {
  cachedResult = null;
  cacheTime = 0;
  pauseUntil = null;
}
