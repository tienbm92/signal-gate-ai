-- Migration 034: Create signal_outcomes table (L8 Outcome Tracking)
-- Purpose: Capture signal context at Decision Domain output + outcome at trade close
-- Archive after 30 days

CREATE TABLE "signal_outcomes" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "users"("id"),
	"exchange" text NOT NULL,
	"cycle_number" integer NOT NULL,
	"symbol" text NOT NULL,
	"gate_score" numeric(4, 2) NOT NULL,
	"signal_type" text NOT NULL,
	"evidence_scores" jsonb NOT NULL,
	"mfr_label" text NOT NULL,
	"market_direction" text NOT NULL,
	"decision_direction" text NOT NULL,
	"decision_confidence" numeric(5, 4) NOT NULL,
	"entry_price" numeric(18, 8),
	"exit_price" numeric(18, 8),
	"closed_pnl_usdt" numeric(12, 2),
	"closed_pnl_pct" numeric(8, 4),
	"net_pnl_usdt" numeric(12, 2),
	"hold_time_min" integer,
	"exit_reason" text,
	"peak_pnl_pct" numeric(8, 4),
	"max_drawdown_pct" numeric(8, 4),
	"was_win" boolean,
	"created_at" text DEFAULT NOW() NOT NULL,
	"closed_at" text
);

-- Indexes for query performance
CREATE INDEX "idx_signal_outcomes_user_exchange_created" ON "signal_outcomes"("user_id", "exchange", "created_at");
CREATE INDEX "idx_signal_outcomes_user_exchange_gate_score" ON "signal_outcomes"("user_id", "exchange", "gate_score");
CREATE INDEX "idx_signal_outcomes_user_exchange_signal_type" ON "signal_outcomes"("user_id", "exchange", "signal_type");
CREATE INDEX "idx_signal_outcomes_user_exchange_mfr_label" ON "signal_outcomes"("user_id", "exchange", "mfr_label");
CREATE INDEX "idx_signal_outcomes_user_exchange_was_win" ON "signal_outcomes"("user_id", "exchange", "was_win");
CREATE INDEX "idx_signal_outcomes_user_exchange_symbol_cycle" ON "signal_outcomes"("user_id", "exchange", "symbol", "cycle_number");
