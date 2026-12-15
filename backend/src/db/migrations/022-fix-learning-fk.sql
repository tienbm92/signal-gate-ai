-- Migration 022: Fix learning pipeline FK constraint
-- Problem: trade_insights.trade_id references trades(id) but insights are created
--   from position closes where no trade row exists. FK violation silences all insights.
-- Fix: Make trade_id nullable so insights can persist without a trade record.

ALTER TABLE trade_insights ALTER COLUMN trade_id DROP NOT NULL;
ALTER TABLE trade_insights ALTER COLUMN trade_id DROP CONSTRAINT IF EXISTS trade_insights_trade_id_trades_id_fk;

-- Re-add FK as non-enforcing (allows NULLs)
ALTER TABLE trade_insights ADD CONSTRAINT trade_insights_trade_id_fk
  FOREIGN KEY (trade_id) REFERENCES trades(id) ON DELETE SET NULL;
