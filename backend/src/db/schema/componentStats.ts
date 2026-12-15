import { sql } from 'drizzle-orm';
import { pgTable, text, integer, decimal } from 'drizzle-orm/pg-core';
import { users } from './users';

/**
 * component_stats — Roll-up cache cho component performance (L8)
 *
 * Rebuild mỗi 24h từ signal_outcomes.
 * 6 components x 3 regimes x 3 windows = 54 rows/user/exchange.
 */
export const componentStats = pgTable('component_stats', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  exchange: text('exchange').notNull(),
  component: text('component').notNull(),
  regime: text('regime').notNull(),
  windowDays: integer('window_days').notNull(),
  totalSignals: integer('total_signals').notNull().default(0),
  winCount: integer('win_count').notNull().default(0),
  lossCount: integer('loss_count').notNull().default(0),
  winRate: decimal('win_rate', { precision: 5, scale: 4 }).notNull().default('0'),
  avgNetPnl: decimal('avg_net_pnl', { precision: 10, scale: 4 }).notNull().default('0'),
  avgGateScore: decimal('avg_gate_score', { precision: 5, scale: 2 }).notNull().default('0'),
  updatedAt: text('updated_at').notNull().default(sql`NOW()`),
});
