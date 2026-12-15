/**
 * SymbolRiskService — Bridge between Trade History and SymbolRiskEngine
 *
 * Computes per-symbol performance from closed trades,
 * then classifies each symbol into a risk tier (HIGH/MID/LOW/FREEZE).
 *
 * Used by:
 * - ScannerWorkerV3: filter FREEZE symbols before scan
 * - EntryWorker: apply risk multiplier to position size
 */

import { classify, shouldSkipEntry, DEFAULT_RISK_CONFIG, type SymbolPerformance, type RiskConfig, type RiskTier } from '../dataFilter/symbolRiskEngine';
import type { TradeRepository } from '../db/repositories/tradeRepository';
import { logInfo, logWarn } from '../observation/logger';

/** Per-symbol risk data cached for a scan cycle */
export interface SymbolRiskData {
    symbol: string;
    tier: RiskTier;
    performance: SymbolPerformance;
}

/**
 * Compute per-symbol performance from closed trades.
 * Returns a map: symbol → SymbolPerformance
 */
export function computeSymbolPerformance(
    closedTrades: Array<{ symbol: string; pnlPct: number; closedAt: Date; side: string }>,
): Map<string, SymbolPerformance> {
    const map = new Map<string, { totalTrades: number; wins: number; totalPnl: number; lastTradeAt: Date }>();

    for (const trade of closedTrades) {
        const sym = trade.symbol.toUpperCase();
        const existing = map.get(sym);
        if (existing) {
            existing.totalTrades++;
            if (trade.pnlPct > 0) existing.wins++;
            existing.totalPnl += trade.pnlPct;
            if (trade.closedAt > existing.lastTradeAt) {
                existing.lastTradeAt = trade.closedAt;
            }
        } else {
            map.set(sym, {
                totalTrades: 1,
                wins: trade.pnlPct > 0 ? 1 : 0,
                totalPnl: trade.pnlPct,
                lastTradeAt: trade.closedAt,
            });
        }
    }

    const result = new Map<string, SymbolPerformance>();
    for (const [symbol, data] of map) {
        result.set(symbol, {
            symbol,
            totalTrades: data.totalTrades,
            wins: data.wins,
            avgPnl: data.totalTrades > 0 ? data.totalPnl / data.totalTrades : 0,
            totalPnl: data.totalPnl,  // ADDED: total PnL for FREEZE classification
            lastTradeAt: data.lastTradeAt,
        });
    }

    return result;
}

/**
 * Classify all symbols based on their performance.
 * Symbols with no trade history get the default tier (MID).
 */
export function classifyAllSymbols(
    symbols: string[],
    performanceMap: Map<string, SymbolPerformance>,
    config: RiskConfig = DEFAULT_RISK_CONFIG,
): Map<string, SymbolRiskData> {
    const result = new Map<string, SymbolRiskData>();

    for (const symbol of symbols) {
        const perf = performanceMap.get(symbol.toUpperCase()) ?? {
            symbol: symbol.toUpperCase(),
            totalTrades: 0,
            wins: 0,
            avgPnl: 0,
            totalPnl: 0,
            lastTradeAt: new Date(),
        };

        const tier = classify(perf, config);
        result.set(symbol, { symbol, tier, performance: perf });
    }

    return result;
}

/**
 * Filter out FREEZE symbols from a symbol list.
 * Returns the filtered list + tier summary for logging.
 */
export function filterFreezeSymbols(
    symbols: string[],
    riskMap: Map<string, SymbolRiskData>,
): { symbols: string[]; frozenSymbols: string[]; tierSummary: string } {
    const frozen: string[] = [];
    const filtered: string[] = [];
    const tierCounts: Record<string, number> = { HIGH: 0, MID: 0, LOW: 0, FREEZE: 0 };

    for (const symbol of symbols) {
        const risk = riskMap.get(symbol);
        if (!risk) {
            filtered.push(symbol); // No data → pass through
            tierCounts.MID++;
            continue;
        }

        tierCounts[risk.tier.name]++;

        if (shouldSkipEntry(risk.tier.multiplier)) {
            frozen.push(symbol);
        } else {
            filtered.push(symbol);
        }
    }

    const tierSummary = `HIGH=${tierCounts.HIGH}, MID=${tierCounts.MID}, LOW=${tierCounts.LOW}, FREEZE=${tierCounts.FREEZE}`;
    return { symbols: filtered, frozenSymbols: frozen, tierSummary };
}

/**
 * Get the risk multiplier for a specific symbol.
 * Returns 1.0 if symbol not found (safe default).
 */
export function getMultiplierForSymbol(
    symbol: string,
    riskMap: Map<string, SymbolRiskData>,
): number {
    const risk = riskMap.get(symbol.toUpperCase());
    return risk?.tier.multiplier ?? 1.0;
}
