-- Migration: Add thesis_json column to positions table
-- Purpose: Store position thesis data for ThesisValidator
-- Run: psql $DATABASE_URL -f this_file.sql

BEGIN;

-- Add thesis_json column if not exists
ALTER TABLE positions ADD COLUMN IF NOT EXISTS thesis_json TEXT;

-- Add index for thesis lookup by prediction_id
CREATE INDEX IF NOT EXISTS idx_positions_prediction_id ON positions(prediction_id);

COMMIT;
