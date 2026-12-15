/**
 * Decision Audits Schema
 *
 * Stores structured decision trail for every symbol through the full pipeline.
 * Migration: 038-add-decision-audits.sql
 */

import { pgTable, text, bigint, real, boolean, index } from 'drizzle-orm/pg-core';

export const decisionAudits = pgTable(
  'decision_audits',
  {
    id: text('id').primaryKey(),
    symbol: text('symbol').notNull(),
    cycleId: bigint('cycle_id', { mode: 'number' }).notNull(),
    userId: text('user_id').notNull(),
    exchange: text('exchange').notNull(),
    timestamp: text('timestamp').notNull(),

    // Queryable summaries
    gateScore: real('gate_score'),
    gatePassed: boolean('gate_passed'),
    signalType: text('signal_type'),
    alignment: text('alignment'),
    decisionConfidence: real('decision_confidence'),
    entryScore: real('entry_score'),
    entryPassed: boolean('entry_passed'),
    edgeComputed: real('edge_computed'),
    edgeDecision: text('edge_decision'),
    finalEnter: boolean('final_enter'),
    finalDirection: text('final_direction'),

    // Full JSON
    auditJson: text('audit_json').notNull(),

    createdAt: text('created_at').default('now()'),
  },
  (table) => [
    index('idx_decision_audits_symbol').on(table.symbol),
    index('idx_decision_audits_cycle').on(table.cycleId),
    index('idx_decision_audits_timestamp').on(table.timestamp),
    index('idx_decision_audits_enter').on(table.finalEnter),
    index('idx_decision_audits_symbol_cycle').on(table.symbol, table.cycleId),
  ]
);
