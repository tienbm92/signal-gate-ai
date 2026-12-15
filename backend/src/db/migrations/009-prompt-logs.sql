-- Migration 009: Prompt Debug Logs
-- Purpose: Store exact prompts sent to AI for debugging
-- Created: 2026-04-22

CREATE TABLE IF NOT EXISTS prompt_logs (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp        TEXT NOT NULL,
    agent_type       TEXT NOT NULL,
    symbol           TEXT,
    system_prompt    TEXT NOT NULL DEFAULT '',
    user_prompt      TEXT NOT NULL,
    model            TEXT NOT NULL,
    response         TEXT,
    response_time_ms INTEGER,
    status           TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_prompt_logs_ts ON prompt_logs(timestamp);
CREATE INDEX IF NOT EXISTS idx_prompt_logs_agent ON prompt_logs(agent_type);
