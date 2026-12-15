/**
 * Dynamic Performance Adjuster — adjusts entry parameters based on real-time trading performance
 *
 * Replaces static config with performance-driven adjustments.
 * Reads 4h/24h rolling WR, daily PnL%, consecutive losses from DB.
 * Matches worst tier (performance > WR if daily PnL or consecLosses is worse).
 *
 * Config source: config/score-config.json → dynamicAdjustments.performanceTiers
 */

import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';
import { getPool } from '../db/connection';

export interface PerformanceTier {
  label: string;
  wrMin: number;
  consecLossMax: number;
  dailyPnlPctMin: number;
  scoreBoost: number;
  sizeMultiplier: number;
  leverageMultiplier: number;
}

export interface PerformanceAdjustmentResult {
  tier: string;
  wr24h: number;
  wr4h: number;
  dailyPnlPct: number;
  consecLosses: number;
  scoreBoost: number;
  sizeMultiplier: number;
  leverageMultiplier: number;
  reason: string;
}

export interface PerformanceTiersConfig {
  enabled: boolean;
  lookbackHours: number[];
  tiers: PerformanceTier[];
}

let configCache: PerformanceTiersConfig | null = null;
let configLoadTime = 0;
const CONFIG_PATH = resolve(__dirname, '../../../config/score-config.json');
const CACHE_TTL_MS = 30000; // 30s cache

function loadConfig(): PerformanceTiersConfig | null {
  const now = Date.now();
  if (configCache && now - configLoadTime < CACHE_TTL_MS) {
    return configCache;
  }

  try {
    if (!existsSync(CONFIG_PATH)) {
      return null;
    }
    const raw = readFileSync(CONFIG_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    const perfTiers = parsed.dynamicAdjustments?.performanceTiers;

    if (!perfTiers || !perfTiers.enabled || !perfTiers.tiers) {
      return null;
    }

    configCache = {
      enabled: perfTiers.enabled,
      lookbackHours: perfTiers.lookbackHours ?? [4, 24],
      tiers: perfTiers.tiers,
    };
    configLoadTime = now;
    return configCache;
  } catch (err) {
    return null;
  }
}

/**
 * Query 24h win rate from trades table
 */
async function get24hWinRate(): Promise<{ winRate: number; totalTrades: number; wins: number; losses: number }> {
  const pool = getPool();
  const result = await pool.query(`
    SELECT 
      COUNT(*) as total,
      COUNT(*) FILTER (WHERE net_pnl_usdt > 0) as wins,
      COUNT(*) FILTER (WHERE net_pnl_usdt < 0) as losses,
      CASE WHEN COUNT(*) FILTER (WHERE net_pnl_usdt != 0) > 0
        THEN COUNT(*) FILTER (WHERE net_pnl_usdt > 0)::numeric / COUNT(*) FILTER (WHERE net_pnl_usdt != 0)
        ELSE 0.5
      END as win_rate
    FROM trades
    WHERE exit_reason NOT IN ('OPEN', 'MISSING_ON_EXCHANGE')
      AND created_at::timestamp > NOW() - INTERVAL '24 hours'
  `);

  const row = result.rows[0];
  return {
    winRate: parseFloat(row.win_rate) || 0.5,
    totalTrades: parseInt(row.total) || 0,
    wins: parseInt(row.wins) || 0,
    losses: parseInt(row.losses) || 0,
  };
}

/**
 * Query 4h win rate from trades table
 */
async function get4hWinRate(): Promise<{ winRate: number; totalTrades: number }> {
  const pool = getPool();
  const result = await pool.query(`
    SELECT 
      COUNT(*) as total,
      COUNT(*) FILTER (WHERE net_pnl_usdt > 0) as wins,
      CASE WHEN COUNT(*) FILTER (WHERE net_pnl_usdt != 0) > 0
        THEN COUNT(*) FILTER (WHERE net_pnl_usdt > 0)::numeric / COUNT(*) FILTER (WHERE net_pnl_usdt != 0)
        ELSE 0.5
      END as win_rate
    FROM trades
    WHERE exit_reason NOT IN ('OPEN', 'MISSING_ON_EXCHANGE')
      AND created_at::timestamp > NOW() - INTERVAL '4 hours'
  `);

  const row = result.rows[0];
  return {
    winRate: parseFloat(row.win_rate) || 0.5,
    totalTrades: parseInt(row.total) || 0,
  };
}

/**
 * Query today's cumulative PnL as percentage of starting balance
 */
async function getDailyPnlPct(): Promise<number> {
  const pool = getPool();
  
  // Get today's cumulative PnL
  const pnlResult = await pool.query(`
    SELECT COALESCE(SUM(net_pnl_usdt), 0) as daily_pnl
    FROM trades
    WHERE exit_reason NOT IN ('OPEN', 'MISSING_ON_EXCHANGE', 'RECOVERY_UNKNOWN_PNL')
      AND is_recovered = false
      AND closed_at::timestamp >= DATE_TRUNC('day', NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')
  `);
  
  const dailyPnl = parseFloat(pnlResult.rows[0]?.daily_pnl || '0');
  
  // Get starting balance (first balance snapshot of today, or fallback to current balance)
  const balanceResult = await pool.query(`
    SELECT total_balance_usdt as total FROM balance_snapshots
    WHERE snapshot_type = 'daily'
      AND created_at::timestamp >= DATE_TRUNC('day', NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')
    ORDER BY created_at::timestamp ASC
    LIMIT 1
  `);
  
  let startBalance = 0;
  if (balanceResult.rows.length > 0) {
    startBalance = parseFloat(balanceResult.rows[0].total);
  } else {
    // Fallback: use current balance (will be slightly inflated)
    const currentBalanceResult = await pool.query(`
      SELECT total FROM exchange_balances
      WHERE id = 'balance-default-binance-usdt'
      LIMIT 1
    `);
    startBalance = parseFloat(currentBalanceResult.rows[0]?.total || '0');
    // Subtract today's pnl to estimate start-of-day balance
    startBalance = startBalance > 0 ? startBalance - dailyPnl : 80;
  }
  
  return startBalance > 0 ? (dailyPnl / startBalance) * 100 : 0;
}

/**
 * Count consecutive losses (most recent trades that lost, in a row)
 */
async function getConsecutiveLosses(): Promise<number> {
  const pool = getPool();
  const result = await pool.query(`
    SELECT net_pnl_usdt
    FROM trades
    WHERE exit_reason NOT IN ('OPEN', 'MISSING_ON_EXCHANGE')
      AND created_at::timestamp > NOW() - INTERVAL '24 hours'
    ORDER BY created_at DESC
    LIMIT 10
  `);

  let count = 0;
  for (const row of result.rows) {
    const pnl = parseFloat(row.net_pnl_usdt);
    if (pnl < 0) {
      count++;
    } else {
      break;
    }
  }
  return count;
}

/**
 * Get current performance tier and adjustments.
 * Queries DB for real-time stats, matches worst applicable tier.
 * 
 * Returns neutral values if config unavailable or feature disabled.
 */
export async function getPerformanceAdjustment(): Promise<PerformanceAdjustmentResult> {
  const config = loadConfig();

  if (!config || !config.enabled) {
    return {
      tier: 'normal',
      wr24h: 0.5,
      wr4h: 0.5,
      dailyPnlPct: 0,
      consecLosses: 0,
      scoreBoost: 0,
      sizeMultiplier: 1.0,
      leverageMultiplier: 1.0,
      reason: 'Performance adjustment disabled or config unavailable',
    };
  }

  // Query real-time stats
  const [wr24h, wr4h, dailyPnlPct, consecLosses] = await Promise.all([
    get24hWinRate().catch(() => ({ winRate: 0.5, totalTrades: 0, wins: 0, losses: 0 })),
    get4hWinRate().catch(() => ({ winRate: 0.5, totalTrades: 0 })),
    getDailyPnlPct().catch(() => 0),
    getConsecutiveLosses().catch(() => 0),
  ]);

  // Find worst matching tier — "worst metric determines tier" (AND logic)
  // A tier qualifies if ALL metrics are at or above this tier's threshold:
  // - WR >= tier.wrMin (win rate meets minimum)
  // - consecLosses <= tier.consecLossMax (losses within tolerance)
  // - dailyPnlPct >= tier.dailyPnlPctMin (daily PnL above minimum)
  // We iterate best → worst, pick the FIRST tier where ALL metrics qualify
  let matchedTier: PerformanceTier | null = null;

  for (const tier of config.tiers) {
    const wrQualifies = wr24h.winRate >= tier.wrMin;
    const consecQualifies = consecLosses <= tier.consecLossMax;
    const pnlQualifies = dailyPnlPct >= tier.dailyPnlPctMin;

    if (wrQualifies && consecQualifies && pnlQualifies) {
      matchedTier = tier;
      break; // tiers are ordered best → worst, first ALL-qualify = best applicable tier
    }
  }

  // Fallback to 'normal' if still no match
  if (!matchedTier) {
    matchedTier = config.tiers.find(t => t.label === 'normal') || config.tiers[config.tiers.length - 1];
  }

  const reasonParts: string[] = [];
  if (wr24h.totalTrades === 0) reasonParts.push('no trades in 24h');
  else reasonParts.push(`24h WR ${(wr24h.winRate * 100).toFixed(0)}% (${wr24h.wins}W/${wr24h.losses}L)`);
  if (consecLosses > 0) reasonParts.push(`${consecLosses} consec losses`);
  if (dailyPnlPct < 0) reasonParts.push(`daily ${dailyPnlPct.toFixed(1)}%`);

  return {
    tier: matchedTier.label,
    wr24h: wr24h.winRate,
    wr4h: wr4h.winRate,
    dailyPnlPct,
    consecLosses,
    scoreBoost: matchedTier.scoreBoost,
    sizeMultiplier: matchedTier.sizeMultiplier,
    leverageMultiplier: matchedTier.leverageMultiplier,
    reason: `Performance tier [${matchedTier.label}]: ${reasonParts.join(', ') || 'no data yet'}`,
  };
}

/**
 * Reload config cache (call after config file changes).
 */
export function reloadPerformanceTiers(): void {
  configCache = null;
  configLoadTime = 0;
}
