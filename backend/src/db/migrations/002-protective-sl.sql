-- =============================================
-- Protective SL Migration — Breakeven Tracking
-- Date: 2026-04-07
-- Purpose: Add breakeven_set flag to track when SL has been moved to breakeven
-- =============================================

-- Add breakeven_set column to trades table
-- This flag prevents multiple breakeven moves (only move once per position)
ALTER TABLE trades ADD COLUMN breakeven_set BOOLEAN DEFAULT FALSE;

-- Add breakeven_set column to open_positions table
ALTER TABLE open_positions ADD COLUMN breakeven_set BOOLEAN DEFAULT FALSE;

-- Add trailing_stop_last_updated to track when trailing stop was last moved
-- Used for minMoveIntervalMs check (5 phút interval)
ALTER TABLE trades ADD COLUMN trailing_stop_last_updated TEXT;

ALTER TABLE open_positions ADD COLUMN trailing_stop_last_updated TEXT;

-- Add peak_price for trailing stop calculation
-- Track the highest price (for LONG) or lowest price (for SHORT) since position opened
ALTER TABLE trades ADD COLUMN peak_price REAL;

ALTER TABLE open_positions ADD COLUMN peak_price REAL;

-- Create index for fast lookup of positions needing breakeven
-- Note: trades table uses 'status' column, open_positions uses 'unrealized_pnl_pct'
CREATE INDEX IF NOT EXISTS idx_trades_breakeven_pending
ON trades(breakeven_set, status);

CREATE INDEX IF NOT EXISTS idx_open_positions_breakeven_pending
ON open_positions(breakeven_set, unrealized_pnl_pct);

-- Migration note:
-- Existing positions will have breakeven_set = FALSE (NULL defaults to FALSE)
-- This is safe — they will be evaluated for breakeven on next monitor cycle
