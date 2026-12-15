-- Migration 014: Market Data Cache
-- Cache-Aside Pattern: L1 (lru-cache) + L2 (PostgreSQL source of truth)
-- Stores cached market data from exchanges to avoid duplicate API calls

CREATE TABLE IF NOT EXISTS market_data_cache (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    symbol TEXT NOT NULL,
    data_type TEXT NOT NULL,       -- 'ohlcv_1m', 'ohlcv_1h', 'open_interest', 'funding'
    candle_time TIMESTAMPTZ,       -- NULL cho non-time-series data
    data JSONB NOT NULL,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(symbol, data_type, candle_time)
);

CREATE INDEX IF NOT EXISTS idx_market_data_lookup
    ON market_data_cache (symbol, data_type, candle_time DESC)
    WHERE candle_time IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_market_data_expiry
    ON market_data_cache (expires_at);
