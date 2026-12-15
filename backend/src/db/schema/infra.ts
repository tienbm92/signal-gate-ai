import { sql } from 'drizzle-orm';
import { pgTable, text, integer, decimal, boolean, jsonb } from 'drizzle-orm/pg-core';
import { users } from './users';
import { trades } from './trading';

export const proxies = pgTable('proxies', {
  id: text('id').primaryKey(),
  url: text('url').notNull(),
  status: text('status').notNull().default('active'),
  healthCheckAt: text('health_check_at'),
  assignedUsers: integer('assigned_users').notNull().default(0),
  maxUsers: integer('max_users').notNull().default(10),
  region: text('region'),
  createdAt: text('created_at').notNull().default(sql`NOW()`),
});

export const exchangeHealth = pgTable('exchange_health', {
  exchange: text('exchange').primaryKey(),
  status: text('status').notNull().default('healthy'),
  lastCheckAt: text('last_check_at'),
  consecutiveFailures: integer('consecutive_failures').notNull().default(0),
  rateLimitRemaining: integer('rate_limit_remaining'),
  rateLimitResetAt: text('rate_limit_reset_at'),
  errorMessage: text('error_message'),
  lastSuccessfulCall: text('last_successful_call'),
  updatedAt: text('updated_at').notNull().default(sql`NOW()`),
});

export const auditLogs = pgTable('audit_logs', {
  id: text('id').primaryKey(),
  userId: text('user_id').references(() => users.id),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id'),
  oldValue: jsonb('old_value'),
  newValue: jsonb('new_value'),
  source: text('source').notNull().default('system'),
  ipAddress: text('ip_address'),
  createdAt: text('created_at').notNull().default(sql`NOW()`),
});

export const authSessions = pgTable('auth_sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  tokenHash: text('token_hash').notNull(),
  expiresAt: text('expires_at').notNull(),
  createdAt: text('created_at').notNull().default(sql`NOW()`),
});

export const llmUsageLogs = pgTable('llm_usage_logs', {
  id: text('id').primaryKey(),
  userId: text('user_id').references(() => users.id),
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
});

export const cycleSummaries = pgTable('cycle_summaries', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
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
});

export const incomeRecords = pgTable('income_records', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  exchange: text('exchange').notNull(),
  incomeType: text('income_type').notNull(),
  symbol: text('symbol'),
  income: decimal('income', { precision: 12, scale: 4 }).notNull(),
  asset: text('asset').notNull().default('USDT'),
  tradeId: text('trade_id').references(() => trades.id),
  timestamp: text('timestamp').notNull(),
  syncedAt: text('synced_at').notNull().default(sql`NOW()`),
});
