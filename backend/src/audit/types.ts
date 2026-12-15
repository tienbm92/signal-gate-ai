/**
 * Decision Audit System — Type Definitions
 *
 * Structured, replayable decision trail for every symbol through the full pipeline.
 * Each DecisionAuditRecord captures all 4 layers: Gate → Decision Tree → Entry → Edge.
 *
 * Schema version: 1
 */

// ─────────────────────────────────────────────────────────────────────────────
// LAYER 1: GATE SCORING
// ─────────────────────────────────────────────────────────────────────────────

export interface GateEvidenceBreakdown {
  type: string;       // 'rsi', 'adx', 'volume', 'triggers', 'btc_trend', 'fear_greed'
  rawValue: number;   // input value (e.g., RSI=28)
  score: number;      // contribution 0-10
  points: number;     // actual points added (score × weight)
}

export interface GateAuditData {
  rawScore: number;           // trước MFR adjustment
  mfrLabel: string;           // 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH'
  mfrAdjustment: number;      // số cộng thêm từ MFR
  finalScore: number;         // raw + mfrAdj
  threshold: number;          // minScore (≥7 floor)
  passed: boolean;
  signalType: string;         // 'OVERSOLD' | 'OVERBOUGHT' | 'VOLUME_SPIKE' | 'BREAKOUT' | 'NONE'
  marketDirectionBias: string; // 'ONLY_LONG' | 'ONLY_SHORT' | 'SIDEWAYS'
  evidenceBreakdown: GateEvidenceBreakdown[];
}

// ─────────────────────────────────────────────────────────────────────────────
// LAYER 2: DECISION TREE
// ─────────────────────────────────────────────────────────────────────────────

export interface DecisionAuditData {
  alignment: string;           // 'LONG'|'SHORT'|'WEAK'|'CONFLICT'|'SKIP'
  netDirection: number;        // from MarketDirectionDetector
  regimeResult: string;        // 'PROCEED' | 'SKIP'
  confirmations: {
    volume: boolean;           // volumeRatio > 1.2?
    mtf: boolean;              // 1h+4h aligned + ADX > 20?
    sr: boolean;               // price within 1.5% EMA50/EMA200?
    total: number;             // 0-3
  };
  confidence: number;          // 0.45 - 0.95
  skipped: boolean;
  skipReason?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// LAYER 3: ENTRY TIERS
// ─────────────────────────────────────────────────────────────────────────────

export interface EntryTierAdjustment {
  name: string;    // 'symbol_winrate', 'time_based', 'performance_tier', 'gate_threshold', 'threshold_agent'
  value: number;
  reason: string;
}

export interface Tier1AuditData {
  baseScore: number;            // from v2EntryLogic.computeEntryScore
  requiredScore: number;        // base threshold
  adjustments: EntryTierAdjustment[];
  finalRequiredScore: number;   // after adjustments
  entryScore: number;
  passed: boolean;
  atSR: boolean;
  invalidationOk: boolean;
}

export interface RiskFactor {
  name: string;      // 'volume_24h', 'atr_percent', 'position_size', 'daily_pnl', 'open_positions'
  level: string;
  value: string;
  riskPoints: number;
}

export interface Tier2AuditData {
  riskLevel: string;    // 'LOW' | 'MEDIUM' | 'HIGH'
  riskScore: number;
  factors: RiskFactor[];
}

export interface Tier3AuditData {
  confirmed: boolean;
  leadVote: string;
  timeout: boolean;
  reasoning: string;
}

export interface EntryAuditData {
  tier1: Tier1AuditData;
  tier2?: Tier2AuditData;
  tier3?: Tier3AuditData;
}

// ─────────────────────────────────────────────────────────────────────────────
// LAYER 4: EDGE EVALUATION
// ─────────────────────────────────────────────────────────────────────────────

export interface EdgeFactorAudit {
  name: string;         // 'btc_rsi_4h', 'btc_rsi_1h', 'btc_rsi_15m', 'price_zone', 'invalidation_proximity', 'mfr'
  retention: number;    // 0.0 - 1.0
  reason: string;
}

export interface EdgeAuditData {
  baseEdge: number;             // from prediction confidence
  hardCancel: {
    triggered: boolean;
    reason?: string;            // 'ttl_expired' | 'invalidation_broken'
  };
  factors: EdgeFactorAudit[];
  edgeRetention: number;        // product of all factors
  computedEdge: number;         // baseEdge × edgeRetention
  minEdge: number;              // regime-dependent minimum
  decision: string;             // 'ENTER' | 'SKIP'
}

// ─────────────────────────────────────────────────────────────────────────────
// SCORING ENGINE COMPARISON (Phase 3)
// ─────────────────────────────────────────────────────────────────────────────

export interface EngineComparisonData {
  simplifiedScore: number;
  engineScore: number;
  delta: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// FINAL OUTCOME
// ─────────────────────────────────────────────────────────────────────────────

export interface FinalAuditData {
  shouldEnter: boolean;
  direction: 'LONG' | 'SHORT' | 'SKIP';
  confidence: string;       // 'HIGH' | 'MEDIUM' | 'LOW'
  targetPrice: number;
  invalidationLevel: number;
  reason: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// FULL DECISION AUDIT RECORD
// ─────────────────────────────────────────────────────────────────────────────

export interface DecisionAuditRecord {
  // Metadata
  schemaVersion: number;        // = 1
  id: string;                   // UUID
  symbol: string;
  timestamp: string;            // ISO8601
  cycleId: number;              // ScannerWorkerV3._cycleCount
  userId: string;
  exchange: string;

  // Layer data (optional — filled progressively)
  gate?: GateAuditData;
  decision?: DecisionAuditData;
  entry?: EntryAuditData;
  edge?: EdgeAuditData;
  engineComparison?: EngineComparisonData;

  // Final outcome
  final?: FinalAuditData;
}

// ─────────────────────────────────────────────────────────────────────────────
// DB ROW TYPE (for repository)
// ─────────────────────────────────────────────────────────────────────────────

export interface DecisionAuditRow {
  id: string;
  symbol: string;
  cycle_id: number;
  user_id: string;
  exchange: string;
  timestamp: string;

  // Queryable summaries
  gate_score: number | null;
  gate_passed: boolean | null;
  signal_type: string | null;
  alignment: string | null;
  decision_confidence: number | null;
  entry_score: number | null;
  entry_passed: boolean | null;
  edge_computed: number | null;
  edge_decision: string | null;
  final_enter: boolean | null;
  final_direction: string | null;

  // Full JSON
  audit_json: string;

  created_at: string;
}
