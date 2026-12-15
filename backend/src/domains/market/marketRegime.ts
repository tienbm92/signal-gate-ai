/**
 * L1 Market Regime (MFR) Orchestrator.
 *
 * Combines 7 evidence detectors via Noisy-OR to produce a single
 * market risk score → LOW / MODERATE / ELEVATED / HIGH.
 *
 * Source: docs/architecture/scoring-system/layer1-market-regime.md
 */

import { noisyOr } from './noisyOr.js';
import {
  MarketDataContext,
  EvidenceResult,
  regimeTypeEvidence,
  atrSpikeEvidence,
  adxExtremeEvidence,
  volumeAnomalyEvidence,
  fundingRateEvidence,
  oiChangeEvidence,
  correlationBreakEvidence,
} from './evidence/index.js';
import type { MFRConfig } from './config.js';
import type { MFRResult } from './types.js';

const MFR_LABELS: ['LOW', 'MODERATE', 'ELEVATED', 'HIGH'] = ['LOW', 'MODERATE', 'ELEVATED', 'HIGH'];
const MFR_ADJUSTMENTS = { LOW: 0, MODERATE: -0.5, ELEVATED: -1.0, HIGH: -2.0 };

export function assessMarketRegime(ctx: MarketDataContext, config: MFRConfig): MFRResult {
  const evidence: EvidenceResult[] = [
    regimeTypeEvidence(ctx, config.evidence.regime_type.weight),
    atrSpikeEvidence(ctx, config.evidence.atr_spike.weight),
    adxExtremeEvidence(ctx, config.evidence.adx_extreme.weight),
    volumeAnomalyEvidence(ctx, config.evidence.volume_anomaly.weight),
    fundingRateEvidence(ctx, config.evidence.funding_rate.weight),
    oiChangeEvidence(ctx, config.evidence.oi_change.weight),
    correlationBreakEvidence(ctx, config.evidence.correlation_break.weight),
  ];

  const evidenceInputs: Array<{ probability: number; weight: number }> = evidence
    .filter(e => e.triggered)
    .map(e => ({ probability: e.probability, weight: e.weight }));

  const totalRisk = noisyOr(evidenceInputs);

  let label: MFRResult['label'];
  if (totalRisk < config.thresholds.low) label = 'LOW';
  else if (totalRisk < config.thresholds.elevated) label = 'MODERATE';
  else if (totalRisk < config.thresholds.high) label = 'ELEVATED';
  else label = 'HIGH';

  return {
    totalRisk,
    label,
    adjustment: MFR_ADJUSTMENTS[label],
    evidence,
  };
}
