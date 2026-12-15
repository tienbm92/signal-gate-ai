/**
 * Daily Loss Guard — pauses/stops trading when daily PnL exceeds thresholds
 *
 * Queries DB for today's cumulative PnL as percentage.
 * Checks against config thresholds.
 *
 * Config source: config/score-config.json → dynamicAdjustments.dailyLossGuard
 */

import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';
import { getPool } from '../db/connection';
import { logInfo } from '../observation/logger';

export interface DailyLossThreshold {
  pnlPct: number;
  action: 'pause_entries' | 'stop_trading';
  reason: string;
}

export interface DailyLossGuardConfig {
  enabled: boolean;
  thresholds: DailyLossThreshold[];
}

export interface DailyLossGuardResult {
  shouldPause: boolean;
  shouldStop: boolean;
  currentPnlPct: number;
  action: string;
  reason: string;
}

let configCache: DailyLossGuardConfig | null = null;
let configLoadTime = 0;
const CONFIG_PATH = resolve(__dirname, '../../../config/score-config.json');
const CACHE_TTL_MS = 30000; // 30s cache

function loadConfig(): DailyLossGuardConfig | null {
  const now = Date.now();
  if (configCache && now - configLoadTime < CACHE_TTL_MS) {
    return configCache;
  }

  try {
    if (!existsSync(CONFIG_PATH)) {
      // P0-3: Hardcoded fallback — config file may not exist, but guard must work
      logInfo('[DailyLossGuard] Config file not found, using hardcoded defaults');
      return null; // Will use hardcoded check in checkDailyLossGuard()
    }
    const raw = readFileSync(CONFIG_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    const guard = parsed.dynamicAdjustments?.dailyLossGuard;

    if (!guard || !guard.enabled || !guard.thresholds) {
      return null;
    }

    configCache = {
      enabled: guard.enabled,
      thresholds: guard.thresholds.sort((a: DailyLossThreshold, b: DailyLossThreshold) => a.pnlPct - b.pnlPct),
    };
    configLoadTime = now;
    return configCache;
  } catch (err) {
    return null;
  }
}

/**
 * Query today's cumulative PnL as percentage of starting balance.
 */
async function getDailyPnlPct(): Promise<{ pnlPct: number; dailyPnl: number; startBalance: number }> {
  const pool = getPool();

  // Get today's cumulative PnL
  const pnlResult = await pool.query(`
    SELECT COALESCE(SUM(net_pnl_usdt), 0) as daily_pnl
    FROM trades
    WHERE exit_reason NOT IN ('OPEN', 'MISSING_ON_EXCHANGE')
      AND created_at::timestamp >= DATE_TRUNC('day', NOW())
  `);

  const dailyPnl = parseFloat(pnlResult.rows[0]?.daily_pnl || '0');

  // Get starting balance (first balance record of today, or current balance if none today)
  const balanceResult = await pool.query(`
    SELECT total FROM exchange_balances
    WHERE id LIKE 'balance-hist-%'
      AND fetched_at::timestamp >= DATE_TRUNC('day', NOW())
    ORDER BY fetched_at::timestamp ASC
    LIMIT 1
  `);

  let startBalance = parseFloat(balanceResult.rows[0]?.total || '0');

  // Fallback: if no history today, try last balance record before today, then current balance
  if (startBalance === 0) {
    // Step 1: Try to find most recent balance history before today
    const lastBalanceResult = await pool.query(`
      SELECT total FROM exchange_balances
      WHERE id LIKE 'balance-hist-%'
        AND fetched_at::timestamp < DATE_TRUNC('day', NOW())
      ORDER BY fetched_at::timestamp DESC
      LIMIT 1
    `);
    const lastHistBalance = parseFloat(lastBalanceResult.rows[0]?.total || '0');
    if (lastHistBalance > 0) {
      startBalance = lastHistBalance;
    } else {
      // Step 2: Use current live balance minus today's PnL
      const currentBalanceResult = await pool.query(`
        SELECT total FROM exchange_balances
        WHERE id = 'balance-default-binance-usdt'
        ORDER BY fetched_at DESC
        LIMIT 1
      `);
      const currentBalance = parseFloat(currentBalanceResult.rows[0]?.total || '80');
      startBalance = currentBalance - dailyPnl;
      if (startBalance <= 0) {
        // Step 3: Last resort — hardcoded fallback
        startBalance = 80;
      }
    }
  }

  const pnlPct = startBalance > 0 ? (dailyPnl / startBalance) * 100 : 0;

  return { pnlPct, dailyPnl, startBalance };
}

/**
 * Check daily loss guard status.
 * P0-3: Added absolute USDT threshold (2 USDT/day) as fallback when config unavailable.
 * Returns: shouldStop (block all entries), shouldPause (warn), current PnL pct
 */
export async function checkDailyLossGuard(): Promise<DailyLossGuardResult> {
  const config = loadConfig();
  const pnl = await getDailyPnlPct();

  // P0-3: Hardcoded USDT guard — works even when config file is missing
  const DAILY_LOSS_USDT_LIMIT = -2.0; // Block entries if daily loss >= 2 USDT
  if (!config || !config.enabled) {
    if (pnl.dailyPnl <= DAILY_LOSS_USDT_LIMIT) {
      return {
        shouldPause: false,
        shouldStop: true,
        currentPnlPct: pnl.pnlPct,
        action: 'stop_trading',
        reason: `P0-3 Daily loss guard: ${pnl.dailyPnl.toFixed(2)} USDT ≤ ${DAILY_LOSS_USDT_LIMIT} USDT limit → stop entries`,
      };
    }
    return {
      shouldPause: false,
      shouldStop: false,
      currentPnlPct: pnl.pnlPct,
      action: '',
      reason: `Daily PnL ${pnl.dailyPnl.toFixed(2)} USDT (${pnl.pnlPct.toFixed(2)}%) — within safe range`,
    };
  }

  // Config-based check (original logic)
  const { pnlPct } = pnl;

  // Find the worst triggered threshold (lowest pnlPct = most severe)
  // thresholds are sorted ascending in loadConfig: most severe first
  let triggered: DailyLossThreshold | null = null;
  for (const threshold of config.thresholds) {
    if (pnlPct <= threshold.pnlPct) {
      triggered = threshold;
      break; // Pick first (most severe) match
    }
  }

  if (!triggered) {
    return {
      shouldPause: false,
      shouldStop: false,
      currentPnlPct: pnlPct,
      action: '',
      reason: `Daily PnL ${pnlPct.toFixed(2)}% — within safe range`,
    };
  }

  return {
    shouldPause: triggered.action === 'pause_entries',
    shouldStop: triggered.action === 'stop_trading',
    currentPnlPct: pnlPct,
    action: triggered.action,
    reason: `Daily PnL ${pnlPct.toFixed(2)}% ≤ ${triggered.pnlPct}% → ${triggered.action} (${triggered.reason})`,
  };
}

/**
 * Reload config cache.
 */
export function reloadDailyLossGuard(): void {
  configCache = null;
  configLoadTime = 0;
}
