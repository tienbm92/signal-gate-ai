/**
 * Noisy-OR Engine — L1/L2 probabilistic evidence combination.
 *
 * P(total) = 1 - Π(1 - w_i × P_i)
 *
 * Source: docs/architecture/scoring-system/layer1-market-regime.md
 */

export interface EvidenceInput {
  probability: number;  // P_i ∈ [0,1]
  weight: number;       // w_i ∈ [0,1]
}

/**
 * Classic Noisy-OR: combines evidence into single probability.
 */
export function noisyOr(evidence: EvidenceInput[]): number {
  let product = 1;
  for (const e of evidence) {
    const p = Math.max(0, Math.min(1, e.probability));
    const w = Math.max(0, Math.min(1, e.weight));
    product *= (1 - w * p);
  }
  return 1 - product;
}

/**
 * Independent Noisy-OR: computes bullish and bearish probabilities separately,
 * then returns net direction ∈ [-1, +1].
 */
export function noisyOrIndependent(
  bullish: EvidenceInput[],
  bearish: EvidenceInput[],
): { probBullish: number; probBearish: number; netDirection: number } {
  const probBullish = noisyOr(bullish);
  const probBearish = noisyOr(bearish);
  const netDirection = probBullish - probBearish; // ∈ [-1, +1]
  return { probBullish, probBearish, netDirection };
}
