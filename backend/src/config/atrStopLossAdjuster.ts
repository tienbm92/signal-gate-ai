/**
 * ATR-based Stop Loss Adjuster — widens SL for volatile symbols.
 *
 * Problem: Fixed % SL (e.g. -8% for low score) is too tight for high-ATR symbols.
 * Example: TRUMPUSDT (ATR 8%) swings 5% easily, gets stopped out before move plays out.
 *
 * Solution: Widen emergency SL based on ATR 1h:
 * - ATR < 2%: no adjustment (base threshold)
 * - ATR 2-5%: widen by (ATR - 2) * 0.5%
 * - ATR > 5%: widen by 1.5% + (ATR - 5) * 0.3%
 *
 * This prevents "fake stop-outs" on volatile symbols while maintaining tight SL for stable ones.
 */

import { getExitThresholds, getExitThresholdsByLeverage, type ExitThresholds } from './exitThresholdResolver.js';
import { logInfo } from '../observation/logger.js';

// ─── Types ─────────────────────────────────────────────────────────────────

export interface AtrAdjustedThresholds extends ExitThresholds {
  /** Base emergency SL (before ATR adjustment) */
  baseEmergencySlPct: number;
  /** ATR volatility adjustment applied (positive value = wider SL) */
  atrAdjustment: number;
  /** Final emergency SL after ATR adjustment */
  adjustedEmergencySlPct: number;
}

export interface AtrAdjustmentInput {
  /** Gate score at entry (0-100 scale) */
  gateScore?: number | null;
  /** Leverage (fallback when gateScore unavailable) */
  leverage?: number;
  /** ATR 1h as percentage of price */
  atr1hPct: number;
}

// ─── Config ────────────────────────────────────────────────────────────────

const ATR_ADJUSTMENT_CONFIG = {
  /** ATR threshold below which no adjustment is applied */
  minAtrPct: 2.0,
  /** Multiplier for ATR 2-5% range */
  midRangeMultiplier: 0.5,
  /** Multiplier for ATR > 5% range */
  highRangeMultiplier: 0.3,
  /** Base adjustment for ATR > 5% range */
  highRangeBase: 1.5,
  /** Maximum ATR adjustment cap (prevent excessively wide SL) */
  maxAdjustmentPct: 5.0,
};

// ─── Core Logic ────────────────────────────────────────────────────────────

/**
 * Calculate ATR adjustment for SL widening.
 *
 * @param atr1hPct ATR 1h as percentage
 * @returns Adjustment value (positive = widen SL)
 */
export function calculateAtrAdjustment(atr1hPct: number): number {
  const { minAtrPct, midRangeMultiplier, highRangeMultiplier, highRangeBase, maxAdjustmentPct } = ATR_ADJUSTMENT_CONFIG;

  let adjustment = 0;

  if (atr1hPct < minAtrPct) {
    // Low volatility — no adjustment
    adjustment = 0;
  } else if (atr1hPct <= 5.0) {
    // Mid volatility (2-5%): linear increase
    adjustment = (atr1hPct - minAtrPct) * midRangeMultiplier;
  } else {
    // High volatility (>5%): slower increase to cap
    adjustment = highRangeBase + (atr1hPct - 5.0) * highRangeMultiplier;
  }

  // Cap the adjustment
  return Math.min(adjustment, maxAdjustmentPct);
}

/**
 * Get ATR-adjusted exit thresholds.
 *
 * Returns thresholds with emergency SL widened based on symbol volatility.
 * Useful for avoiding premature stop-outs on volatile symbols.
 *
 * @param input Gate score, leverage, and ATR 1h
 * @returns ExitThresholds with ATR adjustment metadata
 */
export function getAtrAdjustedThresholds(input: AtrAdjustmentInput): AtrAdjustedThresholds {
  // Get base thresholds from score or leverage
  const baseThresholds = input.gateScore != null && input.gateScore > 0
    ? getExitThresholds(input.gateScore)
    : getExitThresholdsByLeverage(input.leverage ?? 10);

  // Calculate ATR adjustment
  const atrAdjustment = calculateAtrAdjustment(input.atr1hPct);

  // Apply adjustment (emergency SL is negative, so subtract adjustment to widen)
  const adjustedEmergencySlPct = baseThresholds.emergencySlPct - atrAdjustment;

  return {
    ...baseThresholds,
    baseEmergencySlPct: baseThresholds.emergencySlPct,
    atrAdjustment,
    adjustedEmergencySlPct,
    // Override with adjusted value
    emergencySlPct: adjustedEmergencySlPct,
  };
}

/**
 * Log ATR adjustment for debugging/monitoring.
 */
export function logAtrAdjustment(symbol: string, input: AtrAdjustmentInput, result: AtrAdjustedThresholds): void {
  if (result.atrAdjustment > 0) {
    logInfo(
      `[ATR-Adjuster] ${symbol}: ATR=${input.atr1hPct.toFixed(1)}% → SL widened ${result.baseEmergencySlPct}% → ${result.adjustedEmergencySlPct}% (adj=+${result.atrAdjustment.toFixed(1)}%)`
    );
  }
}
