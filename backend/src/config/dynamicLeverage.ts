/**
 * Dynamic Leverage Resolver — Score-driven leverage multiplier
 *
 * Adjusts leverage based on prediction's gate score (0-10 scale):
 * - High score (7-10) → multiplier 1.2x (more leverage, high conviction)
 * - Mid score (5-6.9) → multiplier 1.0x (neutral)
 * - Low score (3-4.9) → multiplier 0.7x (less leverage, low conviction)
 *
 * Config source: config/score-config.json → dynamicAdjustments.leverage
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';

export interface LeverageTier {
  scoreRange: string;
  multiplier: number;
  reason: string;
}

export interface LeverageConfig {
  enabled: boolean;
  byGateScore: {
    high: LeverageTier;
    mid: LeverageTier;
    low: LeverageTier;
  };
  fallbackMultiplier: number;
}

export interface LeverageResult {
  multiplier: number;
  tier: 'high' | 'mid' | 'low' | 'fallback';
  gateScore: number;
  reason: string;
}

let configCache: LeverageConfig | null = null;
let configLoadTime = 0;
const CONFIG_PATH = resolve(__dirname, '../../../config/score-config.json');
const CACHE_TTL_MS = 30000;

function loadConfig(): LeverageConfig {
  const now = Date.now();
  if (configCache && now - configLoadTime < CACHE_TTL_MS) {
    return configCache;
  }

  try {
    const raw = readFileSync(CONFIG_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    const leverage = parsed.dynamicAdjustments?.leverage;

    if (!leverage) {
      throw new Error('dynamicAdjustments.leverage not found in score-config.json');
    }

    configCache = {
      enabled: leverage.enabled ?? true,
      byGateScore: leverage.byGateScore,
      fallbackMultiplier: leverage.fallbackMultiplier ?? 0.8,
    };
    configLoadTime = now;
    return configCache;
  } catch {
    return {
      enabled: true,
      byGateScore: {
        high: { scoreRange: '7.0-10.0', multiplier: 1.2, reason: 'High conviction → more leverage' },
        mid: { scoreRange: '5.0-6.9', multiplier: 1.0, reason: 'Mid conviction → neutral' },
        low: { scoreRange: '3.0-4.9', multiplier: 0.7, reason: 'Low conviction → less leverage' },
      },
      fallbackMultiplier: 0.8,
    };
  }
}

/**
 * Get leverage multiplier based on gate score (0-10 scale).
 * Returns multiplier to apply to calculated leverage.
 */
export function getLeverageMultiplier(gateScore: number | undefined | null): LeverageResult {
  const config = loadConfig();

  if (gateScore == null || isNaN(gateScore) || !config.enabled) {
    return {
      multiplier: config.fallbackMultiplier,
      tier: 'fallback',
      gateScore: gateScore ?? 0,
      reason: `Gate score unavailable → fallback ×${config.fallbackMultiplier}`,
    };
  }

  const { byGateScore } = config;

  if (gateScore >= 7.0) {
    return {
      multiplier: byGateScore.high.multiplier,
      tier: 'high',
      gateScore,
      reason: `High conviction (${gateScore.toFixed(1)}) → ×${byGateScore.high.multiplier}`,
    };
  }

  if (gateScore >= 5.0) {
    return {
      multiplier: byGateScore.mid.multiplier,
      tier: 'mid',
      gateScore,
      reason: `Mid conviction (${gateScore.toFixed(1)}) → ×${byGateScore.mid.multiplier}`,
    };
  }

  if (gateScore >= 3.0) {
    return {
      multiplier: byGateScore.low.multiplier,
      tier: 'low',
      gateScore,
      reason: `Low conviction (${gateScore.toFixed(1)}) → ×${byGateScore.low.multiplier}`,
    };
  }

  // Score < 3 — very strict
  return {
    multiplier: config.fallbackMultiplier * 0.5,
    tier: 'fallback',
    gateScore,
    reason: `Very low score (${gateScore.toFixed(1)}) → ×${(config.fallbackMultiplier * 0.5).toFixed(2)}`,
  };
}

/** Reload config cache. */
export function reloadLeverageConfig(): void {
  configCache = null;
  configLoadTime = 0;
}

// ───────────────────────────────────────────────────────────────────────────────
// Entry Zone Width Resolver — Score-driven zone buffer multiplier
// ───────────────────────────────────────────────────────────────────────────────

interface EntryZoneTier {
  scoreRange: string;
  bufferMultiplier: number;
  reason: string;
}

interface EntryZoneConfig {
  enabled: boolean;
  byGateScore: {
    high: EntryZoneTier;
    mid: EntryZoneTier;
    low: EntryZoneTier;
  };
  fallbackMultiplier: number;
}

export interface EntryZoneResult {
  multiplier: number;
  tier: 'high' | 'mid' | 'low' | 'fallback';
  gateScore: number;
  reason: string;
}

let zoneConfigCache: EntryZoneConfig | null = null;
let zoneConfigLoadTime = 0;

function loadZoneConfig(): EntryZoneConfig {
  const now = Date.now();
  if (zoneConfigCache && now - zoneConfigLoadTime < CACHE_TTL_MS) {
    return zoneConfigCache;
  }

  try {
    const raw = readFileSync(CONFIG_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    const entryZone = parsed.dynamicAdjustments?.entryZone;

    if (!entryZone) {
      throw new Error('dynamicAdjustments.entryZone not found in score-config.json');
    }

    zoneConfigCache = {
      enabled: entryZone.enabled ?? true,
      byGateScore: entryZone.byGateScore,
      fallbackMultiplier: entryZone.fallbackMultiplier ?? 1.0,
    };
    zoneConfigLoadTime = now;
    return zoneConfigCache;
  } catch {
    return {
      enabled: true,
      byGateScore: {
        high: { scoreRange: '7.0-10.0', bufferMultiplier: 0.6, reason: 'High conviction → precise entry' },
        mid: { scoreRange: '5.0-6.9', bufferMultiplier: 1.0, reason: 'Mid conviction → normal zone' },
        low: { scoreRange: '3.0-4.9', bufferMultiplier: 1.5, reason: 'Low conviction → wider zone' },
      },
      fallbackMultiplier: 1.0,
    };
  }
}

/**
 * Get entry zone width multiplier based on gate score.
 * High score → narrower zone (0.6×), Low score → wider zone (1.5×).
 */
export function getEntryZoneMultiplier(gateScore: number | undefined | null): EntryZoneResult {
  const config = loadZoneConfig();

  if (gateScore == null || isNaN(gateScore) || !config.enabled) {
    return {
      multiplier: config.fallbackMultiplier,
      tier: 'fallback',
      gateScore: gateScore ?? 0,
      reason: `Gate score unavailable → fallback ×${config.fallbackMultiplier}`,
    };
  }

  const { byGateScore } = config;

  if (gateScore >= 7.0) {
    return {
      multiplier: byGateScore.high.bufferMultiplier,
      tier: 'high',
      gateScore,
      reason: `High conviction (${gateScore.toFixed(1)}) → ×${byGateScore.high.bufferMultiplier}`,
    };
  }

  if (gateScore >= 5.0) {
    return {
      multiplier: byGateScore.mid.bufferMultiplier,
      tier: 'mid',
      gateScore,
      reason: `Mid conviction (${gateScore.toFixed(1)}) → ×${byGateScore.mid.bufferMultiplier}`,
    };
  }

  if (gateScore >= 3.0) {
    return {
      multiplier: byGateScore.low.bufferMultiplier,
      tier: 'low',
      gateScore,
      reason: `Low conviction (${gateScore.toFixed(1)}) → ×${byGateScore.low.bufferMultiplier}`,
    };
  }

  return {
    multiplier: config.fallbackMultiplier,
    tier: 'fallback',
    gateScore,
    reason: `Very low score (${gateScore.toFixed(1)}) → ×${config.fallbackMultiplier}`,
  };
}

/** Reload zone config cache. */
export function reloadEntryZoneConfig(): void {
  zoneConfigCache = null;
  zoneConfigLoadTime = 0;
}
