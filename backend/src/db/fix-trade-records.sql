-- Fix trade_records table - add missing columns
-- Run this to fix existing database

-- Add version column for optimistic locking
ALTER TABLE trade_records ADD COLUMN version INTEGER DEFAULT 1;

-- Add contra position tracking
ALTER TABLE trade_records ADD COLUMN is_contra BOOLEAN DEFAULT FALSE;
ALTER TABLE trade_records ADD COLUMN contra_reason TEXT;

-- Add trailing stop tracking
ALTER TABLE trade_records ADD COLUMN trailing_stop_active BOOLEAN DEFAULT FALSE;
ALTER TABLE trade_records ADD COLUMN trailing_stop_distance REAL DEFAULT 0.01;

-- Add prediction_id reference
ALTER TABLE trade_records ADD COLUMN prediction_id TEXT REFERENCES pending_predictions(id);
