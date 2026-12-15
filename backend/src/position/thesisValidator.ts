/**
 * Thesis Validator — Check thesis validity cho mỗi position
 *
 * Purpose: Real-time validation xem thesis còn đúng không
 *
 * Flow:
 * 1. Fetch thesis từ ThesisTracker
 * 2. Fetch realtime data (price, RSI, volume)
 * 3. Check validity tiers (weakening, invalid, drawdown)
 * 4. Return ThesisStatus cho ExitManager action
 */

import type { ThesisTracker, PositionThesis, ThesisStatus, EntrySignals, InvalidationLevels } from '../position/thesisTracker';
import type { ExchangeAdapter } from '../adapters/types';
import { calculateRSI, calculateMACD, calculateVolumeRatio } from '../utils/technicalIndicators';
import { VolumeAnalyzer } from '../utils/volumeAnalyzer';
import { logInfo, logWarn, logError } from '../observation/logger';

export interface ThesisValidatorConfig {
    // Tier 1: Weakening thresholds
    rsiDivergenceThreshold: number;  // RSI < 70 cho overbought SHORT thesis
    volumeDeclineThreshold: number;  // Volume ratio < 0.3
    momentumLossThreshold: number;   // MACD histogram giảm

    // Tier 2: Invalid thresholds
    priceBreakThreshold: number;     // % price vượt qua invalidation level

    // Tier 3: Drawdown thresholds
    drawdownFromPeakThreshold: number; // 0.3% drawdown từ peak
}

export const DEFAULT_THESIS_VALIDATOR_CONFIG: ThesisValidatorConfig = {
    rsiDivergenceThreshold: 50,       // was 70 — only trigger when RSI crosses midpoint (not just below overbought)
    volumeDeclineThreshold: 0.15,     // was 0.3 — volume must drop deeply (< 15% avg) to trigger
    momentumLossThreshold: -0.001,    // was 0 — histogram must be clearly negative, not just slightly below zero
    priceBreakThreshold: 0.005,       // unchanged — 0.5% price break beyond invalidation
    drawdownFromPeakThreshold: 1.5,   // was 0.3 — need 1.5% drawdown from peak to flag
};

export class ThesisValidator {
    private tracker: ThesisTracker;
    private adapter: ExchangeAdapter;
    private config: ThesisValidatorConfig;
    private volumeAnalyzer = new VolumeAnalyzer();

    constructor(
        tracker: ThesisTracker,
        adapter: ExchangeAdapter,
        config: ThesisValidatorConfig = DEFAULT_THESIS_VALIDATOR_CONFIG
    ) {
        this.tracker = tracker;
        this.adapter = adapter;
        this.config = config;
    }

    /**
     * Check thesis validity cho position
     * @param atr1h — ATR 1h % từ MTF context (default 2.0 nếu không có)
     * @returns ThesisStatus với weakening/invalid/drawdown flags
     */
    async checkThesisValidity(
        predictionId: string,
        symbol: string,
        currentPrice: number,
        currentPnl: number,
        peakPnl: number,
        atr1h: number = 2.0,
        direction?: 'LONG' | 'SHORT'
    ): Promise<ThesisStatus> {
        try {
            // Fetch thesis
            let thesis = await this.tracker.getThesis(predictionId);

            if (!thesis) {
                // Recovered positions: create synthetic thesis from market data
                if (predictionId.startsWith('__recovered')) {
                    thesis = this.createSyntheticThesis(predictionId, symbol, currentPrice, direction);
                } else {
                    logWarn(`[ThesisValidator] No thesis found for ${predictionId} — skipping validation`);
                    return this.getEmptyStatus();
                }
            }

            // Fetch realtime data
            const candles = await this.fetchRecentCandles(symbol);
            const closes = candles.map(c => c.close);
            const volumes = candles.map(c => c.volume);

            // Calculate indicators
            const rsi = calculateRSI(closes, 14);
            const macd = calculateMACD(closes);
            const volumeRatio = calculateVolumeRatio(volumes, 20);

            // ─── TIER 1: Thesis Weakening ──────────────────────────────────────
            const weakening = {
                rsiDivergence: this.checkRsiDivergence(thesis, rsi),
                volumeDecline: volumeRatio < this.config.volumeDeclineThreshold,
                momentumLoss: macd.histogram < this.config.momentumLossThreshold,
            };

            // ─── TIER 2: Thesis Invalid ────────────────────────────────────────
            const invalid = {
                resistanceBroke: this.checkResistanceBreak(thesis, currentPrice, atr1h),
                supportBroke: this.checkSupportBreak(thesis, currentPrice, atr1h),
            };

            // ─── TIER 3: PnL Drawdown ──────────────────────────────────────────
            const drawdown = {
                fromPeak: peakPnl > 0 ? peakPnl - currentPnl : 0,
            };

            const status: ThesisStatus = { weakening, invalid, drawdown };

            // Log if any tier triggered
            this.logIfTriggered(symbol, status, thesis);

            return status;
        } catch (err) {
            logError(`[ThesisValidator] checkThesisValidity failed for ${predictionId}`, err);
            return this.getEmptyStatus();
        }
    }

    /**
     * Check RSI divergence cho thesis weakening
     */
    private checkRsiDivergence(thesis: PositionThesis, currentRsi: number): boolean {
        // SHORT thesis với RSI overbought entry
        if (thesis.entrySignals.rsi?.signal === 'overbought') {
            // RSI hiện tại < 70 → divergence (giảm từ peak)
            return currentRsi < this.config.rsiDivergenceThreshold;
        }

        // LONG thesis với RSI oversold entry
        if (thesis.entrySignals.rsi?.signal === 'oversold') {
            // RSI hiện tại > 30 → divergence (tăng từ bottom)
            return currentRsi > 30;
        }

        return false;
    }

    /**
     * Check resistance break cho thesis invalid
     * Buffer = 25% của ATR 1h — cùng source volatility với SL
     */
    private checkResistanceBreak(thesis: PositionThesis, currentPrice: number, atr1h: number): boolean {
        // SHORT thesis — invalid nếu price > resistanceBreak
        if (thesis.direction === 'SHORT' && thesis.invalidationLevels.resistanceBreak) {
            const buffer = (atr1h / 100) * 0.25;
            const threshold = thesis.invalidationLevels.resistanceBreak * (1 + buffer);
            return currentPrice > threshold;
        }
        return false;
    }

    /**
     * Check support break cho thesis invalid
     * Buffer = 25% của ATR 1h — cùng source volatility với SL
     */
    private checkSupportBreak(thesis: PositionThesis, currentPrice: number, atr1h: number): boolean {
        // LONG thesis — invalid nếu price < supportBreak
        if (thesis.direction === 'LONG' && thesis.invalidationLevels.supportBreak) {
            const buffer = (atr1h / 100) * 0.25;
            const threshold = thesis.invalidationLevels.supportBreak * (1 - buffer);
            return currentPrice < threshold;
        }
        return false;
    }

    /**
     * Fetch recent candles cho indicator calculation
     */
    private async fetchRecentCandles(symbol: string, limit: number = 50): Promise<any[]> {
        try {
            // Fetch 1h candles cho recent data
            return await this.adapter.fetchOHLCV(symbol, '1h', undefined, limit);
        } catch (err) {
            logWarn(`[ThesisValidator] Failed to fetch candles for ${symbol}`, err);
            return [];
        }
    }

    /**
     * Get empty status khi không có thesis
     */
    private getEmptyStatus(): ThesisStatus {
        return {
            weakening: {
                rsiDivergence: false,
                volumeDecline: false,
                momentumLoss: false,
            },
            invalid: {
                resistanceBroke: false,
                supportBroke: false,
            },
            drawdown: {
                fromPeak: 0,
            },
        };
    }

    /**
     * Create synthetic thesis cho recovered positions — dùng current market data
     * làm baseline thay vì entry signals (không có từ recovered).
     * BUG FIX 2026-06-12: Accept direction parameter instead of hardcoding 'LONG'
     * to prevent wrong-direction alerts (e.g., "TRUMPUSDT (LONG)" when position is SHORT)
     */
    private createSyntheticThesis(predictionId: string, symbol: string, currentPrice: number, direction: 'LONG' | 'SHORT' = 'LONG'): PositionThesis {
        const invalidationLevels: InvalidationLevels = {
            resistanceBreak: currentPrice * 1.02,  // 2% above current
            supportBreak: currentPrice * 0.98,     // 2% below current
        };

        const entrySignals: EntrySignals = {};

        return {
            predictionId,
            symbol,
            direction,  // FIX: use actual position direction
            entryPrice: currentPrice,
            entrySignals,
            invalidationLevels,
            createdAt: new Date().toISOString(),
        };
    }

    /**
     * Log nếu tier nào đó triggered
     */
    private logIfTriggered(symbol: string, status: ThesisStatus, thesis: PositionThesis): void {
        const triggers: string[] = [];

        // Tier 1 triggers
        if (status.weakening.rsiDivergence) triggers.push('RSI divergence');
        if (status.weakening.volumeDecline) triggers.push('Volume decline');
        if (status.weakening.momentumLoss) triggers.push('Momentum loss');

        // Tier 2 triggers
        if (status.invalid.resistanceBroke) triggers.push('Resistance broke');
        if (status.invalid.supportBroke) triggers.push('Support broke');

        // Tier 3 triggers
        if (status.drawdown.fromPeak >= this.config.drawdownFromPeakThreshold) {
            triggers.push(`PnL drawdown ${status.drawdown.fromPeak.toFixed(2)}%`);
        }

        if (triggers.length > 0) {
            logWarn(
                `[ThesisValidator] 🚨 ${symbol} (${thesis.direction}): ${triggers.join(' | ')}`
            );
        }
    }
}
