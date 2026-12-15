-- =============================================
-- V2 Migration: Entry Logic + Optimistic Locking
-- =============================================
-- Migration Date: 2026-03-24
-- Status: Development only (DO NOT run on production with open positions)
-- =============================================

-- =============================================
-- 1. PENDING PREDICTIONS TABLE (NEW)
-- =============================================
-- Stores AI predictions for V2 architecture
CREATE TABLE IF NOT EXISTS pending_predictions (
    id                  TEXT PRIMARY KEY,             -- Format: pred-{symbol}-{timestamp}
    symbol              TEXT NOT NULL,
    status              TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'filled', 'cancelled', 'expired')),
    direction           TEXT NOT NULL CHECK(direction IN ('LONG', 'SHORT')),
    target_price        REAL,
    invalidation_level  REAL,
    confidence          TEXT CHECK(confidence IN ('HIGH', 'MEDIUM', 'LOW')),
    timeframe           TEXT,
    timeframe_candles   INTEGER,
    created_at          TEXT DEFAULT (datetime('now')),
    expires_at          TEXT,                         -- V2: Prediction expiry (createdAt + timeframe + 50% buffer)
    version             INTEGER DEFAULT 1,            -- V2: Optimistic locking
    ai_agent_id         TEXT,                         -- Agent tạo prediction
    reasoning           TEXT                          -- AI reasoning
);

-- Indexes for pending_predictions
CREATE INDEX IF NOT EXISTS idx_pending_predictions_symbol ON pending_predictions(symbol, status);
CREATE INDEX IF NOT EXISTS idx_pending_predictions_status ON pending_predictions(status, created_at);
CREATE INDEX IF NOT EXISTS idx_pending_predictions_expiry ON pending_predictions(expires_at);

-- =============================================
-- 2. OPEN POSITIONS TABLE (V2 COLUMNS)
-- =============================================
-- Add V2 columns to existing open_positions (if using separate table)
-- Note: If using trade_records for open positions, add columns there

-- V2: Optimistic locking version
ALTER TABLE trade_records ADD COLUMN version INTEGER DEFAULT 1;

-- V2: Contra position tracking
ALTER TABLE trade_records ADD COLUMN is_contra BOOLEAN DEFAULT FALSE;
ALTER TABLE trade_records ADD COLUMN contra_reason TEXT;

-- V2: Trailing stop tracking
ALTER TABLE trade_records ADD COLUMN trailing_stop_active BOOLEAN DEFAULT FALSE;
ALTER TABLE trade_records ADD COLUMN trailing_stop_distance REAL DEFAULT 0.01;

-- V2: Prediction reference (which prediction led to this position)
ALTER TABLE trade_records ADD COLUMN prediction_id TEXT REFERENCES pending_predictions(id);

-- Indexes for V2 queries
CREATE INDEX IF NOT EXISTS idx_trade_records_prediction ON trade_records(prediction_id);
CREATE INDEX IF NOT EXISTS idx_trade_records_contra ON trade_records(is_contra, status);

-- =============================================
-- 3. ENTRY SCORE LOG (NEW)
-- =============================================
-- Log entry scoring decisions for debugging/analysis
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
-- 4. CONTRA POSITION LOG (NEW)
-- =============================================
-- Log contra position decisions for analysis
CREATE TABLE IF NOT EXISTS contra_position_logs (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    position_id         TEXT REFERENCES trade_records(id),
    prediction_id       TEXT REFERENCES pending_predictions(id),
    pnl_percent         REAL NOT NULL,
    prediction_valid    BOOLEAN NOT NULL,
    action_taken        TEXT NOT NULL CHECK(action_taken IN ('hold', 'cut_loss', 'take_profit', 'move_sl_to_be', 'trail_stop')),
    reasoning           TEXT,
    created_at          TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_contra_logs_position ON contra_position_logs(position_id);

-- =============================================
-- 5. SUPPORT/RESISTANCE LEVELS (NEW)
-- =============================================
-- Cache S/R levels for quick access
CREATE TABLE IF NOT EXISTS sr_levels (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    symbol              TEXT NOT NULL,
    type                TEXT NOT NULL CHECK(type IN ('support', 'resistance')),
    price               REAL NOT NULL,
    strength            INTEGER DEFAULT 1,            -- Number of times tested
    timeframe           TEXT DEFAULT '1h',
    last_tested_at      TEXT,
    created_at          TEXT DEFAULT (datetime('now')),
    updated_at          TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_sr_levels_symbol ON sr_levels(symbol, type);
CREATE INDEX IF NOT EXISTS idx_sr_levels_price ON sr_levels(symbol, price);

-- =============================================
-- MIGRATION NOTES
-- =============================================
-- 1. Run this migration in development mode only
-- 2. Backup database before running on any environment with data
-- 3. Test with: sqlite3 backend/data/signal-gate.db < v2-entry.sql
--
-- ROLLBACK SCRIPT (if needed):
-- DROP TABLE IF EXISTS entry_score_logs;
-- DROP TABLE IF EXISTS contra_position_logs;
-- DROP TABLE IF EXISTS sr_levels;
-- DROP TABLE IF EXISTS pending_predictions;
-- ALTER TABLE trade_records DROP COLUMN version;
-- ALTER TABLE trade_records DROP COLUMN is_contra;
-- ALTER TABLE trade_records DROP COLUMN contra_reason;
-- =============================================
