-- =============================================
-- Migration 003: Enhanced Exit System
-- Date: 2026-04-09
-- Purpose: Add thesis tracking and PnL drawdown columns for Enhanced Exit System
-- =============================================

-- Add thesis_json column to open_positions
-- Stores PositionThesis JSON with entry signals and invalidation levels
ALTER TABLE open_positions ADD COLUMN thesis_json TEXT DEFAULT NULL;

-- Add peak_pnl column to open_positions
-- Tracks the maximum PnL % reached during position lifetime
ALTER TABLE open_positions ADD COLUMN peak_pnl REAL DEFAULT 0;

-- Add pnl_drawdown_from_peak column to open_positions
-- Tracks drawdown from peak PnL (used for scale-out triggers)
ALTER TABLE open_positions ADD COLUMN pnl_drawdown_from_peak REAL DEFAULT 0;

-- Add exit_actions table for audit trail
-- Records all exit actions (scale-out, early exit, drawdown exit)
CREATE TABLE IF NOT EXISTS exit_actions (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    position_id         TEXT NOT NULL,
    action_type         TEXT NOT NULL CHECK(action_type IN ('SCALE_OUT', 'EARLY_EXIT', 'DRAWDOWN_EXIT')),
    symbol              TEXT NOT NULL,
    close_percentage    REAL NOT NULL,
    reason              TEXT NOT NULL,
    triggered_at        TEXT NOT NULL,
    executed_price      REAL,
    executed_at         TEXT DEFAULT (datetime('now')),
    created_at          TEXT DEFAULT (datetime('now'))
);

-- Create index for fast lookup of exit actions
CREATE INDEX IF NOT EXISTS idx_exit_actions_position_id ON exit_actions(position_id);
CREATE INDEX IF NOT EXISTS idx_exit_actions_action_type ON exit_actions(action_type);

-- Migration note:
-- - thesis_json: Stores the "why" behind each entry (entry signals + invalidation levels)
-- - peak_pnl: Used to calculate drawdown from peak
-- - pnl_drawdown_from_peak: Triggers scale-out when >= 0.3%
-- - exit_actions: Audit trail for all exit decisions
