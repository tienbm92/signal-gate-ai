import { sql } from 'drizzle-orm';
import { pgTable, text, integer, decimal, jsonb, timestamp, unique, index } from 'drizzle-orm/pg-core';
import { users } from './users';

export const marketDataCache = pgTable('market_data_cache', {
  id: text('id').primaryKey().default(sql`gen_random_uuid()`),
  symbol: text('symbol').notNull(),
  dataType: text('data_type').notNull(),        // 'ohlcv_1m', 'open_interest', 'funding'
  candleTime: timestamp('candle_time', { withTimezone: true }),  // NULL cho non-time-series
  data: jsonb('data').notNull(),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().default(sql`NOW()`),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`NOW()`),
}, (t) => ({
  uniqueKey: unique().on(t.symbol, t.dataType, t.candleTime),
  lookupIdx: index('idx_market_data_lookup').on(t.symbol, t.dataType, t.candleTime),
}));

export const globalMarketContext = pgTable('global_market_context', {
  id: text('id').primaryKey(),
  fearGreedValue: integer('fear_greed_value').notNull(),
  fearGreedLabel: text('fear_greed_label').notNull(),
  btcPrice: decimal('btc_price', { precision: 18, scale: 8 }).notNull(),
  btcChange4hPct: decimal('btc_change_4h_pct', { precision: 8, scale: 4 }).notNull().default('0'),
  btcChange24hPct: decimal('btc_change_24h_pct', { precision: 8, scale: 4 }).notNull().default('0'),
  btcDominancePct: decimal('btc_dominance_pct', { precision: 5, scale: 2 }),
  totalMarketCapUsd: decimal('total_market_cap_usd', { precision: 18, scale: 2 }),
  fetchedAt: text('fetched_at').notNull().default(sql`NOW()`),
});

export const srLevels = pgTable('sr_levels', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  exchange: text('exchange').notNull(),
  symbol: text('symbol').notNull(),
  type: text('type').notNull(),
  price: decimal('price', { precision: 18, scale: 8 }).notNull(),
  strength: integer('strength').notNull(),
  timeframe: text('timeframe').notNull().default('1h'),
  lastTestedAt: text('last_tested_at'),
  updatedAt: text('updated_at').notNull().default(sql`NOW()`),
}, (t) => ({
  uniqueUserExchangeTypePrice: unique().on(t.userId, t.exchange, t.symbol, t.type, t.price),
}));

export const symbolCooldowns = pgTable('symbol_cooldowns', {
  userId: text('user_id').notNull().references(() => users.id),
  exchange: text('exchange').notNull(),
  symbol: text('symbol').notNull(),
  cancelStreak: integer('cancel_streak').notNull().default(0),
  cooldownUntil: text('cooldown_until'),
  lastCancelled: text('last_cancelled'),
  cooldownType: text('cooldown_type'),
  updatedAt: text('updated_at').notNull().default(sql`NOW()`),
}, (t) => ({
  pk: unique().on(t.userId, t.exchange, t.symbol),
}));
