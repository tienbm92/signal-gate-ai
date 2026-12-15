/**
 * Signal domain config interfaces.
 * Source: docs/architecture/domains/signal.md
 *
 * Evidence is now array-based (EvidenceDef[]) for extensibility.
 * To add a new evidence type: register in scoringEngine evidenceRegistry + add to config.
 * No need to modify this interface.
 */

import type { EvidenceDef } from '../../config/schemas/scoreConfig.js';

// ─── Signal Type Rules ────────────────────────────────────────────────────

export interface SignalTypeRule {
    oversold: { rsi_max: number; sr_distance_pct: number };
    overbought: { rsi_min: number; sr_distance_pct: number };
    volume_spike: { volume_min_ratio: number };
    breakout: { level_break_pct: number; volume_min_ratio: number };
}

// ─── MFR Adjustment ───────────────────────────────────────────────────────

export interface MFRAdjustment {
    low: number;
    moderate: number;
    elevated: number;
    high: number;
}

// ─── Signal Config ────────────────────────────────────────────────────────

export interface SignalConfig {
    minScore: number;
    evidence: EvidenceDef[];
    signalTypes: SignalTypeRule;
    mfrAdjustment: MFRAdjustment;
}

// ─── Default Config Values ────────────────────────────────────────────────

export const defaultSignalConfig: SignalConfig = {
    minScore: 5,
    evidence: [
        { type: 'rsi',              weight: 0.12, enabled: true },
        { type: 'macd',             weight: 0.08, enabled: true },
        { type: 'volume',           weight: 0.15, enabled: true },
        { type: 'sr_proximity',     weight: 0.12, enabled: true },
        { type: 'pattern',          weight: 0.08, enabled: true },
        { type: 'tf_alignment',     weight: 0.15, enabled: true },
        { type: 'btc_correlation',  weight: 0.12, enabled: true },
        { type: 'volatility_regime', weight: 0.08, enabled: true },
        { type: 'adx_trend_strength', weight: 0.08, enabled: true },
        { type: 'funding_rate_signal', weight: 0.02, enabled: true },
    ],
    signalTypes: {
        oversold:    { rsi_max: 40, sr_distance_pct: 5 },
        overbought:  { rsi_min: 65, sr_distance_pct: 5 },
        volume_spike: { volume_min_ratio: 3.0 },
        breakout:    { level_break_pct: 1.0, volume_min_ratio: 1.5 },
    },
    mfrAdjustment: {
        low: 0,
        moderate: -0.5,
        elevated: -1.0,
        high: -2.0,
    },
};
