/**
 * Position Score Re-Evaluator — Post-entry score re-evaluation (G4)
 *
 * Re-scores open positions each cycle based on current market conditions.
 * If score changed significantly from entry score, adjusts exit thresholds mid-flight.
 *
 * Scoring factors:
 * - Current PnL trend (improving vs deteriorating)
 * - ATR volatility (increasing vol = riskier)
 * - BTC trend alignment (position direction vs BTC trend)
 * - Time in position (aging = risk increases)
 *
 * Output: adjusted gate score (0-10) to use for exit threshold resolution
 */

export interface PositionReScoreInput {
  /** Gate score at original entry (0-10) */
  gateScoreAtEntry: number;
  /** Current PnL percentage */
  currentPnlPct: number;
  /** Peak PnL percentage since entry */
  peakPnlPct: number;
  /** Time in position (minutes) */
  timeInMin: number;
  /** Current ATR % for the symbol */
  atrPct?: number;
  /** BTC trend: BULLISH, BEARISH, NEUTRAL */
  btcTrend?: string;
  /** Position direction: LONG or SHORT */
  direction: string;
}

export interface PositionReScoreResult {
  /** Original gate score at entry */
  originalScore: number;
  /** Re-evaluated score (may be adjusted up or down) */
  rescoredScore: number;
  /** Adjustment applied (positive or negative) */
  adjustment: number;
  /** Reason for adjustment */
  reason: string[];
  /** Should use this score for exit thresholds? */
  shouldOverride: boolean;
}

/**
 * Re-score a position based on current market conditions.
 * Returns adjusted gate score that should be used for exit threshold resolution.
 *
 * Adjustment range: ±3 from original score (capped at 0-10)
 * - Score drops ≥2 points → shouldOverride = true (tighten exits)
 * - Score increases ≥2 points → shouldOverride = true (widen tolerance)
 */
export function rescorePosition(input: PositionReScoreInput): PositionReScoreResult {
  const reasons: string[] = [];
  let adjustment = 0;

  // ── Factor 1: PnL Trend ──
  // Compare current PnL vs peak PnL — how much has it decayed?
  if (input.peakPnlPct > 0.5) {
    const decay = (input.peakPnlPct - input.currentPnlPct) / input.peakPnlPct;
    if (decay > 0.5) {
      // Lost more than 50% of peak → significant deterioration
      adjustment -= 2;
      reasons.push(`PnL decay ${decay * 100}% from peak (${input.peakPnlPct.toFixed(1)}% → ${input.currentPnlPct.toFixed(1)}%)`);
    } else if (decay >= 0.25) {
      adjustment -= 1;
      reasons.push(`PnL decay ${decay * 100}% from peak`);
    } else if (input.currentPnlPct > input.peakPnlPct * 0.9) {
      // Still near peak → score slightly higher
      adjustment += 1;
      reasons.push(`PnL near peak (${input.currentPnlPct.toFixed(1)}% vs ${input.peakPnlPct.toFixed(1)}%)`);
    }
  } else if (input.currentPnlPct < -3) {
    // Deep in the red with no peak to compare
    adjustment -= 2;
    reasons.push(`Deep loss ${input.currentPnlPct.toFixed(1)}%, no peak recovery`);
  }

  // ── Factor 2: Volatility ──
  if (input.atrPct != null) {
    if (input.atrPct > 5) {
      // High volatility — riskier position
      adjustment -= 1.5;
      reasons.push(`High ATR ${input.atrPct.toFixed(1)}%`);
    } else if (input.atrPct > 3) {
      adjustment -= 0.5;
      reasons.push(`Moderate ATR ${input.atrPct.toFixed(1)}%`);
    } else if (input.atrPct < 1) {
      // Very low vol — position may be stale but low risk
      reasons.push(`Low ATR ${input.atrPct.toFixed(1)}% — stable`);
    }
  }

  // ── Factor 3: BTC Trend Alignment ──
  if (input.btcTrend && input.direction) {
    const bullish = input.btcTrend.toUpperCase() === 'BULLISH' || input.btcTrend.toUpperCase() === 'UPTREND';
    const bearish = input.btcTrend.toUpperCase() === 'BEARISH' || input.btcTrend.toUpperCase() === 'DOWNTREND';
    const direction = input.direction.toUpperCase();

    if (direction === 'LONG' && bullish) {
      adjustment += 1;
      reasons.push(`BTC ${input.btcTrend} aligns with LONG`);
    } else if (direction === 'LONG' && bearish) {
      adjustment -= 2;
      reasons.push(`BTC ${input.btcTrend} against LONG — dangerous`);
    } else if (direction === 'SHORT' && bearish) {
      adjustment += 1;
      reasons.push(`BTC ${input.btcTrend} aligns with SHORT`);
    } else if (direction === 'SHORT' && bullish) {
      adjustment -= 2;
      reasons.push(`BTC ${input.btcTrend} against SHORT — dangerous`);
    }
  }

  // ── Factor 4: Time Decay ──
  // Positions that age without profit → lower score
  if (input.timeInMin > 120 && input.currentPnlPct < 1) {
    adjustment -= 1;
    reasons.push(`Aging position (${input.timeInMin}min) without meaningful profit`);
  } else if (input.timeInMin > 60 && input.currentPnlPct < 0) {
    adjustment -= 0.5;
    reasons.push(`Stagnant loss after ${input.timeInMin}min`);
  }

  // ── Clamp ──
  const clampedAdjustment = Math.max(-3, Math.min(3, adjustment));
  const rescoredScore = Math.max(0, Math.min(10, input.gateScoreAtEntry + clampedAdjustment));

  const shouldOverride = Math.abs(clampedAdjustment) >= 2;

  return {
    originalScore: input.gateScoreAtEntry,
    rescoredScore,
    adjustment: clampedAdjustment,
    reason: reasons.length > 0 ? reasons : ['No significant changes from entry score'],
    shouldOverride,
  };
}
