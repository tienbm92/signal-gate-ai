/**
 * L2 Market Direction Orchestrator.
 *
 * Combines 5 direction evidence via independent Noisy-OR (bullish vs bearish)
 * to produce market direction: BULLISH / BEARISH / NEUTRAL / CONFLICT.
 *
 * Source: docs/architecture/scoring-system/layer2-market-direction.md
 */

import { noisyOrIndependent } from './noisyOr.js';
import type { DirectionContext } from './direction/evidence/index.js';
import {
  btcEmaEvidence,
  btc4hChangeEvidence,
  rsiMomentumEvidence,
  orderbookImbalanceEvidence,
  fundingRateBiasEvidence,
} from './direction/evidence/index.js';
import type { DirectionConfig } from './config.js';
import type { DirectionResult } from './types.js';

export function assessMarketDirection(ctx: DirectionContext, config: DirectionConfig): DirectionResult {
  const evidences = [
    btcEmaEvidence(ctx, config.evidence.btc_ema.weight),
    btc4hChangeEvidence(ctx, config.evidence.btc_4h_change.weight),
    rsiMomentumEvidence(ctx, config.evidence.rsi_momentum.weight),
    orderbookImbalanceEvidence(ctx, config.evidence.orderbook_imbalance.weight),
    fundingRateBiasEvidence(ctx, config.evidence.funding_rate.weight),
  ];

  const bullishInputs = evidences
    .filter(e => e.probBullish > 0)
    .map(e => ({ probability: e.probBullish, weight: e.weight }));
  const bearishInputs = evidences
    .filter(e => e.probBearish > 0)
    .map(e => ({ probability: e.probBearish, weight: e.weight }));

  const { probBullish, probBearish, netDirection } = noisyOrIndependent(bullishInputs, bearishInputs);

  let label: DirectionResult['label'];
  if (probBullish > config.thresholds.conflict_min && probBearish > config.thresholds.conflict_min) {
    label = 'CONFLICT';
  } else if (netDirection > config.thresholds.signal_min && probBullish > 0.35) {
    label = 'BULLISH';
  } else if (netDirection < -config.thresholds.signal_min && probBearish > 0.35) {
    label = 'BEARISH';
  } else {
    label = 'NEUTRAL';
  }

  const confidence = Math.abs(netDirection);

  return { probBullish, probBearish, netDirection, label, confidence };
}
