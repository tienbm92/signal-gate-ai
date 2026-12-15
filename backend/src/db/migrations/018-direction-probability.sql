-- =============================================
-- Migration 018: Direction Probability Columns
-- Date: 2026-04-29
-- Purpose: Store noisy-OR direction probabilities (P(bullish), P(bearish))
--          for audit trail and learning analysis
-- =============================================

-- pending_predictions: direction probability at prediction time
ALTER TABLE pending_predictions ADD COLUMN long_probability REAL DEFAULT NULL;
ALTER TABLE pending_predictions ADD COLUMN short_probability REAL DEFAULT NULL;

-- open_positions: direction snapshot at entry
ALTER TABLE open_positions ADD COLUMN long_probability REAL DEFAULT NULL;
ALTER TABLE open_positions ADD COLUMN short_probability REAL DEFAULT NULL;
