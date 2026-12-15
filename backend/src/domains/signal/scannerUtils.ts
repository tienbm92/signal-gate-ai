/**
 * Scanner Utilities — Pure computation helpers for scannerWorkerV3
 *
 * Extracted from scannerWorkerV3.ts.
 * Pure functions: nhận input → trả kết quả, không side effect.
 */

// ─── Invalidation Distance ────────────────────────────────────────────────

export function calculateInvalidationPct(atrPercent: number): number {
  if (atrPercent <= 0) return 0.05;
  if (atrPercent < 1.0) return 0.03;
  if (atrPercent < 3.0) return 0.05;
  return 0.08;
}

// ─── Confidence Mapping ───────────────────────────────────────────────────

export type ConfidenceLevel = 'HIGH' | 'MEDIUM' | 'LOW';

export function mapConfidence(value: number): ConfidenceLevel {
  if (value >= 0.7) return 'HIGH';
  if (value >= 0.5) return 'MEDIUM';
  return 'LOW';
}

// ─── Array Utils ──────────────────────────────────────────────────────────

export function chunkArray<T>(arr: T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    batches.push(arr.slice(i, i + size));
  }
  return batches;
}

// ─── Quick RSI ────────────────────────────────────────────────────────────

export function quickRsi(closes: number[], period: number = 14): number {
  if (closes.length < period + 1) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const change = closes[i] - closes[i - 1];
    if (change > 0) { gains += change; }
    else { losses -= change; }
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - (100 / (1 + rs));
}

// ─── Invalidation Clamp ───────────────────────────────────────────────────

export function clampInvalidation(
  currentPrice: number,
  invalidationLevel: number,
  direction: 'LONG' | 'SHORT',
  atrPercent: number,
): number {
  const MIN_INVALIDATION_PCT = 0.03;
  const invDistance = Math.abs(invalidationLevel - currentPrice) / currentPrice;

  if (invDistance < MIN_INVALIDATION_PCT) {
    return direction === 'LONG'
      ? currentPrice * (1 - MIN_INVALIDATION_PCT)
      : currentPrice * (1 + MIN_INVALIDATION_PCT);
  }

  if (invDistance > 0.08) {
    const volInvalidationPct = calculateInvalidationPct(atrPercent);
    return direction === 'LONG'
      ? currentPrice * (1 - volInvalidationPct)
      : currentPrice * (1 + volInvalidationPct);
  }

  return invalidationLevel;
}