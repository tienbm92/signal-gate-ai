/**
 * Gate scoring orchestrator for L3 Signal Quality.
 * Source: docs/architecture/scoring-system/layer3-signal-quality.md
 *
 * Evidence is dynamically resolved from config array via evidenceRegistry.
 * To add a new evidence type:
 *   1. Add evidence function to evidenceRegistry below
 *   2. Add entry to signal.evidence[] in config
 *   No other code changes needed.
 */

import type { GateResult } from '../signal/types.js';
import type { SignalConfig } from '../signal/config.js';
import type { MFRResult } from '../market/types.js';
import type { SignalDataContext } from './evidence/index.js';
import {
    rsiEvidence,
    macdEvidence,
    volumeEvidence,
    srProximityEvidence,
    patternEvidence,
    timeframeAlignmentEvidence,
    // Phase 2 evidence (winrate-improvement-phase2.md)
    btcCorrelationEvidence,
    volatilityRegimeEvidence,
    adxTrendStrengthEvidence,
    fundingRateEvidence,
} from './evidence/index.js';
import { calculateWeightedSum } from './scorer.js';
import { classifySignal } from './signalClassifier.js';
import { applyMFRAdjustment } from './mfrAdjustment.js';

// ─── Evidence Registry ───────────────────────────────────────────────────
/**
 * Maps evidence type string → scoring function.
 * Add new evidence types here. Must match `type` field in EvidenceDef.
 */
type EvidenceFn = (ctx: SignalDataContext, weight: number) => { score: number };

const evidenceRegistry: Record<string, EvidenceFn> = {
    rsi: rsiEvidence,
    macd: macdEvidence,
    volume: volumeEvidence,
    sr_proximity: srProximityEvidence,
    pattern: patternEvidence,
    tf_alignment: timeframeAlignmentEvidence,
    // Phase 2 evidence (winrate-improvement-phase2.md)
    btc_correlation: btcCorrelationEvidence,
    volatility_regime: volatilityRegimeEvidence,
    adx_trend_strength: adxTrendStrengthEvidence,
    funding_rate_signal: fundingRateEvidence,
};

// ─── Scoring Input ───────────────────────────────────────────────────────

export interface ScoringInput {
    symbol: string;
    signalData: SignalDataContext;
    mfrResult: MFRResult;
    config: SignalConfig;
}

// ─── Main Scoring ────────────────────────────────────────────────────────

export function scoreSymbol(input: ScoringInput): GateResult {
    const cfg = input.config;

    // Dynamic evidence scoring — loop through enabled evidence from config
    const scores = cfg.evidence
        .filter(e => e.enabled)
        .map(e => {
            const fn = evidenceRegistry[e.type];
            if (!fn) {
                throw new Error(`[ScoringEngine] Unknown evidence type: "${e.type}" — register in evidenceRegistry`);
            }
            return { score: fn(input.signalData, e.weight).score, weight: e.weight };
        });

    const rawScore = calculateWeightedSum(scores);
    const adjustedScore = applyMFRAdjustment(rawScore, input.mfrResult.label, cfg.mfrAdjustment);

    const signalType = classifySignal({
        rsi: input.signalData.rsi,
        volumeRatio: input.signalData.volumeAvg20 > 0 ? input.signalData.volume / input.signalData.volumeAvg20 : 1,
        price: input.signalData.price,
        supportLevel: input.signalData.supportLevel,
        resistanceLevel: input.signalData.resistanceLevel,
    });

    const reasoning = buildReasoning(rawScore, adjustedScore, input.mfrResult.label, signalType);

    return { symbol: input.symbol, score: Math.round(adjustedScore * 10) / 10, signalType, reasoning };
}

function buildReasoning(raw: number, adjusted: number, mfrLabel: string, signalType: string): string {
    return `Score ${raw.toFixed(1)} -> ${adjusted.toFixed(1)} (MFR=${mfrLabel}), type=${signalType}`;
}

// ─── Batch Scoring ───────────────────────────────────────────────────────

export function scoreBatch(inputs: ScoringInput[]): GateResult[] {
    return inputs.map(scoreSymbol);
}

// ─── Filter Qualified Symbols ────────────────────────────────────────────

export function filterQualified(
    results: GateResult[],
    minScore: number,
): GateResult[] {
    return results.filter(r => r.score >= minScore);
}
