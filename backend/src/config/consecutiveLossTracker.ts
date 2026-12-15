/**
 * Consecutive Loss Tracker — auto-cooldown symbols after stop loss events
 *
 * **@deprecated** — Migrated to UnifiedCircuitBreaker (src/defense/unifiedCircuitBreaker.ts)
 * which persists to DB and fixes the ::timestamp timezone bug. This module is kept
 * for backward compatibility but new integrations should use UnifiedCircuitBreaker.
 *
 * Reads config rules: { losses: N, cooldownMin: M }
 * Query DB for recent losses per symbol, apply cooldown rules.
 *
 * Config source: config/score-config.json → dynamicAdjustments.consecutiveLossCooldown
 */

import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';
import { getPool } from '../db/connection';

export interface CooldownRule {
  losses: number;
  cooldownMin: number;
  reason: string;
}

export interface CooldownConfig {
  enabled: boolean;
  rules: CooldownRule[];
}

export interface SymbolCooldownInfo {
  symbol: string;
  lossCount: number;
  cooldownMin: number;
  reason: string;
  blocked: boolean;
}

let configCache: CooldownConfig | null = null;
let configLoadTime = 0;
const CONFIG_PATH = resolve(__dirname, '../../../config/score-config.json');
const CACHE_TTL_MS = 30000; // 30s cache

function loadConfig(): CooldownConfig | null {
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
    const cooldown = parsed.dynamicAdjustments?.consecutiveLossCooldown;

    if (!cooldown || !cooldown.enabled || !cooldown.rules) {
      return null;
    }

    configCache = {
      enabled: cooldown.enabled,
      rules: cooldown.rules,
    };
    configLoadTime = now;
    return configCache;
  } catch (err) {
    return null;
  }
}

/**
 * Query recent losses per symbol (last 4 hours).
 * Returns: Map<symbol, lossCount>
 */
async function getSymbolLossCounts(hours: number = 4): Promise<Map<string, number>> {
  const pool = getPool();
  const result = await pool.query(`
    SELECT symbol, COUNT(*) as loss_count
    FROM trades
    WHERE exit_reason IN ('STOP_LOSS', 'DRAWDOWN_EXIT')
      AND net_pnl_usdt < 0
      AND created_at::timestamptz > NOW() - INTERVAL '${hours} hours'
    GROUP BY symbol
  `);

  const map = new Map<string, number>();
  for (const row of result.rows) {
    map.set(row.symbol, parseInt(row.loss_count));
  }
  return map;
}

/**
 * Check all symbols for cooldown status.
 * Returns: Map<symbol, SymbolCooldownInfo> for symbols that should be cooldown
 */
export async function getCooldownStatus(): Promise<Map<string, SymbolCooldownInfo>> {
  const config = loadConfig();

  if (!config || !config.enabled) {
    return new Map();
  }

  const lossCounts = await getSymbolLossCounts();
  const result = new Map<string, SymbolCooldownInfo>();

  for (const [symbol, lossCount] of lossCounts) {
    // Find the highest applicable rule (most losses → longest cooldown)
    let bestRule: CooldownRule | null = null;
    for (const rule of config.rules) {
      if (lossCount >= rule.losses) {
        bestRule = rule;
      }
    }

    if (bestRule) {
      result.set(symbol, {
        symbol,
        lossCount,
        cooldownMin: bestRule.cooldownMin,
        reason: bestRule.reason,
        blocked: true,
      });
    }
  }

  return result;
}

/**
 * Check if a specific symbol is on cooldown.
 * Returns true if symbol should be blocked from entry.
 */
export async function isSymbolOnCooldown(symbol: string): Promise<{ blocked: boolean; reason: string; cooldownMin: number; lossCount: number }> {
  const config = loadConfig();

  if (!config || !config.enabled) {
    return { blocked: false, reason: '', cooldownMin: 0, lossCount: 0 };
  }

  const lossCounts = await getSymbolLossCounts();
  const lossCount = lossCounts.get(symbol) || 0;

  if (lossCount === 0) {
    return { blocked: false, reason: '', cooldownMin: 0, lossCount: 0 };
  }

  // Find highest applicable rule
  let bestRule: CooldownRule | null = null;
  for (const rule of config.rules) {
    if (lossCount >= rule.losses) {
      bestRule = rule;
    }
  }

  if (bestRule) {
    return { blocked: true, reason: bestRule.reason, cooldownMin: bestRule.cooldownMin, lossCount };
  }

  return { blocked: false, reason: '', cooldownMin: 0, lossCount };
}

/**
 * Reload config cache.
 */
export function reloadCooldownConfig(): void {
  configCache = null;
  configLoadTime = 0;
}
