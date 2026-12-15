/**
 * GateScore Gate — GateScore determines whether to EXIT, not just how much to close
 *
 * Fix 2 (2026-07-06): Interpose gateScore before thesisValidator scale-out.
 * HIGH score positions should NOT be scaled out on thesis weakening when PnL is low.
 *
 * Trust-based inversion: HIGH score → trust the signal → ignore minor thesis flags.
 */

import { getExitThresholds } from '../config/exitThresholdResolver';

export interface GateScoreGateInput {
  /** Gate score at entry (0-100 scale) */
  gateScore?: number;
  /** Current PnL % */
  pnlPct: number;
  /** Position duration in minutes */
  durationMinutes: number;
  /** Whether thesis validator flagged weakening */
  thesisWeakening: boolean;
  /** Whether thesis validator flagged invalid */
  thesisInvalid: boolean;
}

export interface GateScoreGateResult {
  /** Should this position be allowed to scale-out? */
  allowScaleOut: boolean;
  /** Should the thesis flag be overridden (ignored)? */
  overrideThesis: boolean;
  /** Reason for the decision */
  reason: string;
  /** Close percentage if allowed (30/40/50) */
  closePercent?: number;
}

/**
 * Determine if scale-out should proceed based on gateScore tier.
 *
 * Logic:
 *   HIGH (7-10):
 *     - PnPct < lockBeMinPct: IGNORE thesis flags, keep position
 *     - PnPct >= lockBeMinPct: Allow scale-out 30% only (keep 70% runner)
 *   MID (5-6.9):
 *     - Duration < 30min: IGNORE thesis flags
 *     - Duration >= 30min: Allow scale-out 40% (current behavior)
 *   LOW (3-4.9):
 *     - Allow scale-out 50% (tight protection)
 */
export function gateScoreGate(input: GateScoreGateInput): GateScoreGateResult {
  // Default: allow scale-out (safe default if no gateScore)
  if (input.gateScore === undefined || input.gateScore === null || input.gateScore <= 0) {
    return {
      allowScaleOut: input.thesisWeakening || input.thesisInvalid,
      overrideThesis: false,
      reason: 'no gateScore — default behavior',
      closePercent: 50,
    };
  }

  // Convert gateScore to tier thresholds (0-100 → exit thresholds)
  const score = input.gateScore > 15 ? input.gateScore / 10 : input.gateScore; // Handle mixed scale
  const thresholds = getExitThresholds(input.gateScore);

  // HIGH score (7-10): Trust the signal
  if (score >= 7) {
    // Don't exit when PnL is still below breakeven threshold
    if (input.pnlPct < thresholds.lockBeMinPct) {
      return {
        allowScaleOut: false,
        overrideThesis: true,
        reason: `HIGH score (${score.toFixed(1)}), PnL ${input.pnlPct.toFixed(2)}% < lockBE ${thresholds.lockBeMinPct}% — trusting signal, ignoring thesis`,
        closePercent: 0,
      };
    }
    // Allow scale-out but only 30% (keep 70% runner)
    return {
      allowScaleOut: true,
      overrideThesis: false,
      reason: `HIGH score (${score.toFixed(1)}), PnL ${input.pnlPct.toFixed(2)}% >= lockBE — scale-out 30%`,
      closePercent: 30,
    };
  }

  // MID score (5-6.9): Moderate protection
  if (score >= 5) {
    // If position is young (< 30 min), ignore thesis flags
    if (input.durationMinutes < 30) {
      return {
        allowScaleOut: false,
        overrideThesis: true,
        reason: `MID score (${score.toFixed(1)}), ${input.durationMinutes.toFixed(0)}min < 30min — too early for thesis check`,
        closePercent: 0,
      };
    }
    return {
      allowScaleOut: true,
      overrideThesis: false,
      reason: `MID score (${score.toFixed(1)}), ${input.durationMinutes.toFixed(0)}min >= 30min — scale-out 40%`,
      closePercent: 40,
    };
  }

  // LOW score (< 5): Tight protection — always scale-out on thesis weakening
  return {
    allowScaleOut: input.thesisWeakening || input.thesisInvalid,
    overrideThesis: false,
    reason: `LOW score (${score.toFixed(1)}) — tight protection, scale-out 50%`,
    closePercent: 50,
  };
}
