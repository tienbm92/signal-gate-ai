import { sql } from 'drizzle-orm';
import { pgTable, text, integer, decimal, boolean, jsonb } from 'drizzle-orm/pg-core';

// Archive tables: same schema as source + archived_at column
// These don't need FK constraints (data is already archived)

export const predictionsArchive = pgTable('predictions_archive', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  exchange: text('exchange').notNull(),
  cycleNumber: integer('cycle_number').notNull(),
  symbol: text('symbol').notNull(),
  direction: text('direction').notNull(),
  confidence: decimal('confidence', { precision: 5, scale: 4 }).notNull(),
  entryZoneHigh: decimal('entry_zone_high', { precision: 18, scale: 8 }).notNull(),
  entryZoneLow: decimal('entry_zone_low', { precision: 18, scale: 8 }).notNull(),
  invalidationLevel: decimal('invalidation_level', { precision: 18, scale: 8 }).notNull(),
  targetPrice: decimal('target_price', { precision: 18, scale: 8 }).notNull(),
  thesisTtlMinutes: integer('thesis_ttl_minutes').notNull().default(60),
  reasoning: text('reasoning'),
  status: text('status').notNull().default('PENDING'),
  skipReason: text('skip_reason'),
  createdAt: text('created_at').notNull().default(sql`NOW()`),
  expiresAt: text('expires_at'),
  archivedAt: text('archived_at').notNull().default(sql`NOW()`),
});

export const positionStateLogArchive = pgTable('position_state_log_archive', {
  id: text('id').primaryKey(),
  positionId: text('position_id').notNull(),
  userId: text('user_id').notNull(),
  fromState: text('from_state').notNull(),
  toState: text('to_state').notNull(),
  triggerReason: text('trigger_reason').notNull(),
  priceAtTransition: decimal('price_at_transition', { precision: 18, scale: 8 }).notNull(),
  pnlAtTransition: decimal('pnl_at_transition', { precision: 8, scale: 4 }).notNull().default('0'),
  unrealizedPnlUsdt: decimal('unrealized_pnl_usdt', { precision: 12, scale: 2 }),
  stopLossAtTransition: decimal('stop_loss_at_transition', { precision: 18, scale: 8 }),
  marketPriceSource: text('market_price_source'),
  createdAt: text('created_at').notNull().default(sql`NOW()`),
  archivedAt: text('archived_at').notNull().default(sql`NOW()`),
});

export const tradeDetailsArchive = pgTable('trade_details_archive', {
  id: text('id').primaryKey(),
  tradeId: text('trade_id'),
  positionId: text('position_id'),
  userId: text('user_id').notNull(),
  actionType: text('action_type').notNull(),
  actionDetail: jsonb('action_detail'),
  executedAt: text('executed_at').notNull().default(sql`NOW()`),
  archivedAt: text('archived_at').notNull().default(sql`NOW()`),
});

export const auditLogsArchive = pgTable('audit_logs_archive', {
  id: text('id').primaryKey(),
  userId: text('user_id'),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id'),
  oldValue: jsonb('old_value'),
  newValue: jsonb('new_value'),
  source: text('source').notNull().default('system'),
  ipAddress: text('ip_address'),
  createdAt: text('created_at').notNull().default(sql`NOW()`),
  archivedAt: text('archived_at').notNull().default(sql`NOW()`),
});

export const llmUsageArchive = pgTable('llm_usage_archive', {
  id: text('id').primaryKey(),
  userId: text('user_id'),
  cycleNumber: integer('cycle_number'),
  model: text('model').notNull(),
  provider: text('provider').notNull(),
  promptTokens: integer('prompt_tokens').notNull().default(0),
  completionTokens: integer('completion_tokens').notNull().default(0),
  latencyMs: integer('latency_ms').notNull().default(0),
  costUsd: decimal('cost_usd', { precision: 8, scale: 4 }).notNull().default('0'),
  success: boolean('success').notNull().default(true),
  error: text('error'),
  createdAt: text('created_at').notNull().default(sql`NOW()`),
  archivedAt: text('archived_at').notNull().default(sql`NOW()`),
});

export const cycleSummariesArchive = pgTable('cycle_summaries_archive', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  exchange: text('exchange').notNull(),
  cycleNumber: integer('cycle_number').notNull(),
  symbolsEvaluated: integer('symbols_evaluated').notNull().default(0),
  symbolsQualified: integer('symbols_qualified').notNull().default(0),
  predictionsCreated: integer('predictions_created').notNull().default(0),
  entriesExecuted: integer('entries_executed').notNull().default(0),
  positionsManaged: integer('positions_managed').notNull().default(0),
  cycleDurationSeconds: integer('cycle_duration_seconds'),
  configVersion: integer('config_version'),
  llmCalls: integer('llm_calls').notNull().default(0),
  llmCostUsd: decimal('llm_cost_usd', { precision: 8, scale: 4 }).notNull().default('0'),
  error: text('error'),
  startedAt: text('started_at').notNull().default(sql`NOW()`),
  completedAt: text('completed_at'),
  archivedAt: text('archived_at').notNull().default(sql`NOW()`),
});

export const marketDataArchive = pgTable('market_data_archive', {
  id: text('id').primaryKey(),
  userId: text('user_id'),
  exchange: text('exchange'),
  totalBalanceUsdt: decimal('total_balance_usdt', { precision: 12, scale: 2 }),
  availableUsdt: decimal('available_usdt', { precision: 12, scale: 2 }),
  unrealizedPnlUsdt: decimal('unrealized_pnl_usdt', { precision: 12, scale: 2 }).default('0'),
  peakBalanceUsdt: decimal('peak_balance_usdt', { precision: 12, scale: 2 }).default('0'),
  drawdownFromPeakPct: decimal('drawdown_from_peak_pct', { precision: 8, scale: 4 }).default('0'),
  snapshotType: text('snapshot_type'),
  createdAt: text('created_at').notNull().default(sql`NOW()`),
  archivedAt: text('archived_at').notNull().default(sql`NOW()`),
});
