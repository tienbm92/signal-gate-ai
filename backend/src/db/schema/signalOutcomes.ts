import { sql } from 'drizzle-orm';
import { pgTable, text, integer, decimal, boolean, jsonb, index } from 'drizzle-orm/pg-core';
import { users } from './users';

/**
 * signal_outcomes — Signal context + outcome capture (L8)
 *
 * INSERT khi Decision Domain output prediction.
 * UPDATE outcome fields khi trade closed.
 * Archive sau 30 days.
 */
export const signalOutcomes = pgTable(
  'signal_outcomes',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id),
    exchange: text('exchange').notNull(),
    cycleNumber: integer('cycle_number').notNull(),
    symbol: text('symbol').notNull(),
    gateScore: decimal('gate_score', { precision: 4, scale: 2 }).notNull(),
    signalType: text('signal_type').notNull(),
    evidenceScores: jsonb('evidence_scores').notNull(),
    mfrLabel: text('mfr_label').notNull(),
    marketDirection: text('market_direction').notNull(),
    decisionDirection: text('decision_direction').notNull(),
    decisionConfidence: decimal('decision_confidence', { precision: 5, scale: 4 }).notNull(),
    // Outcome fields — filled khi trade closed
    entryPrice: decimal('entry_price', { precision: 18, scale: 8 }),
    exitPrice: decimal('exit_price', { precision: 18, scale: 8 }),
    closedPnlUsdt: decimal('closed_pnl_usdt', { precision: 12, scale: 2 }),
    closedPnlPct: decimal('closed_pnl_pct', { precision: 8, scale: 4 }),
    netPnlUsdt: decimal('net_pnl_usdt', { precision: 12, scale: 2 }),
    holdTimeMin: integer('hold_time_min'),
    exitReason: text('exit_reason'),
    peakPnlPct: decimal('peak_pnl_pct', { precision: 8, scale: 4 }),
    maxDrawdownPct: decimal('max_drawdown_pct', { precision: 8, scale: 4 }),
    wasWin: boolean('was_win'),
    // Timestamps
    createdAt: text('created_at').notNull().default(sql`NOW()`),
    closedAt: text('closed_at'),
  },
  (table) => [
    index('idx_signal_outcomes_user_exchange_created').on(table.userId, table.exchange, table.createdAt),
    index('idx_signal_outcomes_user_exchange_gate_score').on(table.userId, table.exchange, table.gateScore),
    index('idx_signal_outcomes_user_exchange_signal_type').on(table.userId, table.exchange, table.signalType),
    index('idx_signal_outcomes_user_exchange_mfr_label').on(table.userId, table.exchange, table.mfrLabel),
    index('idx_signal_outcomes_user_exchange_was_win').on(table.userId, table.exchange, table.wasWin),
    index('idx_signal_outcomes_user_exchange_symbol_cycle').on(table.userId, table.exchange, table.symbol, table.cycleNumber),
  ],
);
