-- =============================================
-- Migration: Optimistic Locking for V2 Workers
-- Date: 2026-03-26
-- Purpose: Add version field to prevent race conditions between Worker 2 & 3
-- Related: docs/architecture/v2/v2-worker-concurrency.md
-- =============================================

-- =============================================
-- PENDING PREDICTIONS TABLE
-- =============================================
-- Stores AI predictions before entry
CREATE TABLE IF NOT EXISTS pending_predictions (
    id                  TEXT PRIMARY KEY,
    session_id          TEXT NOT NULL,
    symbol              TEXT NOT NULL,
    status              TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'FILLED', 'CANCELLED', 'EXPIRED')),
    direction           TEXT NOT NULL CHECK(direction IN ('LONG', 'SHORT')),
    target_price        REAL,
    invalidation_level  REAL,
    confidence          TEXT CHECK(confidence IN ('HIGH', 'MEDIUM', 'LOW')),
    timeframe           TEXT DEFAULT '1h',
    timeframe_candles   INTEGER,
    created_at          TEXT DEFAULT (datetime('now')),
    expires_at          TEXT,
    version             INTEGER DEFAULT 1 NOT NULL,     -- Optimistic Locking
    ai_agent_id         TEXT,
    reasoning           TEXT
);

-- Index for fast lookup by status
CREATE INDEX IF NOT EXISTS idx_pending_predictions_status ON pending_predictions(status, created_at);
CREATE INDEX IF NOT EXISTS idx_pending_predictions_symbol ON pending_predictions(symbol, status);

-- =============================================
-- OPEN POSITIONS TABLE
-- =============================================
-- Stores active trading positions
CREATE TABLE IF NOT EXISTS open_positions (
    id                      TEXT PRIMARY KEY,
    prediction_id           TEXT REFERENCES pending_predictions(id),
    symbol                  TEXT NOT NULL,
    side                    TEXT NOT NULL CHECK(side IN ('LONG', 'SHORT')),
    size                    REAL NOT NULL,
    entry_price             REAL NOT NULL,
    leverage                REAL DEFAULT 1.0,
    stop_loss               REAL,
    take_profit             REAL,
    unrealized_pnl_pct      REAL,
    opened_at               TEXT DEFAULT (datetime('now')),
    exchange                TEXT DEFAULT 'binance',
    -- V2 Contra Position fields
    is_contra               INTEGER DEFAULT 0,
    contra_reason           TEXT,
    trailing_stop_active    INTEGER DEFAULT 0,
    trailing_stop_distance  REAL DEFAULT 0.01,
    version                 INTEGER DEFAULT 1 NOT NULL,     -- Optimistic Locking
    updated_at              TEXT DEFAULT (datetime('now'))
);

-- Index for fast lookup
CREATE INDEX IF NOT EXISTS idx_open_positions_symbol ON open_positions(symbol);
CREATE INDEX IF NOT EXISTS idx_open_positions_prediction ON open_positions(prediction_id);

-- =============================================
-- VERSION UPDATE HELPER TRIGGER
-- =============================================
-- Auto-increment version on update (optional, for extra safety)
CREATE TRIGGER IF NOT EXISTS trg_pending_predictions_version
    AFTER UPDATE ON pending_predictions
    BEGIN
        UPDATE pending_predictions SET version = version + 1 WHERE id = NEW.id;
    END;

CREATE TRIGGER IF NOT EXISTS trg_open_positions_version
    AFTER UPDATE ON open_positions
    BEGIN
        UPDATE open_positions SET version = version + 1 WHERE id = NEW.id;
    END;

-- =============================================
-- MIGRATION NOTES
-- =============================================
-- 1. Workers MUST use version check in UPDATE queries:
--    UPDATE pending_predictions SET status = 'filled', version = version + 1
--    WHERE id = ? AND version = ?
--
-- 2. If affected rows = 0, retry with exponential backoff (max 3 retries)
--
-- 3. Schema migration is backward compatible — existing records get version = 1
