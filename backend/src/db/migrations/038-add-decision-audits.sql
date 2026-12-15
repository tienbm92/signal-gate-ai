-- Migration 038: Decision Audit System
-- Purpose: Store structured decision trail for every symbol through the full pipeline
-- Created: 2026-06-30

CREATE TABLE IF NOT EXISTS decision_audits (
    id                  TEXT PRIMARY KEY,
    symbol              TEXT NOT NULL,
    cycle_id            INTEGER NOT NULL,
    user_id             TEXT NOT NULL,
    exchange            TEXT NOT NULL,
    timestamp           TEXT NOT NULL,

    -- Queryable summaries (Layer 1: Gate)
    gate_score          REAL,
    gate_passed         BOOLEAN,
    signal_type         TEXT,

    -- Queryable summaries (Layer 2: Decision)
    alignment           TEXT,
    decision_confidence REAL,

    -- Queryable summaries (Layer 3: Entry)
    entry_score         REAL,
    entry_passed        BOOLEAN,

    -- Queryable summaries (Layer 4: Edge)
    edge_computed       REAL,
    edge_decision       TEXT,

    -- Queryable summaries (Final)
    final_enter         BOOLEAN,
    final_direction     TEXT,

    -- Full JSON (replayable)
    audit_json          TEXT NOT NULL,

    created_at          TEXT DEFAULT (now()::text)
);

-- Indexes for common query patterns
CREATE INDEX IF NOT EXISTS idx_decision_audits_symbol ON decision_audits(symbol);
CREATE INDEX IF NOT EXISTS idx_decision_audits_cycle ON decision_audits(cycle_id);
CREATE INDEX IF NOT EXISTS idx_decision_audits_timestamp ON decision_audits(timestamp);
CREATE INDEX IF NOT EXISTS idx_decision_audits_enter ON decision_audits(final_enter);
CREATE INDEX IF NOT EXISTS idx_decision_audits_symbol_cycle ON decision_audits(symbol, cycle_id);
