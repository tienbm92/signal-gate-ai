/**
 * SL Guardian Utilities — Pure computation helpers for slGuardianV3
 *
 * Extracted from slGuardianV3.ts.
 * Pure functions: nhận input → trả kết quả, không side effect, không exchange/DB.
 */

// ─── Dynamic Trailing Multiplier ──────────────────────────────────────────

export function calculateDynamicMultiplier(
  peakPnl: number,
  drawdownFromPeak: number,
  atr1h: number,
): number {
  if (peakPnl <= 0 || drawdownFromPeak <= 0) return 1.0;

  const drawdownRatio = drawdownFromPeak / peakPnl;

  let multiplier: number;
  if (drawdownRatio < 0.10) multiplier = 1.2;
  else if (drawdownRatio < 0.30) multiplier = 1.0;
  else if (drawdownRatio < 0.60) multiplier = 0.7;
  else multiplier = 0.4;

  if (atr1h > 3.0) multiplier *= 1.15;
  else if (atr1h < 1.0) multiplier *= 0.9;

  return Math.max(0.3, Math.min(1.5, multiplier));
}

// ─── Distance Multiplier ──────────────────────────────────────────────────

export function applyDistanceMultiplier(
  side: 'LONG' | 'SHORT',
  trailingSL: number,
  peakPrice: number,
  multiplier: number,
): number {
  if (multiplier === 1.0) return trailingSL;

  const currentDistance = side === 'LONG'
    ? (peakPrice - trailingSL) / peakPrice
    : (trailingSL - peakPrice) / peakPrice;

  const newDistance = currentDistance * multiplier;

  return side === 'LONG'
    ? peakPrice * (1 - newDistance)
    : peakPrice * (1 + newDistance);
}

// ─── Peak Price Update ────────────────────────────────────────────────────

export function updatePeakPrice(
  side: 'LONG' | 'SHORT',
  currentPrice: number,
  existingPeak: number,
): number {
  if (side === 'LONG') {
    return currentPrice > existingPeak ? currentPrice : existingPeak;
  }
  return currentPrice < existingPeak ? currentPrice : existingPeak;
}

// ─── Raw PnL ──────────────────────────────────────────────────────────────

export function getRawPnlPct(pnlPct: number, leverage: number): number {
  const lev = (leverage && leverage > 0) ? leverage : 1;
  return pnlPct / lev;
}