/**
 * Learning domain types.
 * Source: docs/architecture/domains/learning.md
 */

// ─── Pattern Stats ────────────────────────────────────────────────────────

export interface PatternStats {
    pattern: string;
    occurrences: number;
    wins: number;
    losses: number;
    winRate: number;            // wins / occurrences
    avgPnl: number;
    lastSeen: string;           // ISO timestamp
    isActive: boolean;          // winRate > 0.4 AND occurrences >= 3
}

// ─── Distilled Rule ───────────────────────────────────────────────────────

export interface DistilledRule {
    rule: string;
    confidence: number;         // Based on sample size + consistency
    source: string;             // Pattern ID
    action: 'filter' | 'boost' | 'warning';
}

// ─── Learning Output ──────────────────────────────────────────────────────

export interface LearningOutput {
    activePatterns: PatternStats[];
    distilledRules: DistilledRule[];
}

// ─── Trade Context (for pattern analysis) ─────────────────────────────

export interface TradeContext {
    pnlPct: number;
    holdTimeMs: number;
    exitReason?: string;
    slPrice?: number;
    entryPrice: number;
    mfrScore: number;          // MFR totalRisk 0-1
    direction?: 'LONG' | 'SHORT';
    marketDirectionSign?: 'BULLISH' | 'BEARISH';
    volumeRatio: number;
}

// ─── Pattern IDs ──────────────────────────────────────────────────────────

export enum PatternId {
    REGIME_MISMATCH = 'regime_mismatch',
    QUICK_LOSS = 'quick_loss',
    STRONG_ENTRY = 'strong_entry',
    SL_PROXIMITY_FAIL = 'sl_proximity_fail',
    COUNTER_TREND_WIN = 'counter_trend_win',
    VOLUME_CONFIRM_WIN = 'volume_confirm_win',
    MFR_REJECT_WIN = 'mfr_reject_win',
}
