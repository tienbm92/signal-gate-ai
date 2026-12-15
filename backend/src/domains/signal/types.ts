/**
 * Signal domain types.
 * Source: docs/architecture/domains/signal.md
 */

// ─── Signal Type ───────────────────────────────────────────────────────────

export enum SignalType {
    OVERSOLD = 'OVERSOLD',
    OVERBOUGHT = 'OVERBOUGHT',
    VOLUME_SPIKE = 'VOLUME_SPIKE',
    BREAKOUT = 'BREAKOUT',
    NONE = 'NONE',
}

// ─── Gate Result ───────────────────────────────────────────────────────────

export interface GateResult {
    symbol: string;
    score: number;              // ∈ [0,10]
    signalType: SignalType;
    reasoning: string;
}

// ─── Qualified Symbol ──────────────────────────────────────────────────────

export interface QualifiedSymbol extends GateResult {
    currentPrice: number;
    volumeRatio: number;
    ema50: number;
    ema200: number;
}

// ─── Symbol Filter Result ──────────────────────────────────────────────────

export interface SymbolFilterResult {
    qualified: QualifiedSymbol[];
    filtered: { symbol: string; reason: string }[];
}
