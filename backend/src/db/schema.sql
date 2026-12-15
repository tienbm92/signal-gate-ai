-- =============================================
-- Signal Gate AI — Database Schema (AI-First Architecture)
-- V2 Updated: 2026-03-24
-- =============================================
-- Triết lý: Agents GIAO TIẾP QUA DATABASE — không JSON response, không hardcode logic
-- 1. Agents viết votes/debates vào DB
-- 2. Agents đọc từ DB để phản biện/tổng hợp
-- 3. Controller chỉ orchestrate, không parse JSON
-- =============================================

-- =============================================
-- AGENTS REGISTRY
-- =============================================
CREATE TABLE IF NOT EXISTS agents (
    id              TEXT PRIMARY KEY,
    display_name    TEXT NOT NULL,
    division        TEXT NOT NULL,                    -- gate, specialist, lead, orchestrator
    system_prompt   TEXT NOT NULL,                    -- YAML identity
    model_profile   TEXT DEFAULT 'analyst',
    tools           TEXT NOT NULL,                    -- JSON array of tool names
    personality     TEXT,
    skills          TEXT,                             -- JSON array of skill paths
    is_active       INTEGER DEFAULT 1,
    created_at      TEXT DEFAULT (datetime('now')),
    updated_at      TEXT DEFAULT (datetime('now'))
);

-- =============================================
-- AI COMMUNICATION — CORE TABLES
-- =============================================

-- Debate sessions: Mỗi session là 1 phiên thảo luận cho 1 signal
CREATE TABLE IF NOT EXISTS ai_debate_sessions (
    id                  TEXT PRIMARY KEY,
    session_id          TEXT NOT NULL,
    symbol              TEXT NOT NULL,
    status              TEXT DEFAULT 'active' CHECK(status IN ('active', 'completed', 'timeout')),
    gate_score          INTEGER,
    gate_path           TEXT CHECK(gate_path IN ('SKIP', 'BASIC', 'FAST_TRACK', 'PREMIUM')),
    gate_projection     TEXT,
    invited_specialists TEXT,
    started_at          TEXT DEFAULT (datetime('now')),
    completed_at        TEXT,
    final_decision      TEXT,
    final_reasoning     TEXT
);

-- Agent votes: Vote cá nhân của mỗi agent (có thể thay đổi qua debates)
CREATE TABLE IF NOT EXISTS ai_agent_votes (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id          TEXT NOT NULL,  -- REFERENCES ai_debate_sessions(id) — removed FK to allow gate votes before session create
    agent_id            TEXT NOT NULL,                -- trend_agent, momentum_agent, etc.
    agent_role          TEXT NOT NULL,                -- specialist, lead, orchestrator, gate
    round               INTEGER DEFAULT 1,            -- Vòng debate: 1=vote đầu, 2+=debate
    vote                TEXT NOT NULL CHECK(vote IN ('LONG', 'SHORT', 'SKIP', 'ANALYSIS_NEEDED')),
    confidence          TEXT CHECK(confidence IN ('HIGH', 'MEDIUM', 'LOW')),
    analysis            TEXT,                         -- Phân tích bằng text
    projection          TEXT,                         -- JSON: {scenario, reasoning, confidence, invalidation_level, timeframe_candles}
    replied_to_agent    TEXT,                         -- Agent mà vote này đang phản biện (nếu có)
    created_at          TEXT DEFAULT (datetime('now')),
    updated_at          TEXT DEFAULT (datetime('now'))
);

-- Agent debates: Messages trao đổi giữa các agents (debate thread)
CREATE TABLE IF NOT EXISTS ai_debate_messages (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id          TEXT NOT NULL REFERENCES ai_debate_sessions(id),
    from_agent_id       TEXT NOT NULL,
    to_agent_id         TEXT,                         -- NULL nếu gửi chung
    round               INTEGER DEFAULT 1,
    message_type        TEXT CHECK(message_type IN ('challenge', 'defense', 'concession', 'summary', 'insight')),
    content             TEXT NOT NULL,                -- Nội dung debate (tiếng Việt)
    references_vote_id  INTEGER REFERENCES ai_agent_votes(id),  -- Vote đang được phản biện
    created_at          TEXT DEFAULT (datetime('now'))
);

-- Final decisions: Quyết định cuối cùng từ Orchestrator
CREATE TABLE IF NOT EXISTS ai_final_decisions (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id          TEXT NOT NULL UNIQUE REFERENCES ai_debate_sessions(id),
    orchestrator_id     TEXT NOT NULL,
    action              TEXT NOT NULL CHECK(action IN ('LONG', 'SHORT', 'SKIP')),
    order_type          TEXT CHECK(order_type IN ('market', 'limit')),
    entry_price         REAL,
    limit_price         REAL,
    stop_loss           REAL,
    take_profit         REAL,
    leverage            REAL,
    confidence          TEXT CHECK(confidence IN ('HIGH', 'MEDIUM', 'LOW')),
    reasoning           TEXT,                         -- Giải thích quyết định
    projection          TEXT,                         -- JSON projection cuối cùng
    consensus_pct       REAL,                         -- % đồng thuận từ team
    created_at          TEXT DEFAULT (datetime('now'))
);

-- =============================================
-- MARKET DATA & CONTEXT
-- =============================================
CREATE TABLE IF NOT EXISTS symbols (
    symbol              TEXT PRIMARY KEY,
    base_asset          TEXT,
    quote_asset         TEXT,
    status              TEXT DEFAULT 'TRADING',
    is_active           INTEGER DEFAULT 1,
    updated_at          TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS market_data_cache (
    id                  TEXT PRIMARY KEY,
    symbol              TEXT NOT NULL REFERENCES symbols(symbol),
    timeframe           TEXT NOT NULL,
    ohlcv_data          TEXT,
    ticker_data         TEXT,
    fetched_at          TEXT DEFAULT (datetime('now'))
);

-- Global context: BTC price, RSI, market regime — agents đọc trước khi vote
CREATE TABLE IF NOT EXISTS global_market_context (
    id                  TEXT PRIMARY KEY DEFAULT 'context',
    btc_price           REAL,
    btc_rsi_h1          REAL,
    btc_rsi_h4          REAL,
    btc_trend           TEXT CHECK(btc_trend IN ('BULLISH', 'BEARISH', 'SIDEWAYS')),
    fear_greed_index    INTEGER,
    market_regime       TEXT,
    updated_at          TEXT DEFAULT (datetime('now'))
);

-- =============================================
-- PENDING PREDICTIONS — Must be BEFORE trade_records (FK dependency)
-- =============================================
-- Store predictions before entry, used for trailing stop/reconciliation
-- IMPORTANT: Column names MUST match predictionStore.ts interface (direction, target_price, etc.)
CREATE TABLE IF NOT EXISTS pending_predictions (
    id                  TEXT PRIMARY KEY,
    session_id          TEXT NOT NULL,
    symbol              TEXT NOT NULL,
    direction           TEXT NOT NULL CHECK(direction IN ('LONG', 'SHORT', 'SKIP')),
    target_price        REAL,
    invalidation_level  REAL,
    confidence          TEXT CHECK(confidence IN ('HIGH', 'MEDIUM', 'LOW')),
    timeframe           TEXT,
    timeframe_candles   INTEGER,
    ai_agent_id         TEXT,
    reasoning           TEXT,
    status              TEXT DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'FILLED', 'CANCELLED', 'EXPIRED')),
    created_at          TEXT DEFAULT (datetime('now')),
    expires_at          TEXT,
    version             INTEGER DEFAULT 1,
    -- PHASE 1 MFR: Market Forward Risk data for future AI-assisted tuning
    mfr_score           REAL DEFAULT NULL,
    mfr_label           TEXT DEFAULT NULL,
    mfr_evidence_json   TEXT DEFAULT NULL,
    mfr_adjustment      INTEGER DEFAULT 0,
    -- EDGE SYSTEM: Probability-First pipeline (2026-04-23)
    base_edge           REAL DEFAULT NULL,            -- Lead AI base edge (0.50-0.90)
    numeric_confidence  REAL DEFAULT NULL,            -- Raw numeric confidence from Lead AI
    edge_retention      REAL DEFAULT 1.0,             -- Cumulative product of layer factors
    cancel_reason       TEXT DEFAULT NULL             -- Reason for CANCELLED status
);

CREATE INDEX IF NOT EXISTS idx_pending_predictions_symbol ON pending_predictions(symbol, status);
CREATE INDEX IF NOT EXISTS idx_pending_predictions_status ON pending_predictions(status);

-- =============================================
-- PENDING ORDERS — Limit orders awaiting entry
-- =============================================
CREATE TABLE IF NOT EXISTS pending_orders (
    order_id        TEXT PRIMARY KEY,
    session_id      TEXT,
    symbol          TEXT NOT NULL,
    action          TEXT NOT NULL,
    limit_price     REAL NOT NULL,
    stop_loss       REAL,
    take_profit     REAL,
    leverage        REAL DEFAULT 1.0,
    amount          REAL NOT NULL,
    status          TEXT DEFAULT 'PENDING',
    created_at      TEXT DEFAULT (datetime('now')),
    expires_at      TEXT,
    entry_context   TEXT,
    resolved_at     TEXT
);

CREATE INDEX IF NOT EXISTS idx_pending_orders_status ON pending_orders(status);
CREATE INDEX IF NOT EXISTS idx_pending_orders_symbol ON pending_orders(symbol, status);

-- =============================================
-- OPEN POSITIONS TABLE
-- =============================================
-- Stores active trading positions (V2 Worker Architecture)
CREATE TABLE IF NOT EXISTS open_positions (
    id                      TEXT PRIMARY KEY,
    prediction_id           TEXT REFERENCES pending_predictions(id),
    symbol                  TEXT NOT NULL,
    side                    TEXT NOT NULL CHECK(side IN ('LONG', 'SHORT')),
    size                    REAL NOT NULL,
    entry_price             REAL NOT NULL,
    leverage                REAL DEFAULT 1.0,
    stop_loss               REAL,
    take_profit             REAL,
    unrealized_pnl_pct      REAL,
    opened_at               TEXT DEFAULT (datetime('now')),
    exchange                TEXT DEFAULT 'binance',
    -- V2 Contra Position fields
    is_contra               INTEGER DEFAULT 0,
    contra_reason           TEXT,
    trailing_stop_active    INTEGER DEFAULT 0,
    trailing_stop_distance  REAL DEFAULT 0.01,
    version                 INTEGER DEFAULT 1 NOT NULL,
    updated_at              TEXT DEFAULT (datetime('now')),

    -- Enhanced Exit System columns (2026-04-09)
    thesis_json             TEXT DEFAULT NULL,        -- JSON: PositionThesis — lý do entry
    peak_pnl                REAL DEFAULT 0,           -- PnL % cao nhất đạt được
    pnl_drawdown_from_peak  REAL DEFAULT 0,           -- Drawdown từ peak (%)
    breakeven_set           INTEGER DEFAULT 0,        -- Track if SL has been moved to breakeven
    trailing_stop_last_updated TEXT,                  -- ISO timestamp: last time trailing SL was adjusted

    -- EDGE SYSTEM: Probability-First pipeline (2026-04-23)
    base_edge               REAL DEFAULT NULL,        -- Carried from prediction at entry
    entry_edge              REAL DEFAULT NULL,        -- Edge value at moment of entry
    live_edge               REAL DEFAULT NULL         -- Current live edge, recalculated each cycle
);

-- =============================================
-- EDGE FLOW LOGS — Probability-First audit trail
-- =============================================
CREATE TABLE IF NOT EXISTS edge_flow_logs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    prediction_id   TEXT NOT NULL,
    position_id     TEXT,
    layer           TEXT NOT NULL,
    base_edge       REAL,
    edge_retention  REAL,
    computed_edge   REAL,
    factors_json    TEXT,
    decision        TEXT,
    created_at      TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_edge_flow_prediction ON edge_flow_logs(prediction_id);
CREATE INDEX IF NOT EXISTS idx_edge_flow_position ON edge_flow_logs(position_id);
CREATE INDEX IF NOT EXISTS idx_edge_flow_layer ON edge_flow_logs(layer);

-- Index for fast lookup
CREATE INDEX IF NOT EXISTS idx_open_positions_symbol ON open_positions(symbol);
CREATE INDEX IF NOT EXISTS idx_open_positions_prediction ON open_positions(prediction_id);

-- Exit actions audit trail (Enhanced Exit System)
CREATE TABLE IF NOT EXISTS exit_actions (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    position_id         TEXT NOT NULL,
    action_type         TEXT NOT NULL CHECK(action_type IN ('SCALE_OUT', 'EARLY_EXIT', 'DRAWDOWN_EXIT')),
    symbol              TEXT NOT NULL,
    close_percentage    REAL NOT NULL,
    reason              TEXT NOT NULL,
    triggered_at        TEXT NOT NULL,
    executed_price      REAL,
    executed_at         TEXT DEFAULT (datetime('now')),
    created_at          TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_exit_actions_position_id ON exit_actions(position_id);

-- =============================================
-- LEARNING & MEMORY
-- =============================================

-- Trade records: Nguồn sự thật cho mọi lệnh đã vào
CREATE TABLE IF NOT EXISTS trade_records (
    id                  TEXT PRIMARY KEY,
    session_id          TEXT REFERENCES ai_debate_sessions(id),
    symbol              TEXT NOT NULL,
    side                TEXT NOT NULL CHECK(side IN ('LONG', 'SHORT')),
    entry_price         REAL NOT NULL,
    sl_price            REAL NOT NULL,
    tp_price            REAL,
    leverage            REAL DEFAULT 1.0,
    amount              REAL NOT NULL,
    exit_price          REAL,
    pnl_usdt            REAL,
    pnl_pct             REAL,
    exit_reason         TEXT CHECK(exit_reason IN ('STOP_LOSS', 'TAKE_PROFIT', 'MANUAL', 'LIQUIDATION', 'EXPIRED', 'TIME_BASED', 'SYNC_CLOSE', 'EMERGENCY_CUT', 'RECOVERY_SCALE_OUT')),
    status              TEXT DEFAULT 'OPEN' CHECK(status IN ('OPEN', 'CLOSED', 'CANCELLED')),
    opened_at           TEXT DEFAULT (datetime('now')),
    closed_at           TEXT,
    version             INTEGER DEFAULT 1,
    is_contra           BOOLEAN DEFAULT FALSE,
    contra_reason       TEXT,
    trailing_stop_active BOOLEAN DEFAULT FALSE,
    trailing_stop_distance REAL DEFAULT 0.01,
    trailing_stop_last_updated TEXT,            -- ISO timestamp: last trailing SL adjustment
    prediction_id       TEXT REFERENCES pending_predictions(id),
    thesis_json         TEXT DEFAULT NULL,        -- JSON: PositionThesis — lý do entry
    -- PHASE 1 MFR: Market Forward Risk data for future AI-assisted tuning
    mfr_score           REAL DEFAULT NULL,
    mfr_label           TEXT DEFAULT NULL,
    mfr_evidence_json   TEXT DEFAULT NULL,
    mfr_adjustment      INTEGER DEFAULT 0,
    breakeven_set       INTEGER DEFAULT 0,        -- Track if SL has been moved to breakeven
    raw_pnl_pct         REAL DEFAULT 0,           -- Price change % không nhân leverage
    raw_pnl_usdt        REAL DEFAULT 0            -- USDT PnL không nhân leverage
);

-- Post-mortems: Tự động tạo sau mỗi lệnh thua
CREATE TABLE IF NOT EXISTS post_mortems (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    trade_id            TEXT NOT NULL UNIQUE REFERENCES trade_records(id),
    symbol              TEXT NOT NULL,
    root_cause_tags     TEXT NOT NULL,                -- JSON array
    agents_wrong        TEXT NOT NULL,                -- JSON array
    agents_correct      TEXT NOT NULL,                -- JSON array
    raw_lesson          TEXT NOT NULL,
    distilled_rule_v2_id INTEGER REFERENCES distilled_rules_v2(id),
    evolution_confidence REAL,
    created_at          TEXT DEFAULT (datetime('now'))
);

-- Trade Insights — bài học từ mỗi trade (LearningEngine persistence)
-- REQUIRED for learning pipeline: insightCollector → trade_insights → distilled_rules
CREATE TABLE IF NOT EXISTS trade_insights (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    symbol              TEXT NOT NULL,
    side                TEXT CHECK(side IN ('LONG', 'SHORT')),   -- Hướng lệnh cho Lead AI prompt
    strategy            TEXT,                         -- e.g. 'trend_follow', 'mean_reversion'
    setup_type          TEXT,                         -- e.g. 'breakout', 'pullback'
    outcome             TEXT NOT NULL,                -- 'WIN', 'LOSS', 'BREAKEVEN'
    pnl_pct             REAL,                         -- PnL % của trade
    market_condition    TEXT,                         -- JSON: regime, volatility, trend
    key_indicators      TEXT,                         -- JSON: RSI, ADX, SR level, v.v.
    lesson              TEXT NOT NULL,                -- Bài học chính từ trade
    confidence          REAL,                         -- Confidence score sau trade
    trade_id            TEXT REFERENCES trade_records(id),
    created_at          TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_trade_insights_symbol ON trade_insights(symbol);
CREATE INDEX IF NOT EXISTS idx_trade_insights_outcome ON trade_insights(outcome);
CREATE INDEX IF NOT EXISTS idx_trade_insights_trade_id ON trade_insights(trade_id);

-- Distilled rules v2: Bài học đã nén (symbol-aware)
CREATE TABLE IF NOT EXISTS distilled_rules_v2 (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    symbol              TEXT,                         -- NULL = global rule
    rule_tag            TEXT NOT NULL,
    condition_desc      TEXT NOT NULL,
    lesson              TEXT NOT NULL,
    action              TEXT NOT NULL,
    source_trade_ids    TEXT DEFAULT '[]',
    source_count        INTEGER DEFAULT 1,
    win_rate_after      REAL,
    is_active           INTEGER DEFAULT 1,
    created_at          TEXT DEFAULT (datetime('now')),
    updated_at          TEXT DEFAULT (datetime('now'))
);

-- Symbol profiles: "Tính cách" từng coin
CREATE TABLE IF NOT EXISTS symbol_profiles (
    symbol              TEXT PRIMARY KEY,
    display_name        TEXT,
    volatility_tier     TEXT DEFAULT 'MEDIUM' CHECK(volatility_tier IN ('LOW', 'MEDIUM', 'HIGH', 'EXTREME')),
    long_win_rate       REAL DEFAULT 50.0,
    short_win_rate      REAL DEFAULT 50.0,
    best_timeframe      TEXT DEFAULT 'H1',
    common_trap_tags    TEXT DEFAULT '[]',
    total_trades        INTEGER DEFAULT 0,
    total_wins          INTEGER DEFAULT 0,
    total_losses        INTEGER DEFAULT 0,
    total_pnl_usdt      REAL DEFAULT 0.0,
    last_trade_at       TEXT,
    updated_at          TEXT DEFAULT (datetime('now'))
);

-- Agent stats: Uy tín từng agent
CREATE TABLE IF NOT EXISTS agent_stats (
    agent_id            TEXT PRIMARY KEY,
    credit_score        REAL DEFAULT 0.5,
    total_projections   INTEGER DEFAULT 0,
    correct_count       INTEGER DEFAULT 0,
    wrong_count         INTEGER DEFAULT 0,
    is_shadow_banned    INTEGER DEFAULT 0,
    recent_history_json TEXT DEFAULT '[]',
    updated_at          TEXT DEFAULT (datetime('now'))
);

-- Agent symbol stats: Uy tín agent THEO TỪNG SYMBOL
CREATE TABLE IF NOT EXISTS agent_symbol_stats (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    agent_id            TEXT NOT NULL,
    symbol              TEXT NOT NULL,
    total_votes         INTEGER DEFAULT 0,
    correct_votes       INTEGER DEFAULT 0,
    wrong_votes         INTEGER DEFAULT 0,
    accuracy_pct        REAL DEFAULT 50.0,
    last_5_results_json TEXT DEFAULT '[]',
    updated_at          TEXT DEFAULT (datetime('now')),
    UNIQUE(agent_id, symbol)
);

-- =============================================
-- LOGGING & OBSERVABILITY
-- =============================================
CREATE TABLE IF NOT EXISTS llm_logs (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id          TEXT,
    agent_id            TEXT,
    model               TEXT NOT NULL,
    provider            TEXT NOT NULL,
    prompt_tokens       INTEGER DEFAULT 0,
    completion_tokens   INTEGER DEFAULT 0,
    latency_ms          INTEGER DEFAULT 0,
    cost_usd            REAL DEFAULT 0.0,
    success             INTEGER DEFAULT 1,
    error               TEXT,
    tool_calls          TEXT,                       -- JSON array of tools called
    created_at          TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS channels (
    id                  TEXT PRIMARY KEY,
    type                TEXT NOT NULL,
    title               TEXT NOT NULL,
    project             TEXT,
    status              TEXT DEFAULT 'active',
    metadata            TEXT,
    created_at          TEXT DEFAULT (datetime('now')),
    closed_at           TEXT
);

CREATE TABLE IF NOT EXISTS messages (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    channel_id          TEXT NOT NULL REFERENCES channels(id),
    sender              TEXT NOT NULL,
    content             TEXT NOT NULL,
    role                TEXT DEFAULT 'assistant',
    tool_calls          TEXT,
    created_at          TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tasks (
    id                  TEXT PRIMARY KEY,
    title               TEXT NOT NULL,
    description         TEXT,
    assigned_to         TEXT REFERENCES agents(id),
    status              TEXT DEFAULT 'pending',
    priority            TEXT DEFAULT 'normal',
    result              TEXT,
    created_at          TEXT DEFAULT (datetime('now')),
    completed_at        TEXT
);

-- =============================================
-- INDEXES
-- =============================================
CREATE INDEX IF NOT EXISTS idx_debate_sessions_symbol ON ai_debate_sessions(symbol, status);
CREATE INDEX IF NOT EXISTS idx_agent_votes_session ON ai_agent_votes(session_id, round);
CREATE INDEX IF NOT EXISTS idx_agent_votes_agent ON ai_agent_votes(agent_id, created_at);
CREATE INDEX IF NOT EXISTS idx_debate_messages_session ON ai_debate_messages(session_id, round);
CREATE INDEX IF NOT EXISTS idx_debate_messages_from ON ai_debate_messages(from_agent_id, created_at);
CREATE INDEX IF NOT EXISTS idx_final_decisions_session ON ai_final_decisions(session_id);
CREATE INDEX IF NOT EXISTS idx_trade_records_session ON trade_records(session_id, symbol);
CREATE INDEX IF NOT EXISTS idx_market_cache_symbol ON market_data_cache(symbol, timeframe);
CREATE INDEX IF NOT EXISTS idx_llm_logs_session ON llm_logs(session_id, agent_id);
CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel_id, created_at);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_agent_sym_stats ON agent_symbol_stats(agent_id, symbol);

-- =============================================
-- V2 ARCHITECTURE TABLES (2026-03-24)
-- =============================================

-- Entry Score Logs — log entry scoring decisions for V2 weighted scoring
CREATE TABLE IF NOT EXISTS entry_score_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    prediction_id TEXT NOT NULL,
    total_score INTEGER NOT NULL,
    has_sr BOOLEAN NOT NULL,
    sr_score INTEGER NOT NULL,
    rsi_score INTEGER NOT NULL,
    pattern_score INTEGER NOT NULL,
    volume_score INTEGER NOT NULL,
    entry_triggered BOOLEAN NOT NULL,
    entry_price REAL,
    created_at TEXT DEFAULT (datetime('now'))
);

-- Contra Position Logs — log contra handling decisions
CREATE TABLE IF NOT EXISTS contra_position_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    position_id TEXT NOT NULL,
    prediction_id TEXT NOT NULL,
    pnl_percent REAL NOT NULL,
    prediction_valid BOOLEAN NOT NULL,
    action_taken TEXT NOT NULL,
    reasoning TEXT,
    created_at TEXT DEFAULT (datetime('now'))
);

-- S/R Levels Cache — cache support/resistance levels per symbol
CREATE TABLE IF NOT EXISTS sr_levels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    symbol TEXT NOT NULL,
    type TEXT NOT NULL CHECK(type IN ('support', 'resistance')),
    price REAL NOT NULL,
    strength INTEGER NOT NULL,
    timeframe TEXT DEFAULT '1h',
    last_tested_at TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    UNIQUE(symbol, type, price)
);

-- V2 Indexes
CREATE INDEX IF NOT EXISTS idx_entry_score_prediction ON entry_score_logs(prediction_id);
CREATE INDEX IF NOT EXISTS idx_contra_position_position ON contra_position_logs(position_id);
CREATE INDEX IF NOT EXISTS idx_sr_levels_symbol ON sr_levels(symbol, type);
CREATE INDEX IF NOT EXISTS idx_trade_contra ON trade_records(is_contra, status);

-- =============================================
-- INCOME RECORDS (Binance REALIZED_PNL, FUNDING_FEE, COMMISSION)
-- =============================================
CREATE TABLE IF NOT EXISTS income_records (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    income_type     TEXT NOT NULL,              -- REALIZED_PNL, FUNDING_FEE, COMMISSION
    symbol          TEXT NOT NULL,              -- BTCUSDT, ETHUSDT
    income          REAL NOT NULL,              -- PnL (negative for loss)
    asset           TEXT DEFAULT 'USDT',
    trade_id        TEXT,                       -- Binance trade ID (if available)
    timestamp       TEXT NOT NULL,              -- ISO timestamp from Binance
    synced_at       TEXT DEFAULT (datetime('now')),
    UNIQUE(income_type, symbol, timestamp)      -- Prevent duplicates
);

CREATE INDEX IF NOT EXISTS idx_income_records_symbol ON income_records(symbol);
CREATE INDEX IF NOT EXISTS idx_income_records_type ON income_records(income_type);
CREATE INDEX IF NOT EXISTS idx_income_records_timestamp ON income_records(timestamp);

-- =============================================
-- SYMBOL COOLDOWNS (Migration 005 — 2026-04-17)
-- =============================================
-- Track cancelled predictions per symbol to prevent repeated rejections
CREATE TABLE IF NOT EXISTS symbol_cooldowns (
    symbol          TEXT PRIMARY KEY,
    cancel_streak   INTEGER DEFAULT 0,
    cooldown_until  TEXT,          -- ISO timestamp, NULL = no cooldown
    last_cancelled  TEXT,          -- ISO timestamp
    updated_at      TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_symbol_cooldowns_cooldown ON symbol_cooldowns(cooldown_until);
