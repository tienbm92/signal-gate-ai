/**
 * Entry Threshold Resolver — Score-driven entry threshold adjustments
 *
 * Adjusts Tier 1 requiredScore based on prediction's gate score:
 * - High score (7-10) → lower threshold (easier entry, high conviction)
 * - Mid score (5-6.9) → neutral
 * - Low score (3-4.9) → higher threshold (harder entry, low conviction)
 *
 * Config source: config/score-config.json → dynamicAdjustments.entryThresholds
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';

export interface EntryThresholdTier {
  scoreRange: string;
  adjustment: number;
  reason: string;
}

export interface EntryThresholdsConfig {
  enabled: boolean;
  byGateScore: {
    high: EntryThresholdTier;
    mid: EntryThresholdTier;
    low: EntryThresholdTier;
  };
  fallbackAdjustment: number;
}

export interface EntryThresholdResult {
  baseThreshold: number;
  adjustment: number;
  adjustedThreshold: number;
  tier: 'high' | 'mid' | 'low' | 'fallback';
  gateScore: number;
  reason: string;
}

let configCache: EntryThresholdsConfig | null = null;
let configLoadTime = 0;
const CONFIG_PATH = resolve(__dirname, '../../../config/score-config.json');
const CACHE_TTL_MS = 30000; // 30s cache

function loadConfig(): EntryThresholdsConfig {
  const now = Date.now();
  if (configCache && now - configLoadTime < CACHE_TTL_MS) {
    return configCache;
  }

  try {
    const raw = readFileSync(CONFIG_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    const entryThresholds = parsed.dynamicAdjustments?.entryThresholds;

    if (!entryThresholds) {
      throw new Error('dynamicAdjustments.entryThresholds not found in score-config.json');
    }

    configCache = {
      enabled: entryThresholds.enabled ?? true,
      byGateScore: entryThresholds.byGateScore,
      fallbackAdjustment: entryThresholds.fallbackAdjustment ?? 5,
    };
    configLoadTime = now;
    return configCache;
  } catch (err) {
    // Fallback if config fails to load
    return {
      enabled: true,
      byGateScore: {
        high: { scoreRange: '7.0-10.0', adjustment: -10, reason: 'High conviction → lower bar' },
        mid: { scoreRange: '5.0-6.9', adjustment: 0, reason: 'Mid conviction → neutral' },
        low: { scoreRange: '3.0-4.9', adjustment: 15, reason: 'Low conviction → higher bar' },
      },
      fallbackAdjustment: 5,
    };
  }
}

/**
 * Get entry threshold adjustment based on gate score (0-10 scale).
 * Returns the adjustment to apply to base requiredScore.
 */
export function getEntryThresholdAdjustment(gateScore: number | undefined | null): EntryThresholdResult {
  const config = loadConfig();

  if (gateScore == null || isNaN(gateScore) || !config.enabled) {
    return {
      baseThreshold: 0, // caller provides base
      adjustment: config.fallbackAdjustment,
      adjustedThreshold: config.fallbackAdjustment,
      tier: 'fallback',
      gateScore: gateScore ?? 0,
      reason: `Gate score unavailable → fallback +${config.fallbackAdjustment}`,
    };
  }

  const { byGateScore } = config;

  if (gateScore >= 7.0) {
    return {
      baseThreshold: 0,
      adjustment: byGateScore.high.adjustment,
      adjustedThreshold: byGateScore.high.adjustment,
      tier: 'high',
      gateScore,
      reason: `High conviction (${gateScore.toFixed(1)}) → ${byGateScore.high.adjustment > 0 ? '+' : ''}${byGateScore.high.adjustment}`,
    };
  }

  if (gateScore >= 5.0) {
    return {
      baseThreshold: 0,
      adjustment: byGateScore.mid.adjustment,
      adjustedThreshold: byGateScore.mid.adjustment,
      tier: 'mid',
      gateScore,
      reason: `Mid conviction (${gateScore.toFixed(1)}) → ${byGateScore.mid.adjustment > 0 ? '+' : ''}${byGateScore.mid.adjustment}`,
    };
  }

  if (gateScore >= 3.0) {
    return {
      baseThreshold: 0,
      adjustment: byGateScore.low.adjustment,
      adjustedThreshold: byGateScore.low.adjustment,
      tier: 'low',
      gateScore,
      reason: `Low conviction (${gateScore.toFixed(1)}) → +${byGateScore.low.adjustment}`,
    };
  }

  // Score < 3 — treat as fallback (strict bar)
  return {
    baseThreshold: 0,
    adjustment: config.fallbackAdjustment,
    adjustedThreshold: config.fallbackAdjustment,
    tier: 'fallback',
    gateScore,
    reason: `Very low score (${gateScore.toFixed(1)}) → +${config.fallbackAdjustment} (strict)`,
  };
}

/**
 * Reload config cache (call after config file changes).
 */
export function reloadEntryThresholds(): void {
  configCache = null;
  configLoadTime = 0;
}
