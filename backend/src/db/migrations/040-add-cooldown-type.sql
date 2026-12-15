-- Migration 040: Add cooldown_type column to symbol_cooldowns
-- Purpose: Support recovery ban tracking (RECOVERY_EMERGENCY_PNL)
-- Created: 2026-08-10
-- Root cause: 005-symbol-cooldown.sql created table without cooldown_type
-- but schema/market.ts already references it. No migration bridged this gap.

ALTER TABLE symbol_cooldowns ADD COLUMN IF NOT EXISTS cooldown_type TEXT;