import { sql } from 'drizzle-orm';
import { pgTable, text, integer, jsonb, boolean, uniqueIndex } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  telegramUserId: text('telegram_user_id').notNull().unique(),
  telegramUsername: text('telegram_username'),
  telegramDisplayName: text('telegram_display_name'),
  telegramInitDataHash: text('telegram_init_data_hash'),
  role: text('role').notNull().default('user'),
  status: text('status').notNull().default('pending'),
  lastLogin: text('last_login'),
  invitedBy: text('invited_by').references(() => users.id),
  notes: text('notes'),
  createdAt: text('created_at').notNull().default(sql`NOW()`),
  updatedAt: text('updated_at').notNull().default(sql`NOW()`),
});

export const userExchanges = pgTable('user_exchanges', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  exchange: text('exchange').notNull(),
  apiKeyEncrypted: text('api_key_encrypted').notNull(),
  apiSecretEncrypted: text('api_secret_encrypted').notNull(),
  proxyId: text('proxy_id'),
  enabled: boolean('enabled').notNull().default(true),
  leverage: integer('leverage').notNull().default(5),
  maxPositionSizeUsd: text('max_position_size_usd').notNull().default('1000'),
  currentCycle: integer('current_cycle').notNull().default(0),
  createdAt: text('created_at').notNull().default(sql`NOW()`),
}, (t) => ({
  uniqueUserExchange: uniqueIndex('ue_user_exchange').on(t.userId, t.exchange),
}));

export const userConfigs = pgTable('user_configs', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  exchange: text('exchange').notNull(),
  version: integer('version').notNull(),
  config: jsonb('config').notNull(),
  strategyPreset: text('strategy_preset').notNull().default('balanced'),
  appliedAtCycle: integer('applied_at_cycle'),
  changedBy: text('changed_by').notNull(),
  changeReason: text('change_reason'),
  createdAt: text('created_at').notNull().default(sql`NOW()`),
});

export const userPreferences = pgTable('user_preferences', {
  userId: text('user_id').primaryKey().references(() => users.id),
  timezone: text('timezone').notNull().default('UTC'),
  language: text('language').notNull().default('vi'),
  notificationTelegram: boolean('notification_telegram').notNull().default(true),
  notificationDiscord: boolean('notification_discord').notNull().default(false),
  alertTradeEntry: boolean('alert_trade_entry').notNull().default(true),
  alertTradeExit: boolean('alert_trade_exit').notNull().default(true),
  alertDrawdown: boolean('alert_drawdown').notNull().default(true),
  alertCycleSummary: boolean('alert_cycle_summary').notNull().default(true),
  defaultExchange: text('default_exchange'),
  updatedAt: text('updated_at').notNull().default(sql`NOW()`),
});

// Late binding: add FK reference for proxyId (proxies is in infra.ts, would be circular)
// We handle this via migration rather than Drizzle reference
