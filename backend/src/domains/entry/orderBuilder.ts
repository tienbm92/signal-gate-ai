/**
 * Order Builder — Entry order construction utilities
 *
 * Extracted from entryWorker.ts.
 * Pure functions: nhận input → trả kết quả, không side effect.
 *
 * Pattern: Strategy — per-direction logic, testable independently.
 */

import { calculateSlDistanceFromAtr } from '../../utils/helpers';
import { getScoreConfig } from '../../config/scoreConfigLoader';

// ─── Types ────────────────────────────────────────────────────────────────

export interface StopLossInput {
  direction: 'LONG' | 'SHORT';
  currentPrice: number;
  invalidationLevel: number | null;
  gateScore: number | null;
  atrPercent?: number;
}

// ─── Constants ────────────────────────────────────────────────────────────

/** Absolute maximum SL distance — 6.5% hard ceiling */
export const ABSOLUTE_MAX_SL_PCT = 0.065;

// ─── Stop Loss ────────────────────────────────────────────────────────────

export function calculateStopLoss(input: StopLossInput): number {
  const { direction, currentPrice, invalidationLevel, gateScore, atrPercent } = input;

  // Base SL from invalidation level or ATR fallback
  let slPrice: number;
  if (invalidationLevel) {
    slPrice = invalidationLevel;
  } else {
    const slDistPct = atrPercent != null && atrPercent > 0
      ? calculateSlDistanceFromAtr(atrPercent) / 100
      : 0.035;
    slPrice = direction === 'LONG'
      ? currentPrice * (1 - slDistPct)
      : currentPrice * (1 + slDistPct);
  }

  // VOLATILITY CAP: If SL distance > ATR × scoreMultiplier, cap it
  if (atrPercent != null && atrPercent > 0) {
    const normalizedScore = gateScore != null && gateScore > 15 ? gateScore / 10 : (gateScore ?? 5);
    const cfg = getScoreConfig();
    const maxSlAtrConfig = cfg.entry?.tier3?.max_sl_distance_atr;
    let maxSlAtrMultiplier: number;
    if (normalizedScore >= 7) {
      maxSlAtrMultiplier = maxSlAtrConfig?.high_score ?? 2.0;
    } else if (normalizedScore >= 5) {
      maxSlAtrMultiplier = maxSlAtrConfig?.mid_score ?? 1.5;
    } else {
      maxSlAtrMultiplier = maxSlAtrConfig?.low_score ?? 1.0;
    }

    const maxSlDistancePct = (atrPercent / 100) * maxSlAtrMultiplier;
    const actualSlDistancePct = Math.abs(slPrice - currentPrice) / currentPrice;

    if (actualSlDistancePct > maxSlDistancePct) {
      slPrice = direction === 'LONG'
        ? currentPrice * (1 - maxSlDistancePct)
        : currentPrice * (1 + maxSlDistancePct);
    }
  }

  // ABSOLUTE HARD CAP: 6.5%
  const currentSlDistance = Math.abs(slPrice - currentPrice) / currentPrice;
  if (currentSlDistance > ABSOLUTE_MAX_SL_PCT) {
    slPrice = direction === 'LONG'
      ? currentPrice * (1 - ABSOLUTE_MAX_SL_PCT)
      : currentPrice * (1 + ABSOLUTE_MAX_SL_PCT);
  }

  return slPrice;
}

// ─── Take Profit ──────────────────────────────────────────────────────────

export function calculateTakeProfit(
  direction: 'LONG' | 'SHORT',
  currentPrice: number,
  targetPrice?: number | null,
): number {
  if (targetPrice) return targetPrice;
  // Fallback: 4% above/below entry (2:1 RR)
  return direction === 'LONG' ? currentPrice * 1.04 : currentPrice * 0.96;
}

// ─── Leverage ─────────────────────────────────────────────────────────────

export function getLeverageFromNumericConfidence(numericConf: number): number {
  if (numericConf >= 0.75) return 5;
  if (numericConf >= 0.65) return 4;
  if (numericConf >= 0.55) return 3;
  return 2;
}

// ─── Zone Buffer ──────────────────────────────────────────────────────────

export function calculateZoneBuffer(atrPercent: number): number {
  if (atrPercent <= 0) return 0.005;
  if (atrPercent < 1.0) return 0.003;
  if (atrPercent < 3.0) return 0.005;
  return 0.008;
}

export function calculateNoiseBuffer(atrPercent: number): number {
  if (atrPercent <= 0) return 0.05;
  if (atrPercent < 1.0) return 0.03;
  if (atrPercent < 3.0) return 0.05;
  return 0.08;
}

// ─── Time-based Score Adjustment ──────────────────────────────────────────

export function getTimeBasedScoreAdjustment(): number {
  const scoreCfg = getScoreConfig();
  const timeCfg = scoreCfg.dynamicAdjustments?.timeBased;
  if (!timeCfg?.enabled) return 0;

  const tz = timeCfg.timezone || 'Asia/Ho_Chi_Minh';
  const now = new Date();
  const vnHour = (tz === 'Asia/Ho_Chi_Minh' || tz === 'Asia/Saigon')
    ? (now.getUTCHours() + 7) % 24
    : now.getUTCHours();

  for (const window of timeCfg.windows) {
    const [startH, startM] = window.start.split(':').map(Number);
    const [endH, endM] = window.end.split(':').map(Number);
    const startMinutes = startH * 60 + startM;
    const endMinutes = endH * 60 + endM;
    const currentMinutes = vnHour * 60 + now.getUTCMinutes();

    if (currentMinutes >= startMinutes && currentMinutes < endMinutes) {
      return window.scoreBoost;
    }
  }
  return 0;
}