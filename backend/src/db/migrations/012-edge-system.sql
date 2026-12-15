-- =============================================
-- Migration 012: Edge System — Probability-First Architecture
-- Date: 2026-04-23
-- Purpose: Add edge tracking columns for Probability-First pipeline
-- =============================================

-- pending_predictions: track edge from Lead AI through EntryWorker
ALTER TABLE pending_predictions ADD COLUMN base_edge REAL DEFAULT NULL;
ALTER TABLE pending_predictions ADD COLUMN numeric_confidence REAL DEFAULT NULL;
ALTER TABLE pending_predictions ADD COLUMN edge_retention REAL DEFAULT 1.0;

-- open_positions: track edge at entry and during position lifecycle
ALTER TABLE open_positions ADD COLUMN base_edge REAL DEFAULT NULL;
ALTER TABLE open_positions ADD COLUMN entry_edge REAL DEFAULT NULL;
ALTER TABLE open_positions ADD COLUMN live_edge REAL DEFAULT NULL;

-- edge_flow_logs: audit trail for edge decisions across all layers
CREATE TABLE IF NOT EXISTS edge_flow_logs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    prediction_id   TEXT NOT NULL,
    position_id     TEXT,
    layer           TEXT NOT NULL,                        -- 'lead_ai', 'entry_worker', 'executor', 'position_worker'
    base_edge       REAL,
    edge_retention  REAL,
    computed_edge   REAL,
    factors_json    TEXT,                                 -- JSON: [{name, value, reason}, ...]
    decision        TEXT,                                 -- 'proceed', 'cancel', 'size_reduced', 'emergency_exit'
    created_at      TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_edge_flow_prediction ON edge_flow_logs(prediction_id);
CREATE INDEX IF NOT EXISTS idx_edge_flow_position ON edge_flow_logs(position_id);
CREATE INDEX IF NOT EXISTS idx_edge_flow_layer ON edge_flow_logs(layer);
