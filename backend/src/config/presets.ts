/**
 * Strategy presets: conservative, balanced, aggressive.
 * Each preset is a full config object for all 6 domains.
 */

// ─── Conservative Preset ─────────────────────────────────────────────────
// Lower leverage, stricter thresholds, safer entries
export const conservativePreset = {
    mfr: {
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
    },
    direction: {
        evidence: {
            btc_ema:             { weight: 0.25 },
            btc_4h_change:       { weight: 0.20 },
            rsi_momentum:        { weight: 0.20 },
            orderbook_imbalance: { weight: 0.15 },
            funding_rate:        { weight: 0.10 },
        },
        thresholds: { conflict_min: 0.50, neutral_max: 0.15, signal_min: 0.35 },
    },
    signal: {
        minScore: 6,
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
            oversold:     { rsi_max: 35, sr_distance_pct: 5 },
            overbought:   { rsi_min: 70, sr_distance_pct: 5 },
            volume_spike: { volume_min_ratio: 3.0 },
            breakout:     { level_break_pct: 1.0, volume_min_ratio: 2.0 },
        },
        mfrAdjustment: { low: 0, moderate: -0.5, elevated: -1.0, high: -2.5 },
    },
    decision: {
        method: 'decision_tree',
        alignment: {
            oversold:     { bullish_threshold: 0.10, conflict_threshold: -0.30 },
            overbought:   { bearish_threshold: -0.10, conflict_threshold: 0.30 },
            volume_spike: { bullish_threshold: 0.15, bearish_threshold: -0.15 },
            breakout:     { bullish_threshold: 0.10, bearish_threshold: -0.10 },
        },
        confirmation: {
            volume_min_ratio: 1.5,
            mtf_min_adx: 25,
            sr_max_distance_pct: 1.0,
            strong_min_confirms: 3,
            weak_min_confirms: 2,
        },
        confidence: {
            strong_base: 0.65,
            strong_per_confirm: 0.10,
            weak: 0.50,
            min_gate_score_for_weak: 6,
        },
        zones: {
            entry_atr_multiplier: 1.5,
            invalidation_atr_multiplier: 2.0,
            target_atr_multiplier: 3.5,
        },
        ttl: { '15m': 60, '1h': 120, '4h': 240 },
    },
    entry: {
        tier0: {
            fear_greed_min: 20,
            btc_4h_change_min: -3.0,
            mfr_max_label: 'MODERATE',
        },
        tier1: {
            min_score: 60,
            sr_max_distance_pct: 10,
            rsi_long_min: 50,
            rsi_short_max: 50,
            volume_min_ratio: 1.2,
        },
        tier2: {
            min_volume_24h: 2_000_000,
            min_atr_pct: 1.5,
            max_concurrent_positions: 2,
        },
        tier3: {
            ttl_grace_period_min: 5,
            entry_zone_tolerance_pct: 0.3,
        },
        risk: {
            max_leverage: 3,
            max_position_size_usd: 500,
            max_total_exposure_usd: 3000,
        },
    },
    position: {
        states: {
            emergency_close_pnl_pct: -3.0,
            profit_zone_min_pct: 2.0,
            lock_breakeven_min_pct: 5.0,
            lock_breakeven_min_time_min: 30,
            scale_out_min_pct: 10.0,
            scale_out_max_drawdown_pct: 20.0,
            scale_out_min_time_min: 60,
            scale_out_close_pct: 50,
            stale_max_time_min: 90,
            tighten_sl_stale_time_min: 90,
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
    },
    learning: {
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
    },
};

// ─── Balanced Preset ─────────────────────────────────────────────────────
// Moderate leverage and thresholds (default production values)
export const balancedPreset = {
    mfr: {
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
    },
    direction: {
        evidence: {
            btc_ema:             { weight: 0.25 },
            btc_4h_change:       { weight: 0.20 },
            rsi_momentum:        { weight: 0.20 },
            orderbook_imbalance: { weight: 0.15 },
            funding_rate:        { weight: 0.10 },
        },
        thresholds: { conflict_min: 0.45, neutral_max: 0.15, signal_min: 0.35 },
    },
    signal: {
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
            oversold:     { rsi_max: 40, sr_distance_pct: 5 },
            overbought:   { rsi_min: 65, sr_distance_pct: 5 },
            volume_spike: { volume_min_ratio: 3.0 },
            breakout:     { level_break_pct: 1.0, volume_min_ratio: 1.5 },
        },
        mfrAdjustment: { low: 0, moderate: -0.5, elevated: -1.0, high: -2.0 },
    },
    decision: {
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
    },
    entry: {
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
    },
    position: {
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
    },
    learning: {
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
    },
};

// ─── Aggressive Preset ───────────────────────────────────────────────────
// Higher leverage, looser thresholds, more opportunities
export const aggressivePreset = {
    mfr: {
        evidence: {
            regime_type:    { weight: 0.20, enabled: true },
            atr_spike:      { weight: 0.15, enabled: true },
            adx_extreme:    { weight: 0.10, enabled: true },
            volume_anomaly: { weight: 0.15, enabled: true },
            funding_rate:   { weight: 0.15, enabled: true },
            oi_change:      { weight: 0.10, enabled: true },
            correlation_break: { weight: 0.15, enabled: true },
        },
        thresholds: { low: 0.20, moderate: 0.40, elevated: 0.40, high: 0.60 },
    },
    direction: {
        evidence: {
            btc_ema:             { weight: 0.25 },
            btc_4h_change:       { weight: 0.20 },
            rsi_momentum:        { weight: 0.20 },
            orderbook_imbalance: { weight: 0.15 },
            funding_rate:        { weight: 0.10 },
        },
        thresholds: { conflict_min: 0.40, neutral_max: 0.15, signal_min: 0.30 },
    },
    signal: {
        minScore: 4,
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
            oversold:     { rsi_max: 45, sr_distance_pct: 5 },
            overbought:   { rsi_min: 60, sr_distance_pct: 5 },
            volume_spike: { volume_min_ratio: 2.5 },
            breakout:     { level_break_pct: 0.5, volume_min_ratio: 1.5 },
        },
        mfrAdjustment: { low: 0, moderate: -0.5, elevated: -0.5, high: -1.5 },
    },
    decision: {
        method: 'decision_tree',
        alignment: {
            oversold:     { bullish_threshold: 0.10, conflict_threshold: -0.30 },
            overbought:   { bearish_threshold: -0.10, conflict_threshold: 0.30 },
            volume_spike: { bullish_threshold: 0.15, bearish_threshold: -0.15 },
            breakout:     { bullish_threshold: 0.10, bearish_threshold: -0.10 },
        },
        confirmation: {
            volume_min_ratio: 1.0,
            mtf_min_adx: 15,
            sr_max_distance_pct: 2.0,
            strong_min_confirms: 1,
            weak_min_confirms: 1,
        },
        confidence: {
            strong_base: 0.55,
            strong_per_confirm: 0.1,
            weak: 0.40,
            min_gate_score_for_weak: 4,
        },
        zones: {
            entry_atr_multiplier: 1.2,
            invalidation_atr_multiplier: 2.0,
            target_atr_multiplier: 2.5,
        },
        ttl: { '15m': 45, '1h': 90, '4h': 180 },
    },
    entry: {
        tier0: {
            fear_greed_min: 10,
            btc_4h_change_min: -8.0,
            mfr_max_label: 'ELEVATED',
        },
        tier1: {
            min_score: 40,
            sr_max_distance_pct: 20,
            rsi_long_min: 45,
            rsi_short_max: 55,
            volume_min_ratio: 0.8,
        },
        tier2: {
            min_volume_24h: 500_000,
            min_atr_pct: 0.5,
            max_concurrent_positions: 5,
        },
        tier3: {
            ttl_grace_period_min: 3,
            entry_zone_tolerance_pct: 1.0,
        },
        risk: {
            max_leverage: 10,
            max_position_size_usd: 2000,
            max_total_exposure_usd: 10000,
        },
    },
    position: {
        states: {
            emergency_close_pnl_pct: -5.0,
            profit_zone_min_pct: 1.5,
            lock_breakeven_min_pct: 3.0,
            lock_breakeven_min_time_min: 15,
            scale_out_min_pct: 5.0,
            scale_out_max_drawdown_pct: 30.0,
            scale_out_min_time_min: 30,
            scale_out_close_pct: 25,
            stale_max_time_min: 180,
            tighten_sl_stale_time_min: 150,
        },
        trailing: {
            chandelier_atr_multiplier: 3.0,
            mtf_timeframes: ['15m', '1h', '4h'],
            breakeven_add_fee_pct: 0.1,
            trail_min_move_pct: 0.3,
        },
        drawdown: {
            high_urgency_pct: 60,
            medium_urgency_pct: 40,
            low_urgency_pct: 20,
        },
    },
    learning: {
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
            avoid:      { min_occurrences: 3, max_win_rate: 0.3 },
            prioritize: { min_occurrences: 3, min_win_rate: 0.65 },
            early_exit: { min_occurrences: 2, max_avg_pnl: -1.5 },
        },
        retention: {
            max_pattern_age_days: 14,
            min_occurrences_to_keep: 2,
        },
    },
};

// ─── Preset Registry ─────────────────────────────────────────────────────

export const PRESETS = {
    conservative: conservativePreset,
    balanced: balancedPreset,
    aggressive: aggressivePreset,
} as const;

export type PresetName = keyof typeof PRESETS;
