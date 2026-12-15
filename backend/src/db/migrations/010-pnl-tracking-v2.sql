-- =============================================
-- Migration 010: PnL Tracking for trade_records
-- Date: 2026-04-22
-- Purpose: Add peak_pnl and pnl_drawdown_from_peak to trade_records (V2)
--          These columns existed in open_positions (migration 003) but were
--          missing from trade_records where V2 positions are stored.
-- =============================================

ALTER TABLE trade_records ADD COLUMN peak_pnl REAL DEFAULT 0;
ALTER TABLE trade_records ADD COLUMN pnl_drawdown_from_peak REAL DEFAULT 0;
