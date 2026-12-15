CREATE TABLE "user_configs" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"exchange" text NOT NULL,
	"version" integer NOT NULL,
	"config" jsonb NOT NULL,
	"strategy_preset" text DEFAULT 'balanced' NOT NULL,
	"applied_at_cycle" integer,
	"changed_by" text NOT NULL,
	"change_reason" text,
	"created_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_exchanges" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"exchange" text NOT NULL,
	"api_key_encrypted" text NOT NULL,
	"api_secret_encrypted" text NOT NULL,
	"proxy_id" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"leverage" integer DEFAULT 5 NOT NULL,
	"max_position_size_usd" text DEFAULT '1000' NOT NULL,
	"current_cycle" integer DEFAULT 0 NOT NULL,
	"created_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_preferences" (
	"user_id" text PRIMARY KEY NOT NULL,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"language" text DEFAULT 'vi' NOT NULL,
	"notification_telegram" boolean DEFAULT true NOT NULL,
	"notification_discord" boolean DEFAULT false NOT NULL,
	"alert_trade_entry" boolean DEFAULT true NOT NULL,
	"alert_trade_exit" boolean DEFAULT true NOT NULL,
	"alert_drawdown" boolean DEFAULT true NOT NULL,
	"alert_cycle_summary" boolean DEFAULT true NOT NULL,
	"default_exchange" text,
	"updated_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"telegram_user_id" text NOT NULL,
	"telegram_username" text,
	"telegram_display_name" text,
	"telegram_init_data_hash" text,
	"role" text DEFAULT 'user' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"last_login" text,
	"invited_by" text,
	"notes" text,
	"created_at" text DEFAULT NOW() NOT NULL,
	"updated_at" text DEFAULT NOW() NOT NULL,
	CONSTRAINT "users_telegram_user_id_unique" UNIQUE("telegram_user_id")
);
--> statement-breakpoint
CREATE TABLE "position_state_log" (
	"id" text PRIMARY KEY NOT NULL,
	"position_id" text NOT NULL,
	"user_id" text NOT NULL,
	"from_state" text NOT NULL,
	"to_state" text NOT NULL,
	"trigger_reason" text NOT NULL,
	"price_at_transition" numeric(18, 8) NOT NULL,
	"pnl_at_transition" numeric(8, 4) DEFAULT '0' NOT NULL,
	"unrealized_pnl_usdt" numeric(12, 2),
	"stop_loss_at_transition" numeric(18, 8),
	"market_price_source" text,
	"created_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "positions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"exchange" text NOT NULL,
	"prediction_id" text NOT NULL,
	"symbol" text NOT NULL,
	"side" text NOT NULL,
	"size" numeric(18, 8) NOT NULL,
	"entry_price" numeric(18, 8) NOT NULL,
	"leverage" numeric(5, 2) DEFAULT '1' NOT NULL,
	"stop_loss" numeric(18, 8),
	"take_profit" numeric(18, 8),
	"state" text DEFAULT 'NEW' NOT NULL,
	"peak_price" numeric(18, 8),
	"unrealized_pnl_pct" numeric(8, 4) DEFAULT '0' NOT NULL,
	"peak_pnl_pct" numeric(8, 4) DEFAULT '0' NOT NULL,
	"drawdown_from_peak" numeric(8, 4) DEFAULT '0' NOT NULL,
	"breakeven_set" boolean DEFAULT false NOT NULL,
	"time_in_position_min" integer DEFAULT 0 NOT NULL,
	"exchange_position_id" text,
	"fill_latency_ms" integer,
	"slippage_pct" numeric(8, 4),
	"created_at" text DEFAULT NOW() NOT NULL,
	"updated_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "predictions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"exchange" text NOT NULL,
	"cycle_number" integer NOT NULL,
	"symbol" text NOT NULL,
	"direction" text NOT NULL,
	"confidence" numeric(5, 4) NOT NULL,
	"entry_zone_high" numeric(18, 8) NOT NULL,
	"entry_zone_low" numeric(18, 8) NOT NULL,
	"invalidation_level" numeric(18, 8) NOT NULL,
	"target_price" numeric(18, 8) NOT NULL,
	"thesis_ttl_minutes" integer DEFAULT 60 NOT NULL,
	"reasoning" text,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"skip_reason" text,
	"created_at" text DEFAULT NOW() NOT NULL,
	"expires_at" text
);
--> statement-breakpoint
CREATE TABLE "trade_details" (
	"id" text PRIMARY KEY NOT NULL,
	"trade_id" text,
	"position_id" text,
	"user_id" text NOT NULL,
	"action_type" text NOT NULL,
	"action_detail" jsonb,
	"executed_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trades" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"exchange" text NOT NULL,
	"position_id" text NOT NULL,
	"prediction_id" text,
	"symbol" text NOT NULL,
	"side" text NOT NULL,
	"entry_price" numeric(18, 8) NOT NULL,
	"expected_entry_price" numeric(18, 8),
	"exit_price" numeric(18, 8) NOT NULL,
	"sl_price" numeric(18, 8) NOT NULL,
	"final_sl_price" numeric(18, 8),
	"take_profit" numeric(18, 8),
	"size" numeric(18, 8) NOT NULL,
	"closed_size" numeric(18, 8) NOT NULL,
	"leverage" numeric(5, 2) NOT NULL,
	"pnl_usdt" numeric(12, 2) NOT NULL,
	"pnl_pct" numeric(8, 4) NOT NULL,
	"raw_pnl_pct" numeric(8, 4) NOT NULL,
	"entry_fee_usdt" numeric(8, 4) DEFAULT '0' NOT NULL,
	"exit_fee_usdt" numeric(8, 4) DEFAULT '0' NOT NULL,
	"total_funding_usdt" numeric(12, 4) DEFAULT '0' NOT NULL,
	"total_fees_usdt" numeric(12, 4) DEFAULT '0' NOT NULL,
	"net_pnl_usdt" numeric(12, 2) NOT NULL,
	"exit_reason" text NOT NULL,
	"is_partial" boolean DEFAULT false NOT NULL,
	"parent_trade_id" text,
	"scale_out_count" integer DEFAULT 0 NOT NULL,
	"scale_out_total_pnl_usdt" numeric(12, 2),
	"duration_minutes" integer NOT NULL,
	"peak_pnl_pct" numeric(8, 4) NOT NULL,
	"max_drawdown_pct" numeric(8, 4) NOT NULL,
	"gate_score_at_entry" numeric(5, 2),
	"funding_rate_at_entry" numeric(8, 6),
	"mfr_score_at_entry" numeric(5, 4),
	"mfr_label_at_entry" text,
	"market_direction_at_entry" text,
	"volume_ratio_at_entry" numeric(6, 2),
	"rsi_at_entry" numeric(5, 2),
	"signal_type_at_entry" text,
	"slippage_usdt" numeric(8, 4),
	"fill_latency_ms" integer,
	"created_at" text DEFAULT NOW() NOT NULL,
	"closed_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "global_market_context" (
	"id" text PRIMARY KEY NOT NULL,
	"fear_greed_value" integer NOT NULL,
	"fear_greed_label" text NOT NULL,
	"btc_price" numeric(18, 8) NOT NULL,
	"btc_change_4h_pct" numeric(8, 4) DEFAULT '0' NOT NULL,
	"btc_change_24h_pct" numeric(8, 4) DEFAULT '0' NOT NULL,
	"btc_dominance_pct" numeric(5, 2),
	"total_market_cap_usd" numeric(18, 2),
	"fetched_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "market_data_cache" (
	"id" text PRIMARY KEY NOT NULL,
	"exchange" text NOT NULL,
	"symbol" text NOT NULL,
	"timeframe" text DEFAULT '15m',
	"data_type" text NOT NULL,
	"data" jsonb NOT NULL,
	"fetched_at" text DEFAULT NOW() NOT NULL,
	"ttl_seconds" integer DEFAULT 600 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sr_levels" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"exchange" text NOT NULL,
	"symbol" text NOT NULL,
	"type" text NOT NULL,
	"price" numeric(18, 8) NOT NULL,
	"strength" integer NOT NULL,
	"timeframe" text DEFAULT '1h' NOT NULL,
	"last_tested_at" text,
	"updated_at" text DEFAULT NOW() NOT NULL,
	CONSTRAINT "sr_levels_user_id_exchange_symbol_type_price_unique" UNIQUE("user_id","exchange","symbol","type","price")
);
--> statement-breakpoint
CREATE TABLE "symbol_cooldowns" (
	"user_id" text NOT NULL,
	"exchange" text NOT NULL,
	"symbol" text NOT NULL,
	"cancel_streak" integer DEFAULT 0 NOT NULL,
	"cooldown_until" text,
	"last_cancelled" text,
	"updated_at" text DEFAULT NOW() NOT NULL,
	CONSTRAINT "symbol_cooldowns_user_id_exchange_symbol_unique" UNIQUE("user_id","exchange","symbol")
);
--> statement-breakpoint
CREATE TABLE "distilled_rules" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"exchange" text NOT NULL,
	"symbol" text,
	"rule_tag" text NOT NULL,
	"conditions" jsonb NOT NULL,
	"condition_desc" text,
	"lesson" text NOT NULL,
	"action" text NOT NULL,
	"confidence" numeric(5, 4) DEFAULT '0' NOT NULL,
	"source_trade_count" integer DEFAULT 1 NOT NULL,
	"win_rate_after" numeric(5, 4),
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" text DEFAULT NOW() NOT NULL,
	"updated_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pattern_stats" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"exchange" text NOT NULL,
	"pattern_id" text NOT NULL,
	"symbol" text,
	"direction" text,
	"occurrences" integer DEFAULT 0 NOT NULL,
	"wins" integer DEFAULT 0 NOT NULL,
	"losses" integer DEFAULT 0 NOT NULL,
	"win_rate" numeric(5, 4) DEFAULT '0' NOT NULL,
	"avg_pnl" numeric(8, 4) DEFAULT '0' NOT NULL,
	"last_seen" text,
	"is_active" boolean DEFAULT false NOT NULL,
	"updated_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "symbol_profiles" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"exchange" text NOT NULL,
	"symbol" text NOT NULL,
	"display_name" text,
	"volatility_tier" text DEFAULT 'MEDIUM' NOT NULL,
	"long_win_rate" numeric(5, 4) DEFAULT '50' NOT NULL,
	"short_win_rate" numeric(5, 4) DEFAULT '50' NOT NULL,
	"total_trades" integer DEFAULT 0 NOT NULL,
	"total_wins" integer DEFAULT 0 NOT NULL,
	"total_losses" integer DEFAULT 0 NOT NULL,
	"total_pnl_usdt" numeric(12, 2) DEFAULT '0' NOT NULL,
	"last_trade_at" text,
	"updated_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trade_insights" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"trade_id" text NOT NULL,
	"symbol" text NOT NULL,
	"side" text,
	"outcome" text NOT NULL,
	"pnl_pct" numeric(8, 4),
	"market_condition" jsonb,
	"key_indicators" jsonb,
	"lesson" text NOT NULL,
	"confidence" numeric(5, 4),
	"created_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "balance_snapshots" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"exchange" text,
	"total_balance_usdt" numeric(12, 2) NOT NULL,
	"available_usdt" numeric(12, 2) NOT NULL,
	"unrealized_pnl_usdt" numeric(12, 2) DEFAULT '0' NOT NULL,
	"peak_balance_usdt" numeric(12, 2) DEFAULT '0' NOT NULL,
	"drawdown_from_peak_pct" numeric(8, 4) DEFAULT '0' NOT NULL,
	"snapshot_type" text DEFAULT 'cycle' NOT NULL,
	"created_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "exchange_balances" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"exchange" text NOT NULL,
	"asset" text NOT NULL,
	"free" numeric(18, 8) DEFAULT '0' NOT NULL,
	"locked" numeric(18, 8) DEFAULT '0' NOT NULL,
	"total" numeric(18, 8) DEFAULT '0' NOT NULL,
	"fetched_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text,
	"old_value" jsonb,
	"new_value" jsonb,
	"source" text DEFAULT 'system' NOT NULL,
	"ip_address" text,
	"created_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cycle_summaries" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"exchange" text NOT NULL,
	"cycle_number" integer NOT NULL,
	"symbols_evaluated" integer DEFAULT 0 NOT NULL,
	"symbols_qualified" integer DEFAULT 0 NOT NULL,
	"predictions_created" integer DEFAULT 0 NOT NULL,
	"entries_executed" integer DEFAULT 0 NOT NULL,
	"positions_managed" integer DEFAULT 0 NOT NULL,
	"cycle_duration_seconds" integer,
	"config_version" integer,
	"llm_calls" integer DEFAULT 0 NOT NULL,
	"llm_cost_usd" numeric(8, 4) DEFAULT '0' NOT NULL,
	"error" text,
	"started_at" text DEFAULT NOW() NOT NULL,
	"completed_at" text
);
--> statement-breakpoint
CREATE TABLE "exchange_health" (
	"exchange" text PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'healthy' NOT NULL,
	"last_check_at" text,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"rate_limit_remaining" integer,
	"rate_limit_reset_at" text,
	"error_message" text,
	"last_successful_call" text,
	"updated_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "income_records" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"exchange" text NOT NULL,
	"income_type" text NOT NULL,
	"symbol" text,
	"income" numeric(12, 4) NOT NULL,
	"asset" text DEFAULT 'USDT' NOT NULL,
	"trade_id" text,
	"timestamp" text NOT NULL,
	"synced_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "llm_usage_logs" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text,
	"cycle_number" integer,
	"model" text NOT NULL,
	"provider" text NOT NULL,
	"prompt_tokens" integer DEFAULT 0 NOT NULL,
	"completion_tokens" integer DEFAULT 0 NOT NULL,
	"latency_ms" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(8, 4) DEFAULT '0' NOT NULL,
	"success" boolean DEFAULT true NOT NULL,
	"error" text,
	"created_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "proxies" (
	"id" text PRIMARY KEY NOT NULL,
	"url" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"health_check_at" text,
	"assigned_users" integer DEFAULT 0 NOT NULL,
	"max_users" integer DEFAULT 10 NOT NULL,
	"region" text,
	"created_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" text NOT NULL,
	"created_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_logs_archive" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text,
	"old_value" jsonb,
	"new_value" jsonb,
	"source" text DEFAULT 'system' NOT NULL,
	"ip_address" text,
	"created_at" text DEFAULT NOW() NOT NULL,
	"archived_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cycle_summaries_archive" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"exchange" text NOT NULL,
	"cycle_number" integer NOT NULL,
	"symbols_evaluated" integer DEFAULT 0 NOT NULL,
	"symbols_qualified" integer DEFAULT 0 NOT NULL,
	"predictions_created" integer DEFAULT 0 NOT NULL,
	"entries_executed" integer DEFAULT 0 NOT NULL,
	"positions_managed" integer DEFAULT 0 NOT NULL,
	"cycle_duration_seconds" integer,
	"config_version" integer,
	"llm_calls" integer DEFAULT 0 NOT NULL,
	"llm_cost_usd" numeric(8, 4) DEFAULT '0' NOT NULL,
	"error" text,
	"started_at" text DEFAULT NOW() NOT NULL,
	"completed_at" text,
	"archived_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "llm_usage_archive" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text,
	"cycle_number" integer,
	"model" text NOT NULL,
	"provider" text NOT NULL,
	"prompt_tokens" integer DEFAULT 0 NOT NULL,
	"completion_tokens" integer DEFAULT 0 NOT NULL,
	"latency_ms" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(8, 4) DEFAULT '0' NOT NULL,
	"success" boolean DEFAULT true NOT NULL,
	"error" text,
	"created_at" text DEFAULT NOW() NOT NULL,
	"archived_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "market_data_archive" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text,
	"exchange" text,
	"total_balance_usdt" numeric(12, 2),
	"available_usdt" numeric(12, 2),
	"unrealized_pnl_usdt" numeric(12, 2) DEFAULT '0',
	"peak_balance_usdt" numeric(12, 2) DEFAULT '0',
	"drawdown_from_peak_pct" numeric(8, 4) DEFAULT '0',
	"snapshot_type" text,
	"created_at" text DEFAULT NOW() NOT NULL,
	"archived_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "position_state_log_archive" (
	"id" text PRIMARY KEY NOT NULL,
	"position_id" text NOT NULL,
	"user_id" text NOT NULL,
	"from_state" text NOT NULL,
	"to_state" text NOT NULL,
	"trigger_reason" text NOT NULL,
	"price_at_transition" numeric(18, 8) NOT NULL,
	"pnl_at_transition" numeric(8, 4) DEFAULT '0' NOT NULL,
	"unrealized_pnl_usdt" numeric(12, 2),
	"stop_loss_at_transition" numeric(18, 8),
	"market_price_source" text,
	"created_at" text DEFAULT NOW() NOT NULL,
	"archived_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "predictions_archive" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"exchange" text NOT NULL,
	"cycle_number" integer NOT NULL,
	"symbol" text NOT NULL,
	"direction" text NOT NULL,
	"confidence" numeric(5, 4) NOT NULL,
	"entry_zone_high" numeric(18, 8) NOT NULL,
	"entry_zone_low" numeric(18, 8) NOT NULL,
	"invalidation_level" numeric(18, 8) NOT NULL,
	"target_price" numeric(18, 8) NOT NULL,
	"thesis_ttl_minutes" integer DEFAULT 60 NOT NULL,
	"reasoning" text,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"skip_reason" text,
	"created_at" text DEFAULT NOW() NOT NULL,
	"expires_at" text,
	"archived_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trade_details_archive" (
	"id" text PRIMARY KEY NOT NULL,
	"trade_id" text,
	"position_id" text,
	"user_id" text NOT NULL,
	"action_type" text NOT NULL,
	"action_detail" jsonb,
	"executed_at" text DEFAULT NOW() NOT NULL,
	"archived_at" text DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user_configs" ADD CONSTRAINT "user_configs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_exchanges" ADD CONSTRAINT "user_exchanges_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_preferences" ADD CONSTRAINT "user_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_state_log" ADD CONSTRAINT "position_state_log_position_id_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."positions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_state_log" ADD CONSTRAINT "position_state_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "positions" ADD CONSTRAINT "positions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "positions" ADD CONSTRAINT "positions_prediction_id_predictions_id_fk" FOREIGN KEY ("prediction_id") REFERENCES "public"."predictions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_details" ADD CONSTRAINT "trade_details_trade_id_trades_id_fk" FOREIGN KEY ("trade_id") REFERENCES "public"."trades"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_details" ADD CONSTRAINT "trade_details_position_id_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."positions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_details" ADD CONSTRAINT "trade_details_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trades" ADD CONSTRAINT "trades_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trades" ADD CONSTRAINT "trades_position_id_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."positions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trades" ADD CONSTRAINT "trades_prediction_id_predictions_id_fk" FOREIGN KEY ("prediction_id") REFERENCES "public"."predictions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sr_levels" ADD CONSTRAINT "sr_levels_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "symbol_cooldowns" ADD CONSTRAINT "symbol_cooldowns_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "distilled_rules" ADD CONSTRAINT "distilled_rules_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pattern_stats" ADD CONSTRAINT "pattern_stats_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "symbol_profiles" ADD CONSTRAINT "symbol_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_insights" ADD CONSTRAINT "trade_insights_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_insights" ADD CONSTRAINT "trade_insights_trade_id_trades_id_fk" FOREIGN KEY ("trade_id") REFERENCES "public"."trades"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balance_snapshots" ADD CONSTRAINT "balance_snapshots_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exchange_balances" ADD CONSTRAINT "exchange_balances_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cycle_summaries" ADD CONSTRAINT "cycle_summaries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_records" ADD CONSTRAINT "income_records_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_records" ADD CONSTRAINT "income_records_trade_id_trades_id_fk" FOREIGN KEY ("trade_id") REFERENCES "public"."trades"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "llm_usage_logs" ADD CONSTRAINT "llm_usage_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ue_user_exchange" ON "user_exchanges" USING btree ("user_id","exchange");--> statement-breakpoint
CREATE UNIQUE INDEX "eb_user_exchange_asset" ON "exchange_balances" USING btree ("user_id","exchange","asset");