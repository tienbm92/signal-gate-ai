/**
 * Position domain config interfaces.
 * Source: docs/architecture/domains/position.md
 */

// ─── State Thresholds ─────────────────────────────────────────────────────

export interface StateThresholdsConfig {
    emergency_close_pnl_pct: number;
    profit_zone_min_pct: number;
    lock_breakeven_min_pct: number;
    lock_breakeven_min_time_min: number;
    scale_out_min_pct: number;
    scale_out_max_drawdown_pct: number;
    scale_out_min_time_min: number;
    scale_out_close_pct: number;
    stale_max_time_min: number;
    tighten_sl_stale_time_min: number;
    scale_out_tiers?: Array<{
        min_pnl_pct: number;
        close_pct: number;
    }>;
}

// ─── Trailing Config ──────────────────────────────────────────────────────

export interface TrailingConfig {
    chandelier_atr_multiplier: number;
    mtf_timeframes: string[];
    breakeven_add_fee_pct: number;
    trail_min_move_pct: number;
}

// ─── Drawdown Config ──────────────────────────────────────────────────────

export interface DrawdownConfig {
    high_urgency_pct: number;
    medium_urgency_pct: number;
    low_urgency_pct: number;
}

// ─── Position Config ──────────────────────────────────────────────────────

export interface PositionConfig {
    states: StateThresholdsConfig;
    trailing: TrailingConfig;
    drawdown: DrawdownConfig;
}

// ─── Default Config Values ────────────────────────────────────────────────

export const defaultPositionConfig: PositionConfig = {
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
        trail_min_move_pct: 0.005,
    },
    drawdown: {
        high_urgency_pct: 50,
        medium_urgency_pct: 30,
        low_urgency_pct: 10,
    },
};
