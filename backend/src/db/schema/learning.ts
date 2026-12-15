import { sql } from 'drizzle-orm';
import { pgTable, text, integer, decimal, boolean, jsonb } from 'drizzle-orm/pg-core';
import { users } from './users';
import { trades } from './trading';

export const tradeInsights = pgTable('trade_insights', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  tradeId: text('trade_id').references(() => trades.id).default(sql`NULL`),
  symbol: text('symbol').notNull(),
  side: text('side'),
  outcome: text('outcome').notNull(),
  pnlPct: decimal('pnl_pct', { precision: 8, scale: 4 }),
  marketCondition: jsonb('market_condition'),
  keyIndicators: jsonb('key_indicators'),
  lesson: text('lesson').notNull(),
  confidence: decimal('confidence', { precision: 5, scale: 4 }),
  createdAt: text('created_at').notNull().default(sql`NOW()`),
});

export const distilledRules = pgTable('distilled_rules', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  exchange: text('exchange').notNull(),
  symbol: text('symbol'),
  ruleTag: text('rule_tag').notNull(),
  conditions: jsonb('conditions').notNull(),
  conditionDesc: text('condition_desc'),
  lesson: text('lesson').notNull(),
  action: text('action').notNull(),
  confidence: decimal('confidence', { precision: 5, scale: 4 }).notNull().default('0'),
  sourceTradeCount: integer('source_trade_count').notNull().default(1),
  winRateAfter: decimal('win_rate_after', { precision: 5, scale: 4 }),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: text('created_at').notNull().default(sql`NOW()`),
  updatedAt: text('updated_at').notNull().default(sql`NOW()`),
});

export const patternStats = pgTable('pattern_stats', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  exchange: text('exchange').notNull(),
  patternId: text('pattern_id').notNull(),
  symbol: text('symbol'),
  direction: text('direction'),
  occurrences: integer('occurrences').notNull().default(0),
  wins: integer('wins').notNull().default(0),
  losses: integer('losses').notNull().default(0),
  winRate: decimal('win_rate', { precision: 5, scale: 4 }).notNull().default('0'),
  avgPnl: decimal('avg_pnl', { precision: 8, scale: 4 }).notNull().default('0'),
  lastSeen: text('last_seen'),
  isActive: boolean('is_active').notNull().default(false),
  updatedAt: text('updated_at').notNull().default(sql`NOW()`),
});

export const symbolProfiles = pgTable('symbol_profiles', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  exchange: text('exchange').notNull(),
  symbol: text('symbol').notNull(),
  displayName: text('display_name'),
  volatilityTier: text('volatility_tier').notNull().default('MEDIUM'),
  longWinRate: decimal('long_win_rate', { precision: 5, scale: 4 }).notNull().default('50'),
  shortWinRate: decimal('short_win_rate', { precision: 5, scale: 4 }).notNull().default('50'),
  totalTrades: integer('total_trades').notNull().default(0),
  totalWins: integer('total_wins').notNull().default(0),
  totalLosses: integer('total_losses').notNull().default(0),
  totalPnlUsdt: decimal('total_pnl_usdt', { precision: 12, scale: 2 }).notNull().default('0'),
  lastTradeAt: text('last_trade_at'),
  updatedAt: text('updated_at').notNull().default(sql`NOW()`),
});
