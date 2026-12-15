-- =============================================
-- Signal Gate AI — V2 Migration Schema
-- Migration Date: 2026-03-24
-- Related docs: docs/architecture/v2/v2-config.md
-- =============================================

-- 1. Add V2 columns to pending_predictions (if table exists)
-- Note: pending_predictions may be created dynamically, so we use ALTER TABLE

-- Add version column for optimistic locking
ALTER TABLE pending_predictions ADD COLUMN version INTEGER DEFAULT 1;

-- Add expires_at column for prediction expiry
ALTER TABLE pending_predictions ADD COLUMN expires_at DATETIME;

-- 2. Add V2 columns to open_positions / trade_records
-- Add is_contra column for contra tracking
ALTER TABLE trade_records ADD COLUMN is_contra BOOLEAN DEFAULT FALSE;

-- Add contra_reason column for audit trail
ALTER TABLE trade_records ADD COLUMN contra_reason TEXT;

-- Add trailing stop fields
ALTER TABLE trade_records ADD COLUMN trailing_stop_active BOOLEAN DEFAULT FALSE;
ALTER TABLE trade_records ADD COLUMN trailing_stop_distance REAL;

-- 3. Create V2-specific tables if not exist

-- Entry Score Logs — log entry scoring decisions
CREATE TABLE IF NOT EXISTS entry_score_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    prediction_id TEXT NOT NULL,
    total_score INTEGER NOT NULL,
    has_sr BOOLEAN NOT NULL,
    sr_score INTEGER NOT NULL,
    rsi_score INTEGER NOT NULL,
    pattern_score INTEGER NOT NULL,
    volume_score INTEGER NOT NULL,
    entry_triggered BOOLEAN NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
);

-- Contra Position Logs — log contra handling decisions
CREATE TABLE IF NOT EXISTS contra_position_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    position_id TEXT NOT NULL,
    prediction_id TEXT NOT NULL,
    pnl_percent REAL NOT NULL,
    prediction_valid BOOLEAN NOT NULL,
    action_taken TEXT NOT NULL,
    reasoning TEXT,
    created_at TEXT DEFAULT (datetime('now'))
);

-- S/R Levels Cache — cache support/resistance levels per symbol
CREATE TABLE IF NOT EXISTS sr_levels_cache (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    symbol TEXT NOT NULL,
    type TEXT NOT NULL CHECK(type IN ('support', 'resistance')),
    price REAL NOT NULL,
    strength INTEGER NOT NULL,
    last_tested_at TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);

-- 4. Create indexes for V2 queries
CREATE INDEX IF NOT EXISTS idx_entry_score_prediction ON entry_score_logs(prediction_id);
CREATE INDEX IF NOT EXISTS idx_contra_position_position ON contra_position_logs(position_id);
CREATE INDEX IF NOT EXISTS idx_sr_levels_symbol ON sr_levels_cache(symbol, type);
CREATE INDEX IF NOT EXISTS idx_trade_contra ON trade_records(is_contra, status);
