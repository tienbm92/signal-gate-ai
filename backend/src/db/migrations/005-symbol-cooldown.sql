-- Migration 005: Symbol Cooldown Tracking
-- Purpose: Track cancelled predictions per symbol to prevent repeated rejections
-- Created: 2026-04-17

CREATE TABLE IF NOT EXISTS symbol_cooldowns (
    symbol          TEXT PRIMARY KEY,
    cancel_streak   INTEGER DEFAULT 0,
    cooldown_until  TEXT,          -- ISO timestamp, NULL = no cooldown
    last_cancelled  TEXT,          -- ISO timestamp
    updated_at      TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_symbol_cooldowns_cooldown ON symbol_cooldowns(cooldown_until);
