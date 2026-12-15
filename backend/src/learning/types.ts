/**
 * L8 Outcome Tracking — Types & Interfaces
 *
 * Signal context capture + trade outcome fill for manual audit.
 * Evidence score keys match L3 evidence names.
 */

// ═══════════════════════════════════════════════════════════════
// Signal Context (captured at Decision Domain output)
// ═══════════════════════════════════════════════════════════════

/**
 * L3 evidence score keys — MUST match L3 evidence names.
 */
export interface EvidenceScores {
  rsi: number;
  macd: number;
  volume: number;
  sr_proximity: number;
  pattern: number;
  tf_alignment: number;
}

/**
 * Signal context captured when Decision Domain outputs a prediction.
 */
export interface ISignalContext {
  symbol: string;
  userId: string;
  exchange: string;
  cycleNumber: number;
  gateScore: number;         // L3 score 0-10
  signalType: string;        // OVERSOLD/OVERBOUGHT/VOLUME_SPIKE/BREAKOUT/NONE
  evidenceScores: EvidenceScores;
  mfrLabel: string;          // LOW/MODERATE/ELEVATED/HIGH
  marketDirection: string;   // BULLISH/BEARISH/NEUTRAL
  decisionDirection: string; // LONG/SHORT/SKIP
  decisionConfidence: number; // [0, 1]
  timestamp: string;         // ISO 8601
}

// ═══════════════════════════════════════════════════════════════
// Trade Outcome (filled when trade closed)
// ═══════════════════════════════════════════════════════════════

/**
 * Trade outcome data filled when position closes.
 */
export interface TradeOutcome {
  entryPrice: number;
  exitPrice: number;
  closedPnlUsdt: number;
  netPnlUsdt: number;
  holdTimeMin: number;
  exitReason: string;
  peakPnlPct: number;
  maxDrawdownPct: number;
  wasWin: boolean;
}

// ═══════════════════════════════════════════════════════════════
// Result Types
// ═══════════════════════════════════════════════════════════════

export type CaptureResult =
  | { ok: true; signalId: string }
  | { ok: false; error: { code: string; message: string } };

// ═══════════════════════════════════════════════════════════════
// Query Result Types
// ═══════════════════════════════════════════════════════════════

export interface ScoreBucket {
  scoreRange: string;     // e.g. "7.0-7.9"
  totalSignals: number;
  winCount: number;
  lossCount: number;
  winRate: number;
  avgNetPnl: number;
}

export interface ComponentPerf {
  component: string;
  regime: string;
  windowDays: number;
  totalSignals: number;
  winCount: number;
  lossCount: number;
  winRate: number;
  avgNetPnl: number;
  avgGateScore: number;
}

export interface SignalTypePerf {
  signalType: string;
  regime: string;
  windowDays: number;
  totalSignals: number;
  winCount: number;
  lossCount: number;
  winRate: number;
  avgNetPnl: number;
  avgGateScore: number;
}

export interface AuditReport {
  userId: string;
  exchange: string;
  generatedAt: string;
  totalSignals: number;
  totalClosed: number;
  overallWinRate: number;
  overallAvgNetPnl: number;
  scoreCalibration: ScoreBucket[];
  componentPerformance: ComponentPerf[];
  signalTypeEffectiveness: SignalTypePerf[];
}

// ═══════════════════════════════════════════════════════════════
// Repository Interfaces
// ═══════════════════════════════════════════════════════════════

/**
 * Repository for signal_outcomes table.
 */
export interface ISignalOutcomeRepository {
  insert(context: ISignalContext): Promise<string>;
  updateOutcome(signalId: string, outcome: TradeOutcome): Promise<boolean>;
  findByUserId(userId: string, exchange: string, options?: { windowDays?: number; limit?: number }): Promise<ISignalOutcomeRow[]>;
  findBySignalId(signalId: string, userId: string): Promise<ISignalOutcomeRow | undefined>;
  countByUserId(userId: string, exchange: string): Promise<number>;
}

/**
 * Raw row shape from signal_outcomes table.
 */
export interface ISignalOutcomeRow {
  id: string;
  userId: string;
  exchange: string;
  cycleNumber: number;
  symbol: string;
  gateScore: number;
  signalType: string;
  evidenceScores: EvidenceScores;
  mfrLabel: string;
  marketDirection: string;
  decisionDirection: string;
  decisionConfidence: number;
  entryPrice: number | null;
  exitPrice: number | null;
  closedPnlUsdt: number | null;
  closedPnlPct: number | null;
  netPnlUsdt: number | null;
  holdTimeMin: number | null;
  exitReason: string | null;
  peakPnlPct: number | null;
  maxDrawdownPct: number | null;
  wasWin: boolean | null;
  createdAt: string;
  closedAt: string | null;
}

/**
 * Repository for component_stats table.
 */
export interface IComponentStatsRepository {
  upsert(stats: IComponentStatsRow): Promise<void>;
  findByUserId(userId: string, exchange: string, options?: { component?: string; regime?: string; windowDays?: number }): Promise<IComponentStatsRow[]>;
  deleteByUserId(userId: string, exchange: string): Promise<void>;
}

/**
 * Raw row shape from component_stats table.
 */
export interface IComponentStatsRow {
  id: string;
  userId: string;
  exchange: string;
  component: string;
  regime: string;
  windowDays: number;
  totalSignals: number;
  winCount: number;
  lossCount: number;
  winRate: number;
  avgNetPnl: number;
  avgGateScore: number;
  updatedAt: string;
}

// ═══════════════════════════════════════════════════════════════
// Service Interface
// ═══════════════════════════════════════════════════════════════

/**
 * Outcome Tracker — pure data capture, no side effects, no LLM.
 */
export interface IOutcomeTracker {
  // Capture signal context (call from Decision Domain)
  captureSignalContext(context: ISignalContext): Promise<CaptureResult>;

  // Fill outcome (call from Position Domain)
  fillOutcome(signalId: string, outcome: TradeOutcome): Promise<CaptureResult>;

  // Roll-up stats (call from cron job or manual trigger)
  rebuildComponentStats(userId: string, exchange: string): Promise<void>;

  // Query for manual audit
  getScoreCalibration(userId: string, exchange: string, windowDays: number): Promise<ScoreBucket[]>;
  getComponentPerformance(userId: string, exchange: string, windowDays: number): Promise<ComponentPerf[]>;
  getSignalTypeEffectiveness(userId: string, exchange: string, windowDays: number): Promise<SignalTypePerf[]>;

  // Full audit report
  generateAuditReport(userId: string, exchange: string): Promise<AuditReport>;
}
