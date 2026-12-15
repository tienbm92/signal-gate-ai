-- Migration 035: Create component_stats table (L8 Outcome Tracking)
-- Purpose: Roll-up cache for component performance per regime
-- Rebuilt every 24h from signal_outcomes

CREATE TABLE "component_stats" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "users"("id"),
	"exchange" text NOT NULL,
	"component" text NOT NULL,
	"regime" text NOT NULL,
	"window_days" integer NOT NULL,
	"total_signals" integer DEFAULT 0 NOT NULL,
	"win_count" integer DEFAULT 0 NOT NULL,
	"loss_count" integer DEFAULT 0 NOT NULL,
	"win_rate" numeric(5, 4) DEFAULT '0' NOT NULL,
	"avg_net_pnl" numeric(10, 4) DEFAULT '0' NOT NULL,
	"avg_gate_score" numeric(5, 2) DEFAULT '0' NOT NULL,
	"updated_at" text DEFAULT NOW() NOT NULL
);
