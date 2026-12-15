/**
 * 3-Tier Hybrid Gate — Pure Functions (Entry Decision Engine)
 *
 * Extracted from entryWorker.ts (L564-784, L1469-1514, L2252-2263).
 * ALL functions are pure — no side effects, no DB, no exchange, no logger.
 * Async data fetching stays in the worker; this module only computes decisions.
 *
 * ─── Architecture ───
 * Tier 1: Code Filter — score validation with dynamic threshold adjustments
 * Tier 2: Risk Filter — 5-factor risk assessment (volume, ATR, pos size, PnL, open positions)
 * Tier 0 Helpers: BTC double oversold, volume decline, invalidation check
 * Audit: Tier1/Tier2 audit data builders
 */

import type { EntryScoreResult } from '../../dataFilter/v2EntryLogic';
import type { Tier1AuditData, Tier2AuditData } from '../../audit/types';

// ═══════════════════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════════════════

export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export interface RiskFactor {
  name: string;
  level: RiskLevel;
  value?: number | string;
  threshold?: number;
}

export interface Tier1Result {
  passed: boolean;
  entryScore: EntryScoreResult;
  atSR: boolean;
  invalidationOk: boolean;
}

export interface Tier2Result {
  riskLevel: RiskLevel;
  riskScore: number;
  factors: RiskFactor[];
}

export interface Tier1Input {
  entryScore: EntryScoreResult;
  atSR: boolean;
  invalidationOk: boolean;
  config: {
    weightedEntryThreshold: number;
    mustHaveSupportResistance?: boolean;
  };
  /** Symbol winrate-based adjustment (from cooldownRegistry) */
  minScoreAdjustment: number;
  /** Time-based adjustment for risky hours */
  timeAdjustment: number;
  /** Performance tier score boost (excellent=-10, good=-5, warning=+10, poor=+20) */
  perfBoost: number;
  /** Gate-score-driven threshold adjustment (from entryThresholdResolver) */
  gateScoreThresholdAdjustment: number;
  /** ThresholdAgent floor — prevents low requiredScore from passing */
  thresholdAgentFloor?: number;
}

export interface Tier2Input {
  volume24hUsd: number;
  atrPercent: number;
  positionSizePct: number;
  dailyPnl: number;
  openPositions: number;
}

export interface Tier1AuditInput {
  tier1: Tier1Result;
  baseThreshold: number;
  adjustments: Array<{ name: string; value: number; reason: string }>;
  gateScore?: number;
  gateThresholdTier?: string;
  gateThresholdAdjustment?: number;
  perfTier?: string;
  perfBoost?: number;
  thresholdAgentFloor?: number;
  thresholdAgentRegime?: string;
}

// ═══════════════════════════════════════════════════════════════════════════
// TIER 0 HELPERS
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Check if current price has broken through invalidation level.
 * Pure function — no side effects.
 */
export function checkInvalidation(
  invalidationLevel: number | null | undefined,
  direction: 'LONG' | 'SHORT',
  currentPrice: number,
): boolean {
  if (invalidationLevel == null) {
    return true; // No invalidation level set → OK
  }
  if (direction === 'LONG') {
    return currentPrice >= invalidationLevel;
  } else {
    return currentPrice <= invalidationLevel;
  }
}

/**
 * Check BTC double oversold: both 15m and 1h RSI < 30.
 * Pure function — caller must compute RSI values externally.
 */
export function checkBtcDoubleOversold(rsi15m: number, rsi1h: number): boolean {
  return rsi15m < 30 && rsi1h < 30;
}

/**
 * Check volume decline: recent 5 candles avg < 0.5x of 20-candle avg.
 * Pure function — caller provides candles array.
 */
export function checkVolumeDecline(
  candles: Array<{ volume: number }>,
): boolean {
  if (candles.length < 20) return false;

  const avg20 = candles.slice(-20).reduce((s, c) => s + c.volume, 0) / 20;
  if (avg20 === 0) return false;

  const recent5 = candles.slice(-5).reduce((s, c) => s + c.volume, 0) / 5;
  return recent5 / avg20 < 0.5;
}

// ═══════════════════════════════════════════════════════════════════════════
// TIER 1: CODE FILTER
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Run Tier 1 Code Filter — entry score validation with dynamic threshold adjustments.
 *
 * Adjustments applied in order:
 * 1. Base threshold (config.weightedEntryThreshold)
 * 2. Symbol winrate adjustment (minScoreAdjustment)
 * 3. Time-based adjustment (risky hours)
 * 4. Performance tier boost (perfBoost)
 * 5. Gate-score-driven threshold (gateScoreThresholdAdjustment)
 * 6. ThresholdAgent floor (thresholdAgentFloor)
 *
 * Requires: score >= requiredScore AND (!srRequired || atSR) AND invalidationOk
 */
export function runTier1CodeFilter(input: Tier1Input): Tier1Result {
  const { entryScore, atSR, invalidationOk, config } = input;

  let requiredScore = config.weightedEntryThreshold;

  // Apply adjustments
  requiredScore += input.minScoreAdjustment;
  requiredScore += input.timeAdjustment;
  requiredScore += input.perfBoost;
  requiredScore += input.gateScoreThresholdAdjustment;

  // ThresholdAgent floor — prevents low requiredScore
  if (input.thresholdAgentFloor != null && input.thresholdAgentFloor > requiredScore) {
    requiredScore = input.thresholdAgentFloor;
  }

  const srRequired = config.mustHaveSupportResistance ?? false;
  const passed = entryScore.totalScore >= requiredScore
    && (!srRequired || atSR)
    && invalidationOk;

  return {
    passed,
    entryScore,
    atSR,
    invalidationOk,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// TIER 2: RISK FILTER
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Run Tier 2 Risk Filter — 5-factor risk assessment.
 *
 * Factors:
 * 1. 24h Volume: < 5M → HIGH(3), < 20M → MEDIUM(1), else LOW(0)
 * 2. ATR %: > 5% → HIGH(3), > 3% → MEDIUM(1), else LOW(0)
 * 3. Position Size: > 15% → HIGH(3), > 8% → MEDIUM(1), else LOW(0)
 * 4. Daily PnL: < -3% → HIGH(3), < -1% → MEDIUM(1), else LOW(0)
 * 5. Open Positions: >= 3 → HIGH(2), >= 2 → MEDIUM(1), else LOW(0)
 *
 * Overall: score >= 9 → HIGH, score >= 4 → MEDIUM, else LOW
 */
export function runTier2RiskFilter(input: Tier2Input): Tier2Result {
  const factors: RiskFactor[] = [];
  let riskScore = 0;

  // Factor 1: Volume
  const volumeRisk: RiskLevel = input.volume24hUsd < 5_000_000 ? 'HIGH'
    : input.volume24hUsd < 20_000_000 ? 'MEDIUM' : 'LOW';
  factors.push({
    name: 'volume_24h',
    level: volumeRisk,
    value: `${(input.volume24hUsd / 1_000_000).toFixed(1)}M`,
    threshold: 20_000_000,
  });
  riskScore += volumeRisk === 'HIGH' ? 3 : volumeRisk === 'MEDIUM' ? 1 : 0;

  // Factor 2: ATR (volatility)
  const atrRisk: RiskLevel = input.atrPercent > 5 ? 'HIGH'
    : input.atrPercent > 3 ? 'MEDIUM' : 'LOW';
  factors.push({
    name: 'atr_percent',
    level: atrRisk,
    value: `${input.atrPercent.toFixed(2)}%`,
    threshold: 3,
  });
  riskScore += atrRisk === 'HIGH' ? 3 : atrRisk === 'MEDIUM' ? 1 : 0;

  // Factor 3: Position size
  const positionRisk: RiskLevel = input.positionSizePct > 15 ? 'HIGH'
    : input.positionSizePct > 8 ? 'MEDIUM' : 'LOW';
  factors.push({
    name: 'position_size',
    level: positionRisk,
    value: `${input.positionSizePct.toFixed(1)}%`,
    threshold: 8,
  });
  riskScore += positionRisk === 'HIGH' ? 3 : positionRisk === 'MEDIUM' ? 1 : 0;

  // Factor 4: Daily PnL
  const pnlRisk: RiskLevel = input.dailyPnl < -3 ? 'HIGH'
    : input.dailyPnl < -1 ? 'MEDIUM' : 'LOW';
  factors.push({
    name: 'daily_pnl',
    level: pnlRisk,
    value: `${input.dailyPnl.toFixed(2)}%`,
    threshold: -1,
  });
  riskScore += pnlRisk === 'HIGH' ? 3 : pnlRisk === 'MEDIUM' ? 1 : 0;

  // Factor 5: Open positions count
  const positionsRisk: RiskLevel = input.openPositions >= 3 ? 'HIGH'
    : input.openPositions >= 2 ? 'MEDIUM' : 'LOW';
  factors.push({
    name: 'open_positions',
    level: positionsRisk,
    value: input.openPositions.toString(),
    threshold: 2,
  });
  riskScore += positionsRisk === 'HIGH' ? 2 : positionsRisk === 'MEDIUM' ? 1 : 0;

  // Calculate overall risk level
  const riskLevel: RiskLevel = riskScore >= 9 ? 'HIGH' : riskScore >= 4 ? 'MEDIUM' : 'LOW';

  return { riskLevel, riskScore, factors };
}

// ═══════════════════════════════════════════════════════════════════════════
// AUDIT BUILDERS
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Build Tier 1 audit data from code filter result.
 * Captures all adjustments for replayable decision trail.
 */
export function buildTier1AuditData(input: Tier1AuditInput): Tier1AuditData {
  const { tier1, baseThreshold } = input;
  const adjustments = [...input.adjustments]; // Clone to avoid mutation

  let finalRequiredScore = baseThreshold;
  for (const adj of adjustments) {
    finalRequiredScore += adj.value;
  }

  // Apply gate threshold adjustment
  if (input.gateThresholdAdjustment != null && input.gateThresholdAdjustment !== 0) {
    finalRequiredScore += input.gateThresholdAdjustment;
    adjustments.push({
      name: 'gate_threshold',
      value: input.gateThresholdAdjustment,
      reason: `Gate ${input.gateThresholdTier ?? 'unknown'} (score=${input.gateScore ?? 'N/A'})`,
    });
  }

  // Apply performance tier
  if (input.perfBoost != null && input.perfBoost !== 0) {
    finalRequiredScore += input.perfBoost;
    adjustments.push({
      name: 'performance_tier',
      value: input.perfBoost,
      reason: `Tier [${input.perfTier ?? 'unknown'}] adjustment`,
    });
  }

  // ThresholdAgent floor
  if (input.thresholdAgentFloor != null && input.thresholdAgentFloor > finalRequiredScore) {
    const prev = finalRequiredScore;
    finalRequiredScore = input.thresholdAgentFloor;
    adjustments.push({
      name: 'threshold_agent',
      value: input.thresholdAgentFloor - prev,
      reason: `Floor ${input.thresholdAgentFloor} > calculated (${input.thresholdAgentRegime ?? 'unknown'})`,
    });
  }

  return {
    baseScore: tier1.entryScore.totalScore,
    requiredScore: baseThreshold,
    adjustments,
    finalRequiredScore,
    entryScore: tier1.entryScore.totalScore,
    passed: tier1.passed,
    atSR: tier1.atSR,
    invalidationOk: tier1.invalidationOk,
  };
}

/**
 * Build Tier 2 audit data from risk filter result.
 */
export function buildTier2AuditData(result: Tier2Result): Tier2AuditData {
  return {
    riskLevel: result.riskLevel,
    riskScore: result.riskScore,
    factors: result.factors.map(f => ({
      name: f.name,
      level: f.level,
      value: String(f.value ?? ''),
      riskPoints: f.level === 'HIGH' ? 3 : f.level === 'MEDIUM' ? 1 : 0,
    })),
  };
}