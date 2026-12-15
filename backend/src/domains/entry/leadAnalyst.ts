/**
 * Lead Analyst Fallback — Rule-based entry decision logic
 *
 * Extracted from entryWorker.ts.
 * Pure function: nhận prediction context → trả decision + reason.
 * Worker keeps the logging responsibility.
 */

// ─── Types ──────────────────────────────────────────────────────────────────

export interface LeadAnalystInput {
  direction: 'LONG' | 'SHORT';
  confidence: 'HIGH' | 'MEDIUM' | 'LOW' | null;
  symbol: string;
  marketContext: { btcTrend: string; fearGreed: number };
  learningCtx: { symbolWinRate: number; totalTrades: number };
}

export interface LeadAnalystResult {
  decision: 'LONG' | 'SHORT' | 'SKIP';
  reason: string;
}

// ─── Decision Logic ─────────────────────────────────────────────────────────

export function evaluateLeadAnalyst(input: LeadAnalystInput): LeadAnalystResult {
  const { direction, confidence, symbol, marketContext, learningCtx } = input;

  // Check for counter-trend entries
  const isCounterTrend = (
    (marketContext.btcTrend === 'BEARISH' && direction === 'LONG') ||
    (marketContext.btcTrend === 'BULLISH' && direction === 'SHORT')
  );

  // Counter-trend + LOW/MEDIUM → SKIP (too risky)
  if (isCounterTrend && confidence !== 'HIGH') {
    return {
      decision: 'SKIP',
      reason: `${symbol}: Counter-trend + ${confidence} confidence → SKIP. Only HIGH confidence counter-trend allowed.`,
    };
  }

  // Counter-trend + HIGH but in Extreme Fear zone → also SKIP
  if (isCounterTrend && marketContext.fearGreed < 25) {
    return {
      decision: 'SKIP',
      reason: `${symbol}: Counter-trend + Extreme Fear (F&G=${marketContext.fearGreed}) → SKIP`,
    };
  }

  // LEARNING CHECK: If symbol win rate < 25% and confidence not HIGH → Require extra caution
  if (learningCtx.totalTrades >= 3 && learningCtx.symbolWinRate < 0.25 && confidence !== 'HIGH') {
    return {
      decision: 'SKIP',
      reason: `${symbol}: Win rate ${(learningCtx.symbolWinRate * 100).toFixed(0)}% < 25% + confidence ${confidence} → SKIP`,
    };
  }

  // Normal case: follow confidence
  if (confidence === 'HIGH' || confidence === 'MEDIUM') {
    return {
      decision: direction,
      reason: `${symbol}: Confidence ${confidence} → follow ${direction}`,
    };
  }

  // LOW confidence → SKIP
  return {
    decision: 'SKIP',
    reason: `${symbol}: LOW confidence → SKIP`,
  };
}