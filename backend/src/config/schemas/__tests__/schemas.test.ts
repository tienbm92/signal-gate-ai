/**
 * Zod schema validation tests.
 * Tests: valid configs pass, invalid configs reject, boundary values, preset validation.
 */

import {
    MFRConfigSchema,
    DirectionConfigSchema,
    MarketDataCacheConfigSchema,
} from '../market';
import { SignalConfigSchema } from '../scoreConfig';
import { DecisionConfigSchema } from '../decision';
import { EntryConfigSchema } from '../entry';
import { PositionConfigSchema } from '../position';
import { LearningConfigSchema } from '../learning';

// ─── Valid Sample Configs ──────────────────────────────────────────────────

const validMFRConfig = {
    evidence: {
        regime_type:    { weight: 0.20, enabled: true },
        atr_spike:      { weight: 0.15, enabled: true },
        adx_extreme:    { weight: 0.10, enabled: true },
        volume_anomaly: { weight: 0.15, enabled: true },
        funding_rate:   { weight: 0.15, enabled: true },
        oi_change:      { weight: 0.10, enabled: true },
        correlation_break: { weight: 0.15, enabled: true },
    },
    thresholds: { low: 0.25, moderate: 0.45, elevated: 0.45, high: 0.65 },
};

const validDirectionConfig = {
    evidence: {
        btc_ema:             { weight: 0.25 },
        btc_4h_change:       { weight: 0.20 },
        rsi_momentum:        { weight: 0.20 },
        orderbook_imbalance: { weight: 0.15 },
        funding_rate:        { weight: 0.10 },
    },
    thresholds: { conflict_min: 0.45, neutral_max: 0.15, signal_min: 0.35 },
};

const validSignalConfig = {
    minScore: 5,
    evidence: [
        { type: 'rsi',          weight: 0.20, enabled: true },
        { type: 'macd',         weight: 0.20, enabled: true },
        { type: 'volume',       weight: 0.15, enabled: true },
        { type: 'sr_proximity', weight: 0.15, enabled: true },
        { type: 'pattern',      weight: 0.15, enabled: true },
        { type: 'tf_alignment', weight: 0.15, enabled: true },
    ],
    signalTypes: {
        oversold:     { rsi_max: 40, sr_distance_pct: 5 },
        overbought:   { rsi_min: 65, sr_distance_pct: 5 },
        volume_spike: { volume_min_ratio: 3.0 },
        breakout:     { level_break_pct: 1.0, volume_min_ratio: 1.5 },
    },
    mfrAdjustment: { low: 0, moderate: -0.5, elevated: -1.0, high: -2.0 },
};

const validDecisionConfig = {
    method: 'decision_tree',
    alignment: {
        oversold:     { bullish_threshold: 0.10, conflict_threshold: -0.30 },
        overbought:   { bearish_threshold: -0.10, conflict_threshold: 0.30 },
        volume_spike: { bullish_threshold: 0.15, bearish_threshold: -0.15 },
        breakout:     { bullish_threshold: 0.10, bearish_threshold: -0.10 },
    },
    confirmation: {
        volume_min_ratio: 1.2,
        mtf_min_adx: 20,
        sr_max_distance_pct: 1.5,
        strong_min_confirms: 2,
        weak_min_confirms: 1,
    },
    confidence: {
        strong_base: 0.6,
        strong_per_confirm: 0.1,
        weak: 0.45,
        min_gate_score_for_weak: 5,
    },
    zones: {
        entry_atr_multiplier: 1.5,
        invalidation_atr_multiplier: 2.0,
        target_atr_multiplier: 3.0,
    },
    ttl: { '15m': 60, '1h': 120, '4h': 240 },
};

const validEntryConfig = {
    tier0: {
        fear_greed_min: 15,
        btc_4h_change_min: -5.0,
        mfr_max_label: 'ELEVATED',
    },
    tier1: {
        min_score: 50,
        sr_max_distance_pct: 15,
        rsi_long_min: 50,
        rsi_short_max: 50,
        volume_min_ratio: 1.0,
    },
    tier2: {
        min_volume_24h: 1_000_000,
        min_atr_pct: 1.0,
        max_concurrent_positions: 3,
    },
    tier3: {
        ttl_grace_period_min: 5,
        entry_zone_tolerance_pct: 0.5,
    },
    risk: {
        max_leverage: 5,
        max_position_size_usd: 1000,
        max_total_exposure_usd: 5000,
    },
};

const validPositionConfig = {
    states: {
        emergency_close_pnl_pct: -3.0,
        profit_zone_min_pct: 2.0,
        lock_breakeven_min_pct: 5.0,
        lock_breakeven_min_time_min: 30,
        scale_out_min_pct: 10.0,
        scale_out_max_drawdown_pct: 20.0,
        scale_out_min_time_min: 60,
        scale_out_close_pct: 50,
        stale_max_time_min: 120,
        tighten_sl_stale_time_min: 120,
    },
    trailing: {
        chandelier_atr_multiplier: 2.5,
        mtf_timeframes: ['15m', '1h', '4h'],
        breakeven_add_fee_pct: 0.1,
        trail_min_move_pct: 0.5,
    },
    drawdown: {
        high_urgency_pct: 50,
        medium_urgency_pct: 30,
        low_urgency_pct: 10,
    },
};

const validLearningConfig = {
    patterns: {
        regime_mismatch:    { enabled: true },
        quick_loss:         { enabled: true, max_hold_time_min: 15 },
        strong_entry:       { enabled: true, min_pnl_pct: 2.0, max_time_min: 30 },
        sl_proximity_fail:  { enabled: true, max_sl_distance_pct: 0.5 },
        counter_trend_win:  { enabled: true },
        volume_confirm_win: { enabled: true, min_volume_ratio: 2.0 },
        mfr_reject_win:     { enabled: true },
    },
    distillation: {
        avoid:      { min_occurrences: 5, max_win_rate: 0.3 },
        prioritize: { min_occurrences: 5, min_win_rate: 0.7 },
        early_exit: { min_occurrences: 3, max_avg_pnl: -1.5 },
    },
    retention: {
        max_pattern_age_days: 30,
        min_occurrences_to_keep: 3,
    },
};

// ─── Helper ────────────────────────────────────────────────────────────────

function expectFail(schema: any, data: unknown) {
    const result = schema.safeParse(data);
    expect(result.success).toBe(false);
}

function expectPass(schema: any, data: unknown) {
    const result = schema.safeParse(data);
    expect(result.success).toBe(true);
    return result;
}

// ─── MFR Config Tests ─────────────────────────────────────────────────────

describe('MFRConfigSchema', () => {
    it('passes valid config', () => {
        expectPass(MFRConfigSchema, validMFRConfig);
    });

    it('rejects missing evidence', () => {
        expectFail(MFRConfigSchema, { ...validMFRConfig, evidence: {} });
    });

    it('rejects weight sum too low (0.80)', () => {
        const cfg = {
            ...validMFRConfig,
            evidence: {
                regime_type:    { weight: 0.10, enabled: true },
                atr_spike:      { weight: 0.10, enabled: true },
                adx_extreme:    { weight: 0.10, enabled: true },
                volume_anomaly: { weight: 0.10, enabled: true },
                funding_rate:   { weight: 0.10, enabled: true },
                oi_change:      { weight: 0.10, enabled: true },
                correlation_break: { weight: 0.10, enabled: true }, // 0.70 total
            },
        };
        expectFail(MFRConfigSchema, cfg);
    });

    it('rejects weight sum too high (1.20)', () => {
        const cfg = {
            ...validMFRConfig,
            evidence: {
                regime_type:    { weight: 0.25, enabled: true },
                atr_spike:      { weight: 0.20, enabled: true },
                adx_extreme:    { weight: 0.15, enabled: true },
                volume_anomaly: { weight: 0.20, enabled: true },
                funding_rate:   { weight: 0.20, enabled: true },
                oi_change:      { weight: 0.15, enabled: true },
                correlation_break: { weight: 0.15, enabled: true }, // 1.30 total
            },
        };
        expectFail(MFRConfigSchema, cfg);
    });

    it('accepts weight sum at 0.96 (within tolerance)', () => {
        const cfg = {
            ...validMFRConfig,
            evidence: {
                ...validMFRConfig.evidence,
                correlation_break: { weight: 0.11, enabled: true }, // 0.96 total
            },
        };
        expectPass(MFRConfigSchema, cfg);
    });

    it('accepts weight sum at 1.04 (within tolerance)', () => {
        const cfg = {
            ...validMFRConfig,
            evidence: {
                ...validMFRConfig.evidence,
                correlation_break: { weight: 0.19, enabled: true }, // 1.04 total
            },
        };
        expectPass(MFRConfigSchema, cfg);
    });

    it('rejects wrong threshold order (high < low)', () => {
        expectFail(MFRConfigSchema, {
            ...validMFRConfig,
            thresholds: { low: 0.70, moderate: 0.50, elevated: 0.50, high: 0.30 },
        });
    });

    it('rejects enabled as non-boolean', () => {
        expectFail(MFRConfigSchema, {
            ...validMFRConfig,
            evidence: {
                ...validMFRConfig.evidence,
                regime_type: { weight: 0.20, enabled: 'true' },
            },
        });
    });
});

// ─── Direction Config Tests ───────────────────────────────────────────────

describe('DirectionConfigSchema', () => {
    it('passes valid config', () => {
        expectPass(DirectionConfigSchema, validDirectionConfig);
    });

    it('rejects weight sum too low', () => {
        expectFail(DirectionConfigSchema, {
            ...validDirectionConfig,
            evidence: {
                btc_ema:             { weight: 0.10 },
                btc_4h_change:       { weight: 0.10 },
                rsi_momentum:        { weight: 0.10 },
                orderbook_imbalance: { weight: 0.10 },
                funding_rate:        { weight: 0.10 }, // 0.50
            },
        });
    });

    it('rejects signal_min <= neutral_max', () => {
        expectFail(DirectionConfigSchema, {
            ...validDirectionConfig,
            thresholds: { conflict_min: 0.45, neutral_max: 0.30, signal_min: 0.20 },
        });
    });
});

// ─── Signal Config Tests ──────────────────────────────────────────────────

describe('SignalConfigSchema', () => {
    it('passes valid config', () => {
        expectPass(SignalConfigSchema, validSignalConfig);
    });

    it('rejects minScore out of range (11)', () => {
        expectFail(SignalConfigSchema, {
            ...validSignalConfig,
            minScore: 11,
        });
    });

    it('rejects minScore out of range (-1)', () => {
        expectFail(SignalConfigSchema, {
            ...validSignalConfig,
            minScore: -1,
        });
    });

    it('rejects missing signal type', () => {
        expectFail(SignalConfigSchema, {
            ...validSignalConfig,
            signalTypes: {
                oversold:     { rsi_max: 40, sr_distance_pct: 5 },
                overbought:   { rsi_min: 65, sr_distance_pct: 5 },
                volume_spike: { volume_min_ratio: 3.0 },
                // breakout missing
            },
        });
    });

    it('rejects missing mfrAdjustment key', () => {
        expectFail(SignalConfigSchema, {
            ...validSignalConfig,
            mfrAdjustment: { low: 0, moderate: -0.5, elevated: -1.0 }, // high missing
        });
    });

    it('rejects weight sum too low', () => {
        expectFail(SignalConfigSchema, {
            ...validSignalConfig,
            evidence: [
                { type: 'rsi',          weight: 0.10, enabled: true },
                { type: 'macd',         weight: 0.10, enabled: true },
                { type: 'volume',       weight: 0.10, enabled: true },
                { type: 'sr_proximity', weight: 0.10, enabled: true },
                { type: 'pattern',      weight: 0.10, enabled: true },
                { type: 'tf_alignment', weight: 0.10, enabled: true }, // 0.60
            ],
        });
    });
});

// ─── Decision Config Tests ────────────────────────────────────────────────

describe('DecisionConfigSchema', () => {
    it('passes valid config', () => {
        expectPass(DecisionConfigSchema, validDecisionConfig);
    });

    it('rejects non decision_tree method', () => {
        expectFail(DecisionConfigSchema, {
            ...validDecisionConfig,
            method: 'random_forest',
        });
    });

    it('rejects negative confirmation threshold', () => {
        expectFail(DecisionConfigSchema, {
            ...validDecisionConfig,
            confirmation: {
                ...validDecisionConfig.confirmation,
                volume_min_ratio: -1.0,
            },
        });
    });

    it('rejects confidence > 1', () => {
        expectFail(DecisionConfigSchema, {
            ...validDecisionConfig,
            confidence: {
                ...validDecisionConfig.confidence,
                strong_base: 1.5,
            },
        });
    });

    it('rejects negative TTL value', () => {
        expectFail(DecisionConfigSchema, {
            ...validDecisionConfig,
            ttl: { '15m': 60, '1h': -120, '4h': 240 },
        });
    });

    it('rejects zero min_confirms', () => {
        expectFail(DecisionConfigSchema, {
            ...validDecisionConfig,
            confirmation: {
                ...validDecisionConfig.confirmation,
                strong_min_confirms: 0,
            },
        });
    });
});

// ─── Entry Config Tests ───────────────────────────────────────────────────

describe('EntryConfigSchema', () => {
    it('passes valid config', () => {
        expectPass(EntryConfigSchema, validEntryConfig);
    });

    it('rejects invalid mfr_max_label', () => {
        expectFail(EntryConfigSchema, {
            ...validEntryConfig,
            tier0: {
                ...validEntryConfig.tier0,
                mfr_max_label: 'HIGH',
            },
        });
    });

    it('rejects max_concurrent_positions < 1', () => {
        expectFail(EntryConfigSchema, {
            ...validEntryConfig,
            tier2: {
                ...validEntryConfig.tier2,
                max_concurrent_positions: 0,
            },
        });
    });

    it('rejects negative max_leverage', () => {
        expectFail(EntryConfigSchema, {
            ...validEntryConfig,
            risk: {
                ...validEntryConfig.risk,
                max_leverage: -1,
            },
        });
    });

    it('rejects fear_greed_min > 100', () => {
        expectFail(EntryConfigSchema, {
            ...validEntryConfig,
            tier0: {
                ...validEntryConfig.tier0,
                fear_greed_min: 150,
            },
        });
    });
});

// ─── Position Config Tests ────────────────────────────────────────────────

describe('PositionConfigSchema', () => {
    it('passes valid config', () => {
        expectPass(PositionConfigSchema, validPositionConfig);
    });

    it('rejects emergency_close_pnl_pct positive', () => {
        expectFail(PositionConfigSchema, {
            ...validPositionConfig,
            states: {
                ...validPositionConfig.states,
                emergency_close_pnl_pct: 3.0,
            },
        });
    });

    it('rejects profit_zone_min_pct negative', () => {
        expectFail(PositionConfigSchema, {
            ...validPositionConfig,
            states: {
                ...validPositionConfig.states,
                profit_zone_min_pct: -2.0,
            },
        });
    });

    it('rejects chandelier_atr_multiplier = 0', () => {
        expectFail(PositionConfigSchema, {
            ...validPositionConfig,
            trailing: {
                ...validPositionConfig.trailing,
                chandelier_atr_multiplier: 0,
            },
        });
    });

    it('rejects wrong drawdown threshold order', () => {
        expectFail(PositionConfigSchema, {
            ...validPositionConfig,
            drawdown: {
                high_urgency_pct: 10,
                medium_urgency_pct: 30,
                low_urgency_pct: 50,
            },
        });
    });

    it('rejects empty mtf_timeframes', () => {
        expectFail(PositionConfigSchema, {
            ...validPositionConfig,
            trailing: {
                ...validPositionConfig.trailing,
                mtf_timeframes: [],
            },
        });
    });
});

// ─── Learning Config Tests ────────────────────────────────────────────────

describe('LearningConfigSchema', () => {
    it('passes valid config', () => {
        expectPass(LearningConfigSchema, validLearningConfig);
    });

    it('rejects distillation min_occurrences = 0', () => {
        expectFail(LearningConfigSchema, {
            ...validLearningConfig,
            distillation: {
                ...validLearningConfig.distillation,
                avoid: { min_occurrences: 0, max_win_rate: 0.3 },
            },
        });
    });

    it('rejects win_rate out of range (1.5)', () => {
        expectFail(LearningConfigSchema, {
            ...validLearningConfig,
            distillation: {
                ...validLearningConfig.distillation,
                prioritize: { min_occurrences: 5, min_win_rate: 1.5 },
            },
        });
    });

    it('rejects win_rate out of range (-0.1)', () => {
        expectFail(LearningConfigSchema, {
            ...validLearningConfig,
            distillation: {
                ...validLearningConfig.distillation,
                avoid: { min_occurrences: 5, max_win_rate: -0.1 },
            },
        });
    });

    it('rejects retention max_pattern_age_days = 0', () => {
        expectFail(LearningConfigSchema, {
            ...validLearningConfig,
            retention: {
                max_pattern_age_days: 0,
                min_occurrences_to_keep: 3,
            },
        });
    });

    it('accepts empty patterns record', () => {
        expectPass(LearningConfigSchema, {
            ...validLearningConfig,
            patterns: {},
        });
    });
});

// ─── Preset Validation Tests ──────────────────────────────────────────────

describe('Preset Validation', () => {
    const { PRESETS } = require('../../presets');

    it('conservative preset validates all schemas', () => {
        const preset = PRESETS.conservative;
        expectPass(MFRConfigSchema, preset.mfr);
        expectPass(DirectionConfigSchema, preset.direction);
        expectPass(SignalConfigSchema, preset.signal);
        expectPass(DecisionConfigSchema, preset.decision);
        expectPass(EntryConfigSchema, preset.entry);
        expectPass(PositionConfigSchema, preset.position);
        expectPass(LearningConfigSchema, preset.learning);
    });

    it('balanced preset validates all schemas', () => {
        const preset = PRESETS.balanced;
        expectPass(MFRConfigSchema, preset.mfr);
        expectPass(DirectionConfigSchema, preset.direction);
        expectPass(SignalConfigSchema, preset.signal);
        expectPass(DecisionConfigSchema, preset.decision);
        expectPass(EntryConfigSchema, preset.entry);
        expectPass(PositionConfigSchema, preset.position);
        expectPass(LearningConfigSchema, preset.learning);
    });

    it('aggressive preset validates all schemas', () => {
        const preset = PRESETS.aggressive;
        expectPass(MFRConfigSchema, preset.mfr);
        expectPass(DirectionConfigSchema, preset.direction);
        expectPass(SignalConfigSchema, preset.signal);
        expectPass(DecisionConfigSchema, preset.decision);
        expectPass(EntryConfigSchema, preset.entry);
        expectPass(PositionConfigSchema, preset.position);
        expectPass(LearningConfigSchema, preset.learning);
    });

    it('conservative has lower leverage than aggressive', () => {
        const cons = PRESETS.conservative;
        const aggr = PRESETS.aggressive;
        expect(cons.entry.risk.max_leverage).toBeLessThan(aggr.entry.risk.max_leverage);
    });

    it('conservative has stricter confirmation than aggressive', () => {
        const cons = PRESETS.conservative;
        const aggr = PRESETS.aggressive;
        expect(cons.decision.confirmation.strong_min_confirms).toBeGreaterThan(
            aggr.decision.confirmation.strong_min_confirms
        );
    });
});
