-- Migration 013: Fix schema discrepancies between Drizzle and SQL
-- 1. Add edge_retention to predictions table (exists in Drizzle but missing from SQL init)
-- 2. Rename sessions -> auth_sessions (Drizzle used wrong name)

-- 1. Add edge_retention column to predictions
ALTER TABLE "predictions" ADD COLUMN IF NOT EXISTS "edge_retention" numeric(8, 4);

-- 2. Rename sessions table to auth_sessions (if sessions exists)
-- Note: This is safe because 0000_init.sql creates auth_sessions, not sessions
-- The Drizzle schema incorrectly named it 'sessions', we fix to match SQL
ALTER TABLE IF EXISTS "sessions" RENAME TO "auth_sessions";
