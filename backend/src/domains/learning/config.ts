/**
 * Learning domain config interfaces.
 * Source: docs/architecture/domains/learning.md
 */

// ─── Pattern Definition ───────────────────────────────────────────────────

export interface PatternDefinition {
    enabled: boolean;
    max_hold_time_min?: number;
    min_pnl_pct?: number;
    max_time_min?: number;
    max_sl_distance_pct?: number;
    min_volume_ratio?: number;
}

// ─── Distillation Thresholds ──────────────────────────────────────────────

export interface DistillationThresholds {
    avoid: { min_occurrences: number; max_win_rate: number };
    prioritize: { min_occurrences: number; min_win_rate: number };
    early_exit: { min_occurrences: number; max_avg_pnl: number };
}

// ─── Retention Config ─────────────────────────────────────────────────────

export interface RetentionConfig {
    max_pattern_age_days: number;
    min_occurrences_to_keep: number;
}

// ─── Learning Config ──────────────────────────────────────────────────────

export interface LearningConfig {
    patterns: Record<string, PatternDefinition>;
    distillation: DistillationThresholds;
    retention: RetentionConfig;
}

// ─── Default Config Values ────────────────────────────────────────────────

export const defaultLearningConfig: LearningConfig = {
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
