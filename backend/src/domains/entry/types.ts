/**
 * Entry domain types.
 * Source: docs/architecture/domains/entry.md
 */

// ─── Entry Tier ────────────────────────────────────────────────────────────

export enum EntryTier {
    TIER_0 = 'TIER_0',          // Market trend filter
    TIER_05 = 'TIER_05',        // Learning context
    TIER_1 = 'TIER_1',          // Technical entry
    TIER_2 = 'TIER_2',          // Risk filter
    TIER_3 = 'TIER_3',          // Thesis validation
}

// ─── Order Ready ───────────────────────────────────────────────────────────

export interface OrderReady {
    symbol: string;
    side: 'BUY' | 'SELL';       // BUY = LONG, SELL = SHORT
    size: number;                // Position size (contracts)
    leverage: number;            // Leverage multiplier
    entryPrice: number;          // Current market price
    stopLoss: number;            // Initial SL
    takeProfit: number;          // Initial TP
    tier: number;                // Last tier passed (0-3)
    reasoning: string;
}

// ─── Skip ──────────────────────────────────────────────────────────────────

export interface Skip {
    symbol: string;
    failedAt: number;            // Tier number where failed (0-3)
    reason: string;
}

// ─── Entry Result ──────────────────────────────────────────────────────────

export type EntryResult = OrderReady | Skip;
