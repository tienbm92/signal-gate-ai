import { sql } from 'drizzle-orm';
import { pgTable, text, integer, decimal, boolean, jsonb } from 'drizzle-orm/pg-core';
import { users } from './users';

// Order matters: predictions → positions → trades → tradeDetails

export const predictions = pgTable('predictions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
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
  edgeRetention: decimal('edge_retention', { precision: 8, scale: 4 }),
  /** Gate score from scanner — used by entry worker for trade logging (Phase 2 fix) */
  gateScore: decimal('gate_score', { precision: 5, scale: 2 }),
  createdAt: text('created_at').notNull().default(sql`NOW()`),
  expiresAt: text('expires_at'),
});

export const positions = pgTable('positions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  exchange: text('exchange').notNull(),
  predictionId: text('prediction_id').notNull().references(() => predictions.id),
  symbol: text('symbol').notNull(),
  side: text('side').notNull(),
  size: decimal('size', { precision: 18, scale: 8 }).notNull(),
  entryPrice: decimal('entry_price', { precision: 18, scale: 8 }).notNull(),
  leverage: decimal('leverage', { precision: 5, scale: 2 }).notNull().default('1'),
  stopLoss: decimal('stop_loss', { precision: 18, scale: 8 }),
  takeProfit: decimal('take_profit', { precision: 18, scale: 8 }),
  state: text('state').notNull().default('NEW'),
  peakPrice: decimal('peak_price', { precision: 18, scale: 8 }),
  unrealizedPnlPct: decimal('unrealized_pnl_pct', { precision: 8, scale: 4 }).notNull().default('0'),
  peakPnlPct: decimal('peak_pnl_pct', { precision: 8, scale: 4 }).notNull().default('0'),
  drawdownFromPeak: decimal('drawdown_from_peak', { precision: 8, scale: 4 }).notNull().default('0'),
  breakevenSet: boolean('breakeven_set').notNull().default(false),
  /** Phase 3 P2: True after profit protection triggers (scale out + move to BE) — prevents double-trigger */
  profitProtected: boolean('profit_protected').notNull().default(false),
  /** Track number of scale-outs — after 1, force close remainder instead of repeated scale-outs */
  scaleOutCount: integer('scale_out_count').notNull().default(0),
  timeInPositionMin: integer('time_in_position_min').notNull().default(0),
  exchangePositionId: text('exchange_position_id'),
  fillLatencyMs: integer('fill_latency_ms'),
  slippagePct: decimal('slippage_pct', { precision: 8, scale: 4 }),
  createdAt: text('created_at').notNull().default(sql`NOW()`),
  updatedAt: text('updated_at').notNull().default(sql`NOW()`),
  thesisJson: text('thesis_json'),
  /** Gate score (0-10) at entry time — drives score-driven exit thresholds.
   *  Source: docs/plans/score-driven-exits.md
   */
  gateScoreAtEntry: decimal('gate_score_at_entry', { precision: 5, scale: 2 }),
});

export const positionStateLog = pgTable('position_state_log', {
  id: text('id').primaryKey(),
  positionId: text('position_id').notNull().references(() => positions.id),
  userId: text('user_id').notNull().references(() => users.id),
  fromState: text('from_state').notNull(),
  toState: text('to_state').notNull(),
  triggerReason: text('trigger_reason').notNull(),
  priceAtTransition: decimal('price_at_transition', { precision: 18, scale: 8 }).notNull(),
  pnlAtTransition: decimal('pnl_at_transition', { precision: 8, scale: 4 }).notNull().default('0'),
  unrealizedPnlUsdt: decimal('unrealized_pnl_usdt', { precision: 12, scale: 2 }),
  stopLossAtTransition: decimal('stop_loss_at_transition', { precision: 18, scale: 8 }),
  marketPriceSource: text('market_price_source'),
  createdAt: text('created_at').notNull().default(sql`NOW()`),
});

// Self-referencing FK: trades.parentTradeId → trades.id
// We define the base table first, then add self-reference via migration
export const trades = pgTable('trades', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  exchange: text('exchange').notNull(),
  positionId: text('position_id').notNull().references(() => positions.id),
  predictionId: text('prediction_id').references(() => predictions.id),
  symbol: text('symbol').notNull(),
  side: text('side').notNull(),
  entryPrice: decimal('entry_price', { precision: 18, scale: 8 }).notNull(),
  expectedEntryPrice: decimal('expected_entry_price', { precision: 18, scale: 8 }),
  exitPrice: decimal('exit_price', { precision: 18, scale: 8 }).notNull(),
  slPrice: decimal('sl_price', { precision: 18, scale: 8 }).notNull(),
  finalSlPrice: decimal('final_sl_price', { precision: 18, scale: 8 }),
  takeProfit: decimal('take_profit', { precision: 18, scale: 8 }),
  size: decimal('size', { precision: 18, scale: 8 }).notNull(),
  closedSize: decimal('closed_size', { precision: 18, scale: 8 }).notNull(),
  leverage: decimal('leverage', { precision: 5, scale: 2 }).notNull(),
  pnlUsdt: decimal('pnl_usdt', { precision: 12, scale: 2 }).notNull(),
  pnlPct: decimal('pnl_pct', { precision: 8, scale: 4 }).notNull(),
  rawPnlPct: decimal('raw_pnl_pct', { precision: 8, scale: 4 }).notNull(),
  entryFeeUsdt: decimal('entry_fee_usdt', { precision: 8, scale: 4 }).notNull().default('0'),
  exitFeeUsdt: decimal('exit_fee_usdt', { precision: 8, scale: 4 }).notNull().default('0'),
  totalFundingUsdt: decimal('total_funding_usdt', { precision: 12, scale: 4 }).notNull().default('0'),
  totalFeesUsdt: decimal('total_fees_usdt', { precision: 12, scale: 4 }).notNull().default('0'),
  netPnlUsdt: decimal('net_pnl_usdt', { precision: 12, scale: 2 }).notNull(),
  exitReason: text('exit_reason').notNull(),
  isPartial: boolean('is_partial').notNull().default(false),
  parentTradeId: text('parent_trade_id'),
  scaleOutCount: integer('scale_out_count').notNull().default(0),
  scaleOutTotalPnlUsdt: decimal('scale_out_total_pnl_usdt', { precision: 12, scale: 2 }),
  durationMinutes: integer('duration_minutes').notNull(),
  peakPnlPct: decimal('peak_pnl_pct', { precision: 8, scale: 4 }).notNull(),
  maxDrawdownPct: decimal('max_drawdown_pct', { precision: 8, scale: 4 }).notNull(),
  gateScoreAtEntry: decimal('gate_score_at_entry', { precision: 5, scale: 2 }),
  fundingRateAtEntry: decimal('funding_rate_at_entry', { precision: 8, scale: 6 }),
  mfrScoreAtEntry: decimal('mfr_score_at_entry', { precision: 5, scale: 4 }),
  mfrLabelAtEntry: text('mfr_label_at_entry'),
  marketDirectionAtEntry: text('market_direction_at_entry'),
  volumeRatioAtEntry: decimal('volume_ratio_at_entry', { precision: 6, scale: 2 }),
  rsiAtEntry: decimal('rsi_at_entry', { precision: 5, scale: 2 }),
  signalTypeAtEntry: text('signal_type_at_entry'),
  slippageUsdt: decimal('slippage_usdt', { precision: 8, scale: 4 }),
  fillLatencyMs: integer('fill_latency_ms'),
  isRecovered: boolean('is_recovered').notNull().default(false),
  createdAt: text('created_at').notNull().default(sql`NOW()`),
  closedAt: text('closed_at').notNull(),
});

export const tradeDetails = pgTable('trade_details', {
  id: text('id').primaryKey(),
  tradeId: text('trade_id').references(() => trades.id),
  positionId: text('position_id').references(() => positions.id),
  userId: text('user_id').notNull().references(() => users.id),
  actionType: text('action_type').notNull(),
  actionDetail: jsonb('action_detail'),
  executedAt: text('executed_at').notNull().default(sql`NOW()`),
});
