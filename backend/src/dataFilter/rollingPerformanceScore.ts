/**
 * RollingPerformanceScore — Track performance per symbol+side over last N trades
 * 
 * Logic:
 * - Track last 10 trades per symbol+side
 * - Calculate rolling_win_rate và rolling_avg_pnl_pct
 * - Score-based sizing (không binary):
 *   - score >= 70 → full size (1.0x)
 *   - score >= 50 → reduce size (0.75x)
 *   - score >= 30 → reduce more (0.5x)
 *   - score < 30 → skip (0x)
 * - Decay: 48h không trade → reset score
 * 
 * Không hardcode blacklist, hoàn toàn data-driven.
 */

import { logInfo, logWarn } from '../observation/logger';

interface TradeRecord {
    symbol: string;
    side: 'LONG' | 'SHORT';
    pnlPct: number;      // leverage-adjusted PnL %
    pnlUsdt: number;
    closedAt: Date;
}

interface SymbolSideKey {
    symbol: string;
    side: 'LONG' | 'SHORT';
}

export interface RollingPerformance {
    symbol: string;
    side: 'LONG' | 'SHORT';
    recentTrades: TradeRecord[];
    rollingWinRate: number;
    rollingAvgPnlPct: number;
    rollingAvgPnlUsdt: number;
    performanceScore: number;
    sizeMultiplier: number;
    lastTradeAt: Date;
}

export class RollingPerformanceTracker {
    private performances: Map<string, RollingPerformance> = new Map();
    
    // Config
    private static readonly MAX_RECENT_TRADES = 10;
    private static readonly DECAY_HOURS = 48;
    private static readonly DECAY_MS = 48 * 60 * 60 * 1000;
    
    // Score thresholds
    private static readonly SCORE_THRESHOLD_FULL = 70;
    private static readonly SCORE_THRESHOLD_REDUCE1 = 50;
    private static readonly SCORE_THRESHOLD_REDUCE2 = 30;
    private static readonly SCORE_THRESHOLD_SKIP = 30;

    private getKey(symbol: string, side: 'LONG' | 'SHORT'): string {
        return `${symbol}_${side}`;
    }

    /**
     * Record a closed trade — update rolling performance
     */
    recordTrade(symbol: string, side: 'LONG' | 'SHORT', pnlPct: number, pnlUsdt: number): void {
        const key = this.getKey(symbol, side);
        const now = new Date();
        
        const trade: TradeRecord = {
            symbol,
            side,
            pnlPct,
            pnlUsdt,
            closedAt: now,
        };

        // Get or create performance
        let perf = this.performances.get(key);
        if (!perf) {
            perf = {
                symbol,
                side,
                recentTrades: [],
                rollingWinRate: 0,
                rollingAvgPnlPct: 0,
                rollingAvgPnlUsdt: 0,
                performanceScore: 50,  // default neutral
                sizeMultiplier: 1.0,
                lastTradeAt: now,
            };
            this.performances.set(key, perf);
        }

        // Add trade to recent list (keep last 10)
        perf.recentTrades.push(trade);
        if (perf.recentTrades.length > RollingPerformanceTracker.MAX_RECENT_TRADES) {
            perf.recentTrades.shift();  // remove oldest
        }
        perf.lastTradeAt = now;

        // Recalculate metrics
        this.updateMetrics(perf);

        logInfo(`[RollingPerf] ${symbol} ${side}: trade recorded, score=${perf.performanceScore.toFixed(1)}, multiplier=${perf.sizeMultiplier}x, recent=${perf.recentTrades.length}`);
    }

    /**
     * Update rolling metrics and score
     */
    private updateMetrics(perf: RollingPerformance): void {
        if (perf.recentTrades.length === 0) {
            perf.rollingWinRate = 0;
            perf.rollingAvgPnlPct = 0;
            perf.rollingAvgPnlUsdt = 0;
            perf.performanceScore = 50;
            perf.sizeMultiplier = 1.0;
            return;
        }

        // Calculate win rate
        const wins = perf.recentTrades.filter(t => t.pnlPct > 0).length;
        perf.rollingWinRate = wins / perf.recentTrades.length;

        // Calculate average PnL
        const totalPnlPct = perf.recentTrades.reduce((sum, t) => sum + t.pnlPct, 0);
        const totalPnlUsdt = perf.recentTrades.reduce((sum, t) => sum + t.pnlUsdt, 0);
        perf.rollingAvgPnlPct = totalPnlPct / perf.recentTrades.length;
        perf.rollingAvgPnlUsdt = totalPnlUsdt / perf.recentTrades.length;

        // Calculate performance score (0-100)
        // Formula: (winRate * 60) + (pnlScore * 40)
        const winRateScore = perf.rollingWinRate * 100;
        const pnlScore = this.normalizePnl(perf.rollingAvgPnlPct);
        perf.performanceScore = (winRateScore * 0.6) + (pnlScore * 0.4);

        // Determine size multiplier based on score
        if (perf.performanceScore >= RollingPerformanceTracker.SCORE_THRESHOLD_FULL) {
            perf.sizeMultiplier = 1.0;
        } else if (perf.performanceScore >= RollingPerformanceTracker.SCORE_THRESHOLD_REDUCE1) {
            perf.sizeMultiplier = 0.75;
        } else if (perf.performanceScore >= RollingPerformanceTracker.SCORE_THRESHOLD_REDUCE2) {
            perf.sizeMultiplier = 0.5;
        } else {
            perf.sizeMultiplier = 0;  // skip
        }
    }

    /**
     * Normalize avg PnL % to 0-100 scale
     * < -10% → 0
     * -10% to 0% → 0-40
     * 0% to 10% → 40-80
     * > 10% → 100
     */
    private normalizePnl(avgPnlPct: number): number {
        if (avgPnlPct <= -10) return 0;
        if (avgPnlPct >= 10) return 100;
        if (avgPnlPct < 0) {
            // -10 to 0 → 0 to 40
            return 40 * ((avgPnlPct + 10) / 10);
        }
        // 0 to 10 → 40 to 100
        return 40 + 60 * (avgPnlPct / 10);
    }

    /**
     * Get size multiplier for symbol+side
     * Returns 0 if should skip, otherwise 0.5, 0.75, or 1.0
     */
    getSizeMultiplier(symbol: string, side: 'LONG' | 'SHORT'): number {
        const key = this.getKey(symbol, side);
        const perf = this.performances.get(key);
        
        if (!perf) {
            // No history → default full size
            return 1.0;
        }

        // Check decay: 48h không trade → reset
        const now = new Date();
        const hoursSinceLastTrade = (now.getTime() - perf.lastTradeAt.getTime()) / (60 * 60 * 1000);
        
        if (hoursSinceLastTrade >= RollingPerformanceTracker.DECAY_HOURS) {
            logInfo(`[RollingPerf] ${symbol} ${side}: ${hoursSinceLastTrade.toFixed(1)}h since last trade → resetting performance`);
            this.performances.delete(key);
            return 1.0;
        }

        // Need minimum trades for reliable score
        if (perf.recentTrades.length < 3) {
            return 1.0;  // insufficient data → full size
        }

        return perf.sizeMultiplier;
    }

    /**
     * Get full performance metrics for symbol+side
     */
    getPerformance(symbol: string, side: 'LONG' | 'SHORT'): RollingPerformance | null {
        const key = this.getKey(symbol, side);
        return this.performances.get(key) ?? null;
    }

    /**
     * Get all tracked performances
     */
    getAllPerformances(): RollingPerformance[] {
        return Array.from(this.performances.values());
    }

    /**
     * Cleanup expired performances (48h decay)
     */
    cleanupExpired(): void {
        const now = new Date();
        let cleaned = 0;

        for (const [key, perf] of this.performances.entries()) {
            const hoursSinceLastTrade = (now.getTime() - perf.lastTradeAt.getTime()) / (60 * 60 * 1000);
            if (hoursSinceLastTrade >= RollingPerformanceTracker.DECAY_HOURS) {
                this.performances.delete(key);
                cleaned++;
            }
        }

        if (cleaned > 0) {
            logInfo(`[RollingPerf] Cleaned up ${cleaned} expired performances`);
        }
    }

    /**
     * Get stats for logging
     */
    getStats(): { total: number; avgScore: number; sizeDistribution: { full: number; reduce1: number; reduce2: number; skip: number } } {
        let total = 0;
        let scoreSum = 0;
        let full = 0, reduce1 = 0, reduce2 = 0, skip = 0;

        for (const perf of this.performances.values()) {
            total++;
            scoreSum += perf.performanceScore;
            
            if (perf.sizeMultiplier >= 1.0) full++;
            else if (perf.sizeMultiplier >= 0.75) reduce1++;
            else if (perf.sizeMultiplier >= 0.5) reduce2++;
            else skip++;
        }

        return {
            total,
            avgScore: total > 0 ? scoreSum / total : 0,
            sizeDistribution: { full, reduce1, reduce2, skip },
        };
    }
}

// Singleton instance
export const rollingPerformanceTracker = new RollingPerformanceTracker();
