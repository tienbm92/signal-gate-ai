/**
 * Exit Threshold Resolver — Score-driven dynamic exit thresholds.
 * Source: docs/plans/score-driven-exits.md
 *
 * Gate score is stored as 0-100 scale in DB (from scanner).
 * Resolver normalizes to 0-10 scale for tier selection:
 *   Score 70-100 → high tier (7-10 on 0-10 scale)
 *   Score 50-69 → mid tier (5-6.9)
 *   Score <50 → low tier (<5)
 */

import { getScoreConfig } from './scoreConfigLoader.js';
import { logWarn } from '../observation/logger.js';

// ─── Types ─────────────────────────────────────────────────────────────────

export interface ExitThresholds {
  /** PnL % at which emergency close triggers (negative value) */
  emergencySlPct: number;
  /** Drawdown % from peak at which drawdown exit triggers */
  drawdownExitPct: number;
  /** Minimum position age (minutes) before emergency close allowed */
  positionAgeGuardMin: number;
  /** Min PnL % to trigger lock breakeven */
  lockBeMinPct: number;
  /** Min time (minutes) to trigger lock breakeven */
  lockBeMinTimeMin: number;
  /** Min PnL % to trigger scale out */
  scaleOutMinPct: number;
  /** Min time (minutes) to trigger scale out */
  scaleOutMinTimeMin: number;
  /** Time (minutes) with no profit → stale detection */
  staleTimeStopMin: number;
  /** Time (minutes) at loss → tighten SL */
  tightenSlTimeMin: number;
  /** Min position age (minutes) for emergency override bypass — when PnL is critically bad, bypass age guard after this */
  emergencyOverrideMin: number;
}

export interface TierLabels {
  high: ExitThresholds;
  mid: ExitThresholds;
  low: ExitThresholds;
}

// ─── Safe defaults (used when config unavailable) — Phase 3 updated values ──

const DEFAULT_THRESHOLDS: TierLabels = {
  high: {
    emergencySlPct: -8,
    drawdownExitPct: 10,
    positionAgeGuardMin: 15,
    lockBeMinPct: 3,
    lockBeMinTimeMin: 20,
    scaleOutMinPct: 8,
    scaleOutMinTimeMin: 30,
    staleTimeStopMin: 180,
    tightenSlTimeMin: 240,
    emergencyOverrideMin: 5,
  },
  mid: {
    emergencySlPct: -6,
    drawdownExitPct: 8,
    positionAgeGuardMin: 10,
    lockBeMinPct: 5,
    lockBeMinTimeMin: 30,
    scaleOutMinPct: 10,
    scaleOutMinTimeMin: 60,
    staleTimeStopMin: 120,
    tightenSlTimeMin: 120,
    emergencyOverrideMin: 4,
  },
  low: {
    emergencySlPct: -4,
    drawdownExitPct: 5,
    positionAgeGuardMin: 5,
    lockBeMinPct: 7,
    lockBeMinTimeMin: 45,
    scaleOutMinPct: 12,
    scaleOutMinTimeMin: 90,
    staleTimeStopMin: 60,
    tightenSlTimeMin: 60,
    emergencyOverrideMin: 3,
  },
};

// ─── Cache ─────────────────────────────────────────────────────────────────

let cachedTiers: TierLabels | null = null;

function loadTiers(): TierLabels {
  try {
    const cfg = getScoreConfig();
    const et = cfg.dynamicAdjustments.exitThresholds;
    if (!et) {
      logWarn('[ExitThresholdResolver] exitThresholds not in config — using defaults');
      return DEFAULT_THRESHOLDS;
    }

    return {
      high: {
        emergencySlPct: et.high.emergencySlPct,
        drawdownExitPct: et.high.drawdownExitPct,
        positionAgeGuardMin: et.high.positionAgeGuardMin,
        lockBeMinPct: et.high.lockBeMinPct,
        lockBeMinTimeMin: et.high.lockBeMinTimeMin,
        scaleOutMinPct: et.high.scaleOutMinPct,
        scaleOutMinTimeMin: et.high.scaleOutMinTimeMin,
        staleTimeStopMin: et.high.staleTimeStopMin,
        tightenSlTimeMin: et.high.tightenSlTimeMin,
        emergencyOverrideMin: et.high.emergencyOverrideMin ?? 5,
      },
      mid: {
        emergencySlPct: et.mid.emergencySlPct,
        drawdownExitPct: et.mid.drawdownExitPct,
        positionAgeGuardMin: et.mid.positionAgeGuardMin,
        lockBeMinPct: et.mid.lockBeMinPct,
        lockBeMinTimeMin: et.mid.lockBeMinTimeMin,
        scaleOutMinPct: et.mid.scaleOutMinPct,
        scaleOutMinTimeMin: et.mid.scaleOutMinTimeMin,
        staleTimeStopMin: et.mid.staleTimeStopMin,
        tightenSlTimeMin: et.mid.tightenSlTimeMin,
        emergencyOverrideMin: et.mid.emergencyOverrideMin ?? 4,
      },
      low: {
        emergencySlPct: et.low.emergencySlPct,
        drawdownExitPct: et.low.drawdownExitPct,
        positionAgeGuardMin: et.low.positionAgeGuardMin,
        lockBeMinPct: et.low.lockBeMinPct,
        lockBeMinTimeMin: et.low.lockBeMinTimeMin,
        scaleOutMinPct: et.low.scaleOutMinPct,
        scaleOutMinTimeMin: et.low.scaleOutMinTimeMin,
        staleTimeStopMin: et.low.staleTimeStopMin,
        tightenSlTimeMin: et.low.tightenSlTimeMin,
        emergencyOverrideMin: et.low.emergencyOverrideMin ?? 3,
      },
    };
  } catch {
    logWarn('[ExitThresholdResolver] Failed to load config — using defaults');
    return DEFAULT_THRESHOLDS;
  }
}

function getTiers(): TierLabels {
  if (cachedTiers === null) {
    cachedTiers = loadTiers();
  }
  return cachedTiers;
}

// ─── Public API ────────────────────────────────────────────────────────────

/**
 * Get exit thresholds based on gate score.
 * Gate score is stored as 0-100 scale in DB.
 * Normalized to 0-10 scale for tier selection:
 *   Score 70-100 (7-10) → high tier (widest tolerance)
 *   Score 50-69 (5-6.9) → mid tier (moderate)
 *   Score <50 (<5) → low tier (tightest protection)
 */
export function getExitThresholds(gateScore: number | undefined | null): ExitThresholds {
  const tiers = getTiers();

  if (gateScore === undefined || gateScore === null || gateScore <= 0) {
    // No gate score — use mid as safe default
    return tiers.mid;
  }

  // Normalize: gate score stored as 0-100, convert to 0-10 scale
  // If score looks like it's already 0-10 (e.g. 8.5), use as-is
  // If score is 0-100 (e.g. 82), divide by 10
  const normalizedScore = gateScore > 15 ? gateScore / 10 : gateScore;

  if (normalizedScore >= 7) return tiers.high;
  if (normalizedScore >= 5) return tiers.mid;
  return tiers.low;
}

/**
 * Get exit thresholds based on leverage (fallback when gateScore unavailable).
 * High leverage (≥5x) → mid tier (conviction proxy)
 * Medium leverage (3-4x) → mid tier
 * Low leverage (<3x) → low tier
 */
export function getExitThresholdsByLeverage(leverage: number): ExitThresholds {
  const tiers = getTiers();
  if (leverage >= 3) return tiers.mid;
  return tiers.low;
}

/**
 * Force reload thresholds from config — bypass cache.
 * Call after config hot-reload.
 */
export function reloadExitThresholds(): void {
  cachedTiers = null;
}

/**
 * Check if emergency override should bypass age guard.
 *
 * When PnL is critically bad (exceeds emergency threshold × multiplier),
 * the system should close immediately without waiting for positionAgeGuardMin.
 *
 * @param pnlPct Current PnL percentage (negative for losses)
 * @param gateScore Gate score at entry (0-100 scale)
 * @param positionAgeMin Position age in minutes
 * @returns true if emergency override triggered — bypass age guard and close now
 */
export function shouldEmergencyOverride(
  pnlPct: number,
  gateScore: number | undefined | null,
  positionAgeMin: number,
): boolean {
  const thresholds = getExitThresholds(gateScore);
  const tiers = getTiers();

  // Get emergency override config from score-config.json
  const cfg = getScoreConfig();
  const overrideCfg = cfg.dynamicAdjustments?.exitThresholds?.emergencyOverrides;
  const enabled = overrideCfg?.enabled ?? true;
  const multiplier = overrideCfg?.pnlMultiplier ?? 1.5;
  const minAge = thresholds.emergencyOverrideMin;

  // Check if PnL exceeds the emergency override threshold
  const overridePnL = thresholds.emergencySlPct * multiplier;
  const isCritical = pnlPct <= overridePnL;
  const isOldEnough = positionAgeMin >= minAge;

  if (!enabled) {
    return false;
  }

  if (isCritical && isOldEnough) {
    return true;
  }

  return false;
}
