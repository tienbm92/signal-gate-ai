/**
 * Exit Evaluator — Pure exit pipeline computation utilities
 *
 * Extracted from positionWorkerV3.ts.
 * Pure functions: nhận input → trả kết quả, không side effect, không DB/exchange.
 *
 * Pattern: Strategy — per-direction logic, testable independently.
 */

// ─── Types ────────────────────────────────────────────────────────────────

export interface PositionSnapshot {
  symbol: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  size: number;
  leverage: number;
  stopLoss: number | null;
  takeProfit: number | null;
  currentPrice: number;
  pnlPercent: number;
  peakPnlPct: number;
  drawdownFromPeak: number;
  state: string;
  timeInMin: number;
  gateScoreAtEntry: number | null;
  createdAt: string;
}

export type ExitDecision =
  | { action: 'STOP_LOSS'; reason: 'sl_hit' }
  | { action: 'TAKE_PROFIT'; reason: 'tp_hit' }
  | { action: 'RECOVERY_EMERGENCY'; reason: 'pnl_critical' }
  | { action: 'TIME_BASED'; reason: 'time_exit' }
  | { action: 'HOLD'; reason: 'no_signal' };

// ─── SL/TP Checks ─────────────────────────────────────────────────────────

export function isStopLossHit(side: 'LONG' | 'SHORT', stopLoss: number, currentPrice: number): boolean {
  if (side === 'LONG') return currentPrice <= stopLoss;
  return currentPrice >= stopLoss;
}

export function isTakeProfitHit(side: 'LONG' | 'SHORT', takeProfit: number, currentPrice: number): boolean {
  if (side === 'LONG') return currentPrice >= takeProfit;
  return currentPrice <= takeProfit;
}

// ─── PnL Calculation ──────────────────────────────────────────────────────

export function calculatePnlPercent(
  side: 'LONG' | 'SHORT',
  entryPrice: number,
  currentPrice: number,
  leverage: number,
): number {
  if (currentPrice <= 0 || entryPrice <= 0) return 0;
  if (side === 'LONG') {
    return ((currentPrice - entryPrice) / entryPrice) * 100 * leverage;
  }
  return ((entryPrice - currentPrice) / entryPrice) * 100 * leverage;
}

// ─── Exit Priority ────────────────────────────────────────────────────────

export enum ExitPriority {
  TAKE_PROFIT = 1,
  TRAILING_STOP = 2,
  THESIS_SCALE_OUT = 3,
  CONTRA_TAKE_PROFIT = 4,
  DRAWDOWN_EXIT = 5,
  CONTRA_CUT_LOSS = 6,
  THESIS_INVALID = 7,
  EMERGENCY_CUT = 8,
  STOP_LOSS_HIT = 9,
}

export const EXIT_PRIORITY_ORDER: Record<string, ExitPriority> = {
  SCALE_OUT: ExitPriority.THESIS_SCALE_OUT,
  EARLY_EXIT: ExitPriority.THESIS_INVALID,
  DRAWDOWN_EXIT: ExitPriority.DRAWDOWN_EXIT,
  CONTRA_CUT_LOSS: ExitPriority.CONTRA_CUT_LOSS,
  CONTRA_TAKE_PROFIT: ExitPriority.CONTRA_TAKE_PROFIT,
  STOP_LOSS: ExitPriority.STOP_LOSS_HIT,
  EMERGENCY_CUT: ExitPriority.EMERGENCY_CUT,
};

export function getExitPriority(reason: string): number {
  return EXIT_PRIORITY_ORDER[reason] ?? 0;
}

// ─── Recovery Mode Threshold ──────────────────────────────────────────────

export const EMERGENCY_PNL_THRESHOLD = -10.0;

export function isPnlCritical(pnlPercent: number): boolean {
  return pnlPercent < EMERGENCY_PNL_THRESHOLD;
}

// ─── Drawdown Calculation ─────────────────────────────────────────────────

export function calculateDrawdown(
  peakPnlPct: number,
  currentPnlPct: number,
): number {
  const safePeak = Math.max(0, peakPnlPct);
  return safePeak - currentPnlPct;
}

export function calculatePeakPnl(
  currentPeakPnl: number,
  currentPnl: number,
): number {
  return Math.max(Math.max(0, currentPeakPnl), currentPnl);
}

// ─── Time-Based Exit ──────────────────────────────────────────────────────

export function shouldTimeBasedExit(
  timeInMin: number,
  pnlPercent: number,
  maxHoldMinutes: number = 480, // 8 hours default
  minPnlThreshold: number = -3.0,
): boolean {
  // Only consider time-based exit if PnL is not too negative
  if (pnlPercent <= minPnlThreshold) return false;
  return timeInMin >= maxHoldMinutes;
}

// ─── Recovery Mode Check ──────────────────────────────────────────────────

export function shouldEnterRecoveryMode(
  pnlPercent: number,
  dynamicThreshold: number,
): boolean {
  return pnlPercent < -dynamicThreshold;
}