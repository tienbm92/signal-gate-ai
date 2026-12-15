/**
 * Position Sizer — Score-driven dynamic position sizing.
 * Source: docs/plans/dynamic-position-sizing.md
 *
 * Formula: positionSizePct = basePct × scoreMultiplier × edgeRetention × marketAdj
 */

import { getScoreConfig } from './scoreConfigLoader.js';
import { logWarn } from '../observation/logger.js';

// ─── Types ─────────────────────────────────────────────────────────────────

export interface PositionSizeResult {
  /** Position size as percentage of balance */
  sizePct: number;
  /** Position size in USD (at current balance) */
  sizeUsd: number;
  /** Applied score multiplier */
  scoreMultiplier: number;
  /** Applied edge retention */
  edgeRetention: number;
  /** Applied volatility adjustment */
  marketAdj: number;
  /** Applied balance tier adjustment */
  balanceAdj: number;
}

export interface PositionSizerInput {
  gateScore: number | undefined | null;
  balance: number;
  edgeRetention: number; // from Edge Calculator (0.3-1.0)
  atrPct: number;        // current ATR % for volatility check
}

// ─── Cache ─────────────────────────────────────────────────────────────────

let cachedConfig: ReturnType<typeof loadConfig> | null = null;

function loadConfig() {
  try {
    const cfg = getScoreConfig();
    const ps = cfg.dynamicAdjustments.positionSizing;
    if (!ps) {
      logWarn('[PositionSizer] positionSizing not in config — using defaults');
      return null;
    }
    return ps;
  } catch {
    logWarn('[PositionSizer] Failed to load config — using defaults');
    return null;
  }
}

function getConfig() {
  if (cachedConfig === null) {
    cachedConfig = loadConfig();
  }
  return cachedConfig;
}

// ─── Public API ────────────────────────────────────────────────────────────

/**
 * Calculate position size percentage based on gate score, balance, edge, and volatility.
 *
 * Formula: positionSizePct = basePct × scoreMultiplier × edgeRetention × marketAdj
 */
export function calculatePositionSizePct(input: PositionSizerInput): PositionSizeResult {
  const cfg = getConfig();

  // Defaults when config unavailable
  const basePct = cfg?.basePct ?? 8.0;
  const maxPct = cfg?.maxPctPerPosition ?? 20.0;
  const scoreCfg = cfg?.scoreMultiplier ?? { numerator: 1.0, denominator: 30.0, minMultiplier: 0.5, maxMultiplier: 1.2 };
  const balanceThresholds = cfg?.balanceThresholds ?? {
    low: { below: 50, basePct: 3.0 },
    normal: { below: 500, basePct: 8.0 },
    high: { below: 999999, basePct: 10.0 },
  };
  const volAdj = cfg?.volatilityAdjustment ?? { atrThreshold: 5.0, highVolMultiplier: 0.7, extremeVolMultiplier: 0.5 };

  // 1. Balance tier adjustment
  let effectiveBasePct = basePct;
  if (input.balance < balanceThresholds.low.below) {
    effectiveBasePct = balanceThresholds.low.basePct;
  } else if (input.balance < balanceThresholds.normal.below) {
    effectiveBasePct = balanceThresholds.normal.basePct;
  } else {
    effectiveBasePct = balanceThresholds.high.basePct;
  }

  // 2. Score multiplier (normalize gate score from 0-100 scale)
  const score = input.gateScore;
  let scoreMultiplier: number;
  if (score === undefined || score === null || score <= 0) {
    scoreMultiplier = 1.0; // default when score unavailable
  } else {
    // Normalize: if score > 15, assume 0-100 scale, divide by 10
    const normalized = score > 15 ? score / 10 : score;
    scoreMultiplier = (normalized / scoreCfg.denominator) * scoreCfg.numerator;
    scoreMultiplier = Math.max(scoreCfg.minMultiplier, Math.min(scoreCfg.maxMultiplier, scoreMultiplier));
  }

  // 3. Edge retention (0.3-1.0)
  const edgeRetention = Math.max(0.3, Math.min(1.0, input.edgeRetention));

  // 4. Volatility adjustment
  let marketAdj = 1.0;
  if (input.atrPct > volAdj.atrThreshold * 2) {
    marketAdj = volAdj.extremeVolMultiplier;
  } else if (input.atrPct > volAdj.atrThreshold) {
    marketAdj = volAdj.highVolMultiplier;
  }

  // Final calculation
  const sizePct = effectiveBasePct * scoreMultiplier * edgeRetention * marketAdj;
  const cappedPct = Math.min(sizePct, maxPct);
  const sizeUsd = input.balance * (cappedPct / 100);

  return {
    sizePct: Math.round(cappedPct * 100) / 100,
    sizeUsd: Math.round(sizeUsd * 100) / 100,
    scoreMultiplier: Math.round(scoreMultiplier * 1000) / 1000,
    edgeRetention: Math.round(edgeRetention * 1000) / 1000,
    marketAdj: Math.round(marketAdj * 1000) / 1000,
    balanceAdj: Math.round((effectiveBasePct / basePct) * 1000) / 1000,
  };
}

/**
 * Force reload config — bypass cache.
 */
export function reloadPositionSizer(): void {
  cachedConfig = null;
}
