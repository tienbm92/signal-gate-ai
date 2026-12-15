import { sql } from 'drizzle-orm';
import { pgTable, text, integer, decimal, uniqueIndex } from 'drizzle-orm/pg-core';
import { users } from './users';

export const balanceSnapshots = pgTable('balance_snapshots', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  exchange: text('exchange'),
  totalBalanceUsdt: decimal('total_balance_usdt', { precision: 12, scale: 2 }).notNull(),
  availableUsdt: decimal('available_usdt', { precision: 12, scale: 2 }).notNull(),
  unrealizedPnlUsdt: decimal('unrealized_pnl_usdt', { precision: 12, scale: 2 }).notNull().default('0'),
  peakBalanceUsdt: decimal('peak_balance_usdt', { precision: 12, scale: 2 }).notNull().default('0'),
  drawdownFromPeakPct: decimal('drawdown_from_peak_pct', { precision: 8, scale: 4 }).notNull().default('0'),
  snapshotType: text('snapshot_type').notNull().default('cycle'),
  createdAt: text('created_at').notNull().default(sql`NOW()`),
});

export const exchangeBalances = pgTable('exchange_balances', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  exchange: text('exchange').notNull(),
  asset: text('asset').notNull(),
  free: decimal('free', { precision: 18, scale: 8 }).notNull().default('0'),
  locked: decimal('locked', { precision: 18, scale: 8 }).notNull().default('0'),
  total: decimal('total', { precision: 18, scale: 8 }).notNull().default('0'),
  fetchedAt: text('fetched_at').notNull().default(sql`NOW()`),
}, (t) => ({
  uniqueUserExchangeAsset: uniqueIndex('eb_user_exchange_asset').on(t.userId, t.exchange, t.asset),
}));
