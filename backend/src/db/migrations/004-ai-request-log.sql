-- =============================================
-- 004: AI Request Log Table
-- =============================================
-- Track AI Gate/Lead requests for cost audit
-- =============================================

CREATE TABLE IF NOT EXISTS ai_request_logs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    phase           TEXT NOT NULL CHECK(phase IN ('GATE', 'LEAD')),
    model_id        TEXT,                          -- e.g. z-ai/glm-4.5
    batch_size      INTEGER DEFAULT 1,             -- Number of symbols in batch
    status          TEXT NOT NULL CHECK(status IN ('SUCCESS', 'PARSE_ERROR', 'TIMEOUT', 'FALLBACK')),
    response_chars  INTEGER DEFAULT 0,             -- Response length
    token_estimate  INTEGER,                       -- Estimated tokens (chars / 4)
    cost_estimate   REAL DEFAULT 0,                -- Estimated cost in USD (if known)
    symbols         TEXT,                          -- JSON array of symbol names
    direction_dist  TEXT,                          -- JSON: {"LONG": 2, "SHORT": 1, "SKIP": 0}
    created_at      TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_ai_request_logs_phase ON ai_request_logs(phase);
CREATE INDEX IF NOT EXISTS idx_ai_request_logs_status ON ai_request_logs(status);
CREATE INDEX IF NOT EXISTS idx_ai_request_logs_created ON ai_request_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_ai_request_logs_phase_date ON ai_request_logs(phase, created_at);
