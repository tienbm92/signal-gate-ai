-- Migration 007: Add side column to trade_insights
-- Purpose: Store LONG/SHORT direction for Lead AI prompt injection
-- Created: 2026-04-20

ALTER TABLE trade_insights ADD COLUMN side TEXT CHECK(side IN ('LONG', 'SHORT'));

-- Backfill side from trade_records for existing insights
UPDATE trade_insights
SET side = (
    SELECT tr.side
    FROM trade_records tr
    WHERE tr.id = trade_insights.trade_id
)
WHERE side IS NULL AND trade_id IS NOT NULL;
