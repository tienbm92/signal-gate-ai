-- =============================================
-- V2 Hotfix: Create trades table (missing from V2 migration)
-- Issue: Reconciler error "no such table: trades"
-- Root cause: memory/database.ts uses 'trades' but schema only has 'trade_records'
-- =============================================

-- Create trades table to match memory/database.ts interface
CREATE TABLE IF NOT EXISTS trades (
    id                  TEXT PRIMARY KEY,
    session_id          TEXT REFERENCES ai_debate_sessions(id),
    symbol              TEXT NOT NULL,
    side                TEXT NOT NULL CHECK(side IN ('LONG', 'SHORT')),
    entry_price         REAL NOT NULL,
    exit_price          REAL,
    pnl_usdt            REAL,
    pnl_pct             REAL,
    leverage            REAL DEFAULT 1.0,
    amount              REAL,
    stop_loss           REAL,
    take_profit         REAL,
    status              TEXT DEFAULT 'OPEN' CHECK(status IN ('OPEN', 'CLOSED', 'CANCELLED')),
    exit_reason         TEXT CHECK(exit_reason IN ('STOP_LOSS', 'TAKE_PROFIT', 'MANUAL', 'LIQUIDATION', 'EXPIRED', 'TIME_BASED', 'SYNC_CLOSE')),
    gate_score          INTEGER,
    gate_path           TEXT,
    consensus_pct       REAL,
    entry_context       TEXT,
    opened_at           TEXT DEFAULT (datetime('now')),
    closed_at           TEXT,
    version             INTEGER DEFAULT 1,
    is_contra           BOOLEAN DEFAULT FALSE,
    contra_reason       TEXT,
    trailing_stop_active BOOLEAN DEFAULT FALSE,
    trailing_stop_distance REAL DEFAULT 0.01
);

-- Create indexes for performance
CREATE INDEX IF NOT EXISTS idx_trades_status ON trades(status);
CREATE INDEX IF NOT EXISTS idx_trades_symbol ON trades(symbol);
CREATE INDEX IF NOT EXISTS idx_trades_session ON trades(session_id);
CREATE INDEX IF NOT EXISTS idx_trades_opened_at ON trades(opened_at);
