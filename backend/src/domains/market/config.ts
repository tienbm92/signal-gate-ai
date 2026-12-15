/**
 * Market domain config interfaces.
 * Source: docs/architecture/domains/market.md
 */

// ─── MFR Config ────────────────────────────────────────────────────────────

export interface EvidenceWeight {
    weight: number;
    enabled: boolean;
}

export interface MFRConfig {
    evidence: {
        regime_type: EvidenceWeight;
        atr_spike: EvidenceWeight;
        adx_extreme: EvidenceWeight;
        volume_anomaly: EvidenceWeight;
        funding_rate: EvidenceWeight;
        oi_change: EvidenceWeight;
        correlation_break: EvidenceWeight;
    };
    thresholds: {
        low: number;
        moderate: number;
        elevated: number;
        high: number;
    };
}

// ─── Direction Config ──────────────────────────────────────────────────────

export interface DirectionEvidenceWeight {
    weight: number;
}

export interface DirectionConfig {
    evidence: {
        btc_ema: DirectionEvidenceWeight;
        btc_4h_change: DirectionEvidenceWeight;
        rsi_momentum: DirectionEvidenceWeight;
        orderbook_imbalance: DirectionEvidenceWeight;
        funding_rate: DirectionEvidenceWeight;
    };
    thresholds: {
        conflict_min: number;
        neutral_max: number;
        signal_min: number;
    };
}

// ─── Market Data Cache Config ──────────────────────────────────────────────

export interface MarketDataCacheConfig {
    ttlMs: number;            // Cache TTL in milliseconds
    symbols: string[];         // Symbols to cache (e.g., ['BTC', 'ETH', 'SOL'])
    timeframes: string[];      // Timeframes to cache (e.g., ['15m', '1h', '4h'])
}

// ─── Default Config Values ─────────────────────────────────────────────────

export const defaultMFRConfig: MFRConfig = {
    evidence: {
        regime_type:    { weight: 0.20, enabled: true },
        atr_spike:      { weight: 0.15, enabled: true },
        adx_extreme:    { weight: 0.10, enabled: true },
        volume_anomaly: { weight: 0.15, enabled: true },
        funding_rate:   { weight: 0.15, enabled: true },
        oi_change:      { weight: 0.10, enabled: true },
        correlation_break: { weight: 0.15, enabled: true },
    },
    thresholds: {
        low: 0.25,
        moderate: 0.45,
        elevated: 0.45,
        high: 0.65,
    },
};

export const defaultDirectionConfig: DirectionConfig = {
    evidence: {
        btc_ema:             { weight: 0.25 },
        btc_4h_change:       { weight: 0.20 },
        rsi_momentum:        { weight: 0.20 },
        orderbook_imbalance: { weight: 0.15 },
        funding_rate:        { weight: 0.10 },
    },
    thresholds: {
        conflict_min: 0.45,
        neutral_max: 0.15,
        signal_min: 0.35,
    },
};

export const defaultMarketDataCacheConfig: MarketDataCacheConfig = {
    ttlMs: 300_000,          // 5 minutes
    symbols: ['BTC', 'ETH', 'SOL'],
    timeframes: ['15m', '1h', '4h'],
};
