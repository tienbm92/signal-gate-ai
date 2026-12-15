/**
 * Entry domain config interfaces.
 * Source: docs/architecture/domains/entry.md
 */

// ─── Tier 0: Market Trend Filter ──────────────────────────────────────────

export interface Tier0Config {
    fear_greed_min: number;
    btc_4h_change_min: number;
    mfr_max_label: 'LOW' | 'MODERATE' | 'ELEVATED';
}

// ─── Tier 1: Technical Entry ──────────────────────────────────────────────

export interface Tier1Config {
    min_score: number;
    /** Score ban zone — scores in this range are rejected regardless of min_score.
     *  Data analysis (2026-05-18): 50-59 bucket = 26.7% WR, -$5.92 net PnL
     *  while <50 bucket = 56.3% WR, +$3.17. Set to [50, 60) to block death zone.
     *  Set ban_score_low = ban_score_high to disable.
     */
    ban_score_low: number;
    ban_score_high: number;
    sr_max_distance_pct: number;
    rsi_long_min: number;
    rsi_short_max: number;
    volume_min_ratio: number;
}

// ─── Tier 2: Risk Filter ──────────────────────────────────────────────────

export interface Tier2Config {
    min_volume_24h: number;
    min_atr_pct: number;
    max_concurrent_positions: number;
}

// ─── Tier 3: Thesis Validation ────────────────────────────────────────────

export interface Tier3Config {
    ttl_grace_period_min: number;
    entry_zone_tolerance_pct: number;
}

// ─── Risk Limits ──────────────────────────────────────────────────────────

export interface RiskConfig {
    max_leverage: number;
    max_position_size_usd: number;
    max_total_exposure_usd: number;
}

// ─── Entry Config ─────────────────────────────────────────────────────────

export interface EntryConfig {
    tier0: Tier0Config;
    tier1: Tier1Config;
    tier2: Tier2Config;
    tier3: Tier3Config;
    risk: RiskConfig;
}

// ─── Default Config Values ────────────────────────────────────────────────

export const defaultEntryConfig: EntryConfig = {
    tier0: {
        fear_greed_min: 15,
        btc_4h_change_min: -5.0,
        mfr_max_label: 'ELEVATED',
    },
    tier1: {
        min_score: 50,
        ban_score_low: 50,
        ban_score_high: 60,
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
