/**
 * Thesis Builder — Xây dựng PositionThesis từ prediction và market data
 *
 * Purpose: Transform prediction + candles → PositionThesis với entry signals và invalidation levels
 */

import type { PositionThesis, EntrySignals, InvalidationLevels } from '../position/thesisTracker';
import type { PendingPredictionRow } from '../workers/entryWorker';
import type { CandleData } from '../types/market';
import { calculateRSI, calculateMACD, calculateVolumeRatio } from '../utils/technicalIndicators';
import { VolumeAnalyzer } from '../utils/volumeAnalyzer';

export interface ThesisBuilderResult {
    thesis: PositionThesis;
    reasoning: string;
}

export class ThesisBuilder {
    private readonly volumeAnalyzer = new VolumeAnalyzer();

    /**
     * Build PositionThesis từ prediction + market data
     */
    buildThesis(
        prediction: PendingPredictionRow,
        entryPrice: number,
        candles: CandleData[],
        context?: {
            btcTrend?: string;
            fearGreed?: number;
        }
    ): ThesisBuilderResult {
        // Build entry signals từ candles và prediction
        const entrySignals = this.buildEntrySignals(candles, prediction.direction);

        // Build invalidation levels từ prediction
        const invalidationLevels = this.buildInvalidationLevels(prediction, entryPrice, candles);

        const thesis: PositionThesis = {
            predictionId: prediction.id,
            symbol: prediction.symbol,
            direction: prediction.direction,
            entryPrice,
            entrySignals,
            invalidationLevels,
            createdAt: new Date().toISOString(),
        };

        // Build reasoning string
        const reasoning = this.buildReasoning(thesis, context);

        return { thesis, reasoning };
    }

    /**
     * Build entry signals từ technical indicators
     */
    private buildEntrySignals(candles: CandleData[], direction: 'LONG' | 'SHORT'): EntrySignals {
        const closes = candles.map(c => c.close);
        const highs = candles.map(c => c.high);
        const volumes = candles.map(c => c.volume);

        // RSI signal
        const rsi = calculateRSI(closes, 14);
        const rsiSignal = direction === 'LONG'
            ? (rsi <= 30 ? 'oversold' : rsi >= 70 ? 'overbought' : undefined)
            : (rsi >= 70 ? 'overbought' : rsi <= 30 ? 'oversold' : undefined);

        // MACD crossover
        const macd = calculateMACD(closes);
        const macdSignal = macd.crossover === 'bullish' && direction === 'LONG'
            ? 'bullish'
            : macd.crossover === 'bearish' && direction === 'SHORT'
            ? 'bearish'
            : undefined;

        // Price action
        const priceAction = this.detectPriceAction(candles, direction);

        // Volume signal
        const volumeRatio = calculateVolumeRatio(volumes, 20);
        const volumeSignal = volumeRatio >= 2.0 ? 'spike' : volumeRatio <= 0.3 ? 'decline' : 'normal';

        return {
            rsi: rsiSignal ? { value: rsi, signal: rsiSignal } : undefined,
            macd: macdSignal ? { crossover: macdSignal, value: macd.histogram } : undefined,
            priceAction,
            volume: volumeSignal,
        };
    }

    /**
     * Detect price action pattern
     */
    private detectPriceAction(candles: CandleData[], direction: 'LONG' | 'SHORT'): 'rejected_at_resistance' | 'bounced_at_support' | 'breakout' | 'breakdown' | undefined {
        if (candles.length < 5) return undefined;

        const recent = candles.slice(-5);
        const highs = recent.map(c => c.high);
        const lows = recent.map(c => c.low);

        // Simple resistance/support detection
        const recentHigh = Math.max(...highs);
        const recentLow = Math.min(...lows);
        const currentPrice = recent[recent.length - 1].close;

        // Check if price was rejected at resistance
        if (direction === 'SHORT') {
            if (currentPrice >= recentHigh * 0.995 && recent[recent.length - 1].close < recent[recent.length - 1].open) {
                return 'rejected_at_resistance';
            }
            if (currentPrice <= recentLow * 1.005) {
                return 'breakdown';
            }
        }

        // Check if price bounced at support
        if (direction === 'LONG') {
            if (currentPrice <= recentLow * 1.005 && recent[recent.length - 1].close > recent[recent.length - 1].open) {
                return 'bounced_at_support';
            }
            if (currentPrice >= recentHigh * 0.995) {
                return 'breakout';
            }
        }

        return undefined;
    }

    /**
     * Build invalidation levels từ prediction và price action
     */
    private buildInvalidationLevels(
        prediction: PendingPredictionRow,
        entryPrice: number,
        candles: CandleData[]
    ): InvalidationLevels {
        const invalidationLevels: InvalidationLevels = {};

        // Use prediction.invalid level if available
        if (prediction.invalidation_level) {
            if (prediction.direction === 'LONG') {
                invalidationLevels.supportBreak = prediction.invalidation_level;
            } else {
                invalidationLevels.resistanceBreak = prediction.invalidation_level;
            }
        }

        // Add ATR-based invalidation level as backup
        if (candles.length >= 14) {
            const atr = this.calculateATR(candles, 14);
            const atrMultiplier = 2; // 2x ATR

            if (prediction.direction === 'LONG') {
                // Support break = entry - 2x ATR
                invalidationLevels.supportBreak = Math.min(
                    invalidationLevels.supportBreak ?? Infinity,
                    entryPrice - (atr * atrMultiplier)
                );
            } else {
                // Resistance break = entry + 2x ATR
                invalidationLevels.resistanceBreak = Math.max(
                    invalidationLevels.resistanceBreak ?? 0,
                    entryPrice + (atr * atrMultiplier)
                );
            }
        }

        // RSI reversal level
        invalidationLevels.rsiReversal = prediction.direction === 'LONG' ? 70 : 30;

        return invalidationLevels;
    }

    /**
     * Calculate ATR (Average True Range)
     */
    private calculateATR(candles: CandleData[], period: number = 14): number {
        if (candles.length < period) {
            const lastCandle = candles[candles.length - 1];
            return lastCandle ? (lastCandle.high - lastCandle.low) : 0;
        }

        const trueRanges: number[] = [];
        for (let i = 1; i < candles.length; i++) {
            const prev = candles[i - 1];
            const curr = candles[i];
            const tr = Math.max(
                curr.high - curr.low,
                Math.abs(curr.high - prev.close),
                Math.abs(curr.low - prev.close)
            );
            trueRanges.push(tr);
        }

        return trueRanges.slice(-period).reduce((a, b) => a + b, 0) / period;
    }

    /**
     * Build reasoning string cho thesis
     */
    private buildReasoning(thesis: PositionThesis, context?: { btcTrend?: string; fearGreed?: number }): string {
        const parts: string[] = [];

        // Entry signals
        if (thesis.entrySignals.rsi) {
            parts.push(`RSI ${thesis.entrySignals.rsi.signal} (${thesis.entrySignals.rsi.value.toFixed(1)})`);
        }
        if (thesis.entrySignals.macd) {
            parts.push(`MACD ${thesis.entrySignals.macd.crossover}`);
        }
        if (thesis.entrySignals.priceAction) {
            parts.push(`Price: ${thesis.entrySignals.priceAction}`);
        }
        if (thesis.entrySignals.volume) {
            parts.push(`Volume: ${thesis.entrySignals.volume}`);
        }

        // Context
        if (context?.btcTrend) {
            parts.push(`BTC: ${context.btcTrend}`);
        }
        if (context?.fearGreed !== undefined) {
            parts.push(`F&G: ${context.fearGreed}`);
        }

        return parts.join(' | ');
    }
}
