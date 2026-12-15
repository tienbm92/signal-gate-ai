/**
 * SymbolRiskEngine — Dynamic Risk Multiplier per Symbol
 *
 * Replaces hard blacklist with performance-based tier classification.
 * Each symbol gets a risk tier based on historical win rate and PnL.
 *
 * Tiers:
 * - HIGH (WR > 50%, PnL > 0)    → 1.0x normal size
 * - MID  (WR 35-50% OR neutral) → 0.5x half size
 * - LOW  (WR < 35%, PnL < 0)    → 0.1x micro position (collect data)
 * - FREEZE (WR < 20%, PnL < 0, ≥10 losses) → 0x no entry
 *
 * FREEZE auto-unlocks after reviewCooldownDays to allow re-evaluation.
 */

import { getPool } from '../db/connection';

export interface SymbolPerformance {
    symbol: string;
    totalTrades: number;
    wins: number;
    avgPnl: number;
    totalPnl: number;  // ADDED: total PnL for FREEZE classification
    lastTradeAt: Date;
    /** Timestamp when symbol entered FREEZE (for cooldown tracking) */
    frozenSince?: Date;
}

export interface RiskTierConfig {
    minWinRate?: number;
    maxWinRate?: number;
    minAvgPnl?: number;
    minLosses?: number;
    minTotalPnl?: number;  // Total PnL threshold for FREEZE (e.g. -3.0 means -$3 total loss)
    multiplier: number;
}

export interface RiskConfig {
    tiers: {
        high: RiskTierConfig;
        mid: RiskTierConfig;
        low: RiskTierConfig;
        freeze: RiskTierConfig;
    };
    reviewCooldownDays: number;
    minTradesForClassification: number;
    defaultTier: 'HIGH' | 'MID' | 'LOW' | 'FREEZE';
    sizeFloorUsd: number;
}

export interface RiskTier {
    name: 'HIGH' | 'MID' | 'LOW' | 'FREEZE';
    multiplier: number;
}

// ─── Default Config ───────────────────────────────────────────

export const DEFAULT_RISK_CONFIG: RiskConfig = {
    tiers: {
        high:   { minWinRate: 0.55, minAvgPnl: 0.0,  multiplier: 1.3 },
        mid:    { minWinRate: 0.40,                  multiplier: 0.6 },
        low:    { minWinRate: 0.30, minAvgPnl: -3.0, multiplier: 0.3 },
        freeze: { maxWinRate: 0.25, minLosses: 3,    minTotalPnl: -3.0, multiplier: 0.0 },
    },
    reviewCooldownDays: 7,
    minTradesForClassification: 3,
    defaultTier: 'MID',
    sizeFloorUsd: 10,
};

// ─── Core Classification ──────────────────────────────────────

/**
 * Classify a symbol into a risk tier based on performance data.
 *
 * Classification order (first match wins):
 * 1. No data → default tier
 * 2. FREEZE in cooldown → remain FREEZE
 * 3. HIGH: WR > 50% AND PnL > 0
 * 4. FREEZE: WR ≤ 20% AND PnL < 0 AND losses ≥ 10
 * 5. LOW: WR < 35% AND PnL < 0
 * 6. MID: everything else (catch-all)
 */
export function classify(
    perf: SymbolPerformance,
    config: RiskConfig = DEFAULT_RISK_CONFIG,
): RiskTier {
    const { tiers, reviewCooldownDays, defaultTier, minTradesForClassification } = config;
    const { totalTrades, wins, avgPnl, totalPnl, frozenSince, symbol } = perf;
    const losses = totalTrades - wins;
    const winRate = totalTrades > 0 ? wins / totalTrades : 0;

    // No data → default tier (conservative: let it trade to collect data)
    if (totalTrades === 0 || totalTrades < minTradesForClassification) {
        return { name: defaultTier, multiplier: tiers.mid.multiplier };
    }

    // FREEZE auto-unlock check
    if (frozenSince) {
        const daysSinceFreeze = (Date.now() - frozenSince.getTime()) / (1000 * 60 * 60 * 24);
        if (daysSinceFreeze < reviewCooldownDays) {
            // Still in cooldown → remain frozen regardless of current data
            return { name: 'FREEZE', multiplier: 0 };
        }
        // Cooldown expired → fall through to re-evaluate based on current data
    }

    // Check HIGH first (best performers)
    if (
        winRate > (tiers.high.minWinRate ?? 0.50)
        && avgPnl > (tiers.high.minAvgPnl ?? 0)
    ) {
        return { name: 'HIGH', multiplier: tiers.high.multiplier };
    }

    // Check FREEZE (worst performers — hard block)
    // Requires: low WR AND (enough losses OR significant total PnL drain)
    // NOTE: fallbacks MUST match DEFAULT_RISK_CONFIG to avoid classification gaps
    const freezeMinLosses = tiers.freeze.minLosses ?? 3;
    const freezeMinTotalPnl = tiers.freeze.minTotalPnl ?? -3.0;
    if (
        winRate <= (tiers.freeze.maxWinRate ?? 0.25)
        && avgPnl < 0
        && (losses >= freezeMinLosses || totalPnl < freezeMinTotalPnl)
    ) {
        // FREEZE auto-review: if frozenSince > reviewCooldownDays ago,
        // fall through to re-evaluate based on current data.
        // Full auto-review with recent trade DB query is done in
        // scannerWorkerV3.applyRiskFilter().
        if (frozenSince) {
            const daysSinceFreeze = (Date.now() - frozenSince.getTime()) / (1000 * 60 * 60 * 24);
            if (daysSinceFreeze >= reviewCooldownDays) {
                // Cooldown expired — auto-review triggered.
                // Fall through to re-evaluate: if current perf still FREEZE criteria,
                // the caller (applyRiskFilter) will do DB-based review.
                // For now, don't hard-block — let caller decide.
            }
        }
        return { name: 'FREEZE', multiplier: 0 };
    }

    // Check LOW (poor but not terrible — micro position)
    if (
        winRate < (tiers.low.minWinRate ?? 0.35)
        && avgPnl < 0
    ) {
        return { name: 'LOW', multiplier: tiers.low.multiplier };
    }

    // Catch-all → MID (moderate performers)
    return { name: 'MID', multiplier: tiers.mid.multiplier };
}

// ─── Position Size Adjustment ─────────────────────────────────

/**
 * Adjust base position size by risk multiplier.
 * Clamps to sizeFloorUsd when multiplier > 0.
 * Returns 0 for FREEZE (multiplier === 0).
 */
export function adjustSize(
    baseSizeUsd: number,
    multiplier: number,
    sizeFloorUsd: number = DEFAULT_RISK_CONFIG.sizeFloorUsd,
): number {
    if (multiplier <= 0) {
        return 0; // FREEZE — no entry
    }

    const adjusted = baseSizeUsd * multiplier;
    return Math.max(adjusted, sizeFloorUsd);
}

/**
 * Whether entry should be skipped for a given multiplier.
 * Only FREEZE (multiplier === 0) returns true.
 */
export function shouldSkipEntry(multiplier: number): boolean {
    return multiplier <= 0;
}
