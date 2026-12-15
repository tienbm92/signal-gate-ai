-- =============================================
-- V2 Migration: Core Tables
-- =============================================
-- Creates V2 architecture tables
-- =============================================

-- =============================================
-- 1. PENDING PREDICTIONS TABLE
-- =============================================
CREATE TABLE IF NOT EXISTS pending_predictions (
    id                  TEXT PRIMARY KEY,
    symbol              TEXT NOT NULL,
    status              TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'filled', 'cancelled', 'expired')),
    direction           TEXT NOT NULL CHECK(direction IN ('LONG', 'SHORT')),
    target_price        REAL,
    invalidation_level  REAL,
    confidence          TEXT CHECK(confidence IN ('HIGH', 'MEDIUM', 'LOW')),
    timeframe           TEXT,
    timeframe_candles   INTEGER,
    created_at          TEXT DEFAULT (datetime('now')),
    expires_at          TEXT,
    version             INTEGER DEFAULT 1,
    ai_agent_id         TEXT,
    reasoning           TEXT
);

CREATE INDEX IF NOT EXISTS idx_pending_predictions_symbol ON pending_predictions(symbol, status);
CREATE INDEX IF NOT EXISTS idx_pending_predictions_status ON pending_predictions(status, created_at);
CREATE INDEX IF NOT EXISTS idx_pending_predictions_expiry ON pending_predictions(expires_at);

-- =============================================
-- 2. ENTRY SCORE LOG
-- =============================================
CREATE TABLE IF NOT EXISTS entry_score_logs (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    prediction_id       TEXT REFERENCES pending_predictions(id),
    symbol              TEXT NOT NULL,
    total_score         INTEGER NOT NULL,
    has_sr              BOOLEAN DEFAULT FALSE,
    sr_score            INTEGER DEFAULT 0,
    rsi_score           INTEGER DEFAULT 0,
    pattern_score       INTEGER DEFAULT 0,
    volume_score        INTEGER DEFAULT 0,
    entry_triggered     BOOLEAN DEFAULT FALSE,
    entry_price         REAL,
    created_at          TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_entry_score_logs_prediction ON entry_score_logs(prediction_id);

-- =============================================
-- 3. CONTRA POSITION LOG
-- =============================================
CREATE TABLE IF NOT EXISTS contra_position_logs (
    id                  TEXT PRIMARY KEY,
    prediction_id       TEXT REFERENCES pending_predictions(id),
    position_id         TEXT REFERENCES trade_records(id),
    pnl_percent         REAL,
    was_valid           BOOLEAN,
    action_taken        TEXT,
    reasoning           TEXT,
    created_at          TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_contra_position_logs_prediction ON contra_position_logs(prediction_id);

-- =============================================
-- 4. SUPPORT/RESISTANCE LEVELS
-- =============================================
CREATE TABLE IF NOT EXISTS sr_levels (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    symbol          TEXT NOT NULL,
    type            TEXT CHECK(type IN ('support', 'resistance')),
    price           REAL NOT NULL,
    strength        INTEGER DEFAULT 1,
    timeframe       TEXT DEFAULT '1h',
    last_tested_at  TEXT,
    created_at      TEXT DEFAULT (datetime('now')),
    updated_at      TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_sr_levels_symbol ON sr_levels(symbol, type);
CREATE INDEX IF NOT EXISTS idx_sr_levels_price ON sr_levels(symbol, price);
