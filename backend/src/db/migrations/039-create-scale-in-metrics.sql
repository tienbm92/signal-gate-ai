-- Migration: Create scale_in_metrics table for Scale-In Engine monitoring
-- Run: psql -h localhost signal_gate -f backend/src/db/migrations/039-create-scale-in-metrics.sql

CREATE TABLE IF NOT EXISTS scale_in_metrics (
  id SERIAL PRIMARY KEY,
  position_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  action TEXT NOT NULL,           -- 'SCALE_IN', 'PARTIAL_EXIT', 'TRAIL_SL'
  scale_number INTEGER,          -- NULL for non-scale-in actions
  ratio NUMERIC(5,3),            -- Scale/exist ratio applied
  pnl_at_action NUMERIC(8,4),    -- Unrealized PnL % at time of action
  added_margin_usdt NUMERIC(12,4), -- Margin added (SCALE_IN) or removed (PARTIAL_EXIT)
  total_margin_usdt NUMERIC(12,4), -- Total margin after action
  total_margin_pct NUMERIC(5,2),   -- Total margin as % of balance
  edge_retention NUMERIC(5,4),     -- Edge retention at time of action
  rescore_adjustment NUMERIC(5,2), -- ReScore adjustment
  outcome TEXT,                    -- 'WIN', 'LOSS', 'BREAKEVEN' (filled after position closes)
  outcome_pnl_usdt NUMERIC(12,4),  -- Final PnL of this scale portion (if trackable)
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scale_in_metrics_symbol ON scale_in_metrics(symbol);
CREATE INDEX IF NOT EXISTS idx_scale_in_metrics_position ON scale_in_metrics(position_id);
CREATE INDEX IF NOT EXISTS idx_scale_in_metrics_action ON scale_in_metrics(action);
CREATE INDEX IF NOT EXISTS idx_scale_in_metrics_created ON scale_in_metrics(created_at);
