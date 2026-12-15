/**
 * Volume Analyzer — Phân tích volume patterns cho thesis validation
 *
 * Purpose: Detect volume spikes, declines, và divergences
 */

import type { CandleData } from '../types/market';
import { logInfo, logWarn } from '../observation/logger';

export interface VolumeAnalysis {
    currentVolume: number;
    avgVolume: number;
    volumeRatio: number;
    isSpike: boolean;
    isDecline: boolean;
    trend: 'increasing' | 'decreasing' | 'stable';
}

export interface VolumeDivergence {
    bearishDivergence: boolean;  // Price up, volume down
    bullishDivergence: boolean;  // Price down, volume down (selling exhaustion)
}

export class VolumeAnalyzer {
    private readonly SPIKE_THRESHOLD = 2.0;      // 2x average volume
    private readonly DECLINE_THRESHOLD = 0.3;    // 30% of average volume
    private readonly TREND_PERIOD = 5;           // Look back 5 candles for trend

    /**
     * Analyze volume for thesis validation
     */
    analyzeVolume(candles: CandleData[]): VolumeAnalysis {
        if (candles.length < 20) {
            return {
                currentVolume: candles[candles.length - 1]?.volume ?? 0,
                avgVolume: 0,
                volumeRatio: 1,
                isSpike: false,
                isDecline: false,
                trend: 'stable',
            };
        }

        const currentVolume = candles[candles.length - 1].volume;
        const avgVolume = candles.slice(-20, -1).reduce((sum, c) => sum + c.volume, 0) / 19;
        const volumeRatio = avgVolume > 0 ? currentVolume / avgVolume : 1;

        // Detect spike/decline
        const isSpike = volumeRatio >= this.SPIKE_THRESHOLD;
        const isDecline = volumeRatio <= this.DECLINE_THRESHOLD;

        // Detect trend (increasing/decreasing volume over last 5 candles)
        const recentVolumes = candles.slice(-this.TREND_PERIOD).map(c => c.volume);
        let trend: 'increasing' | 'decreasing' | 'stable' = 'stable';

        if (recentVolumes.length >= 3) {
            const increases = recentVolumes.filter((v, i) => i > 0 && v > recentVolumes[i - 1]).length;
            const decreases = recentVolumes.filter((v, i) => i > 0 && v < recentVolumes[i - 1]).length;

            if (increases > decreases) {
                trend = 'increasing';
            } else if (decreases > increases) {
                trend = 'decreasing';
            }
        }

        return {
            currentVolume,
            avgVolume,
            volumeRatio,
            isSpike,
            isDecline,
            trend,
        };
    }

    /**
     * Detect volume divergence with price
     */
    detectDivergence(candles: CandleData[]): VolumeDivergence {
        if (candles.length < 10) {
            return {
                bearishDivergence: false,
                bullishDivergence: false,
            };
        }

        const recentCount = 5;
        const recentCandles = candles.slice(-recentCount);

        // Price trend (compare first and last close)
        const priceUp = recentCandles[recentCount - 1].close > recentCandles[0].close;
        const priceDown = recentCandles[recentCount - 1].close < recentCandles[0].close;

        // Volume trend
        const recentVolumes = recentCandles.map(c => c.volume);
        const avgRecentVolume = recentVolumes.reduce((a, b) => a + b, 0) / recentVolumes.length;
        const prevVolumes = candles.slice(-recentCount * 2, -recentCount).map(c => c.volume);
        const avgPrevVolume = prevVolumes.reduce((a, b) => a + b, 0) / prevVolumes.length;

        const volumeDecreasing = avgRecentVolume < avgPrevVolume * 0.7;  // 30% decline
        const volumeIncreasing = avgRecentVolume > avgPrevVolume * 1.3;  // 30% increase

        // Bearish divergence: Price up, volume decreasing (weakness)
        const bearishDivergence = priceUp && volumeDecreasing;

        // Bullish divergence: Price down, volume decreasing (selling exhaustion)
        const bullishDivergence = priceDown && volumeDecreasing;

        return { bearishDivergence, bullishDivergence };
    }

    /**
     * Get volume signal for thesis validation
     * @returns 'spike' | 'decline' | 'normal'
     */
    getVolumeSignal(candles: CandleData[]): 'spike' | 'decline' | 'normal' {
        const analysis = this.analyzeVolume(candles);

        if (analysis.isSpike) {
            return 'spike';
        }
        if (analysis.isDecline) {
            return 'decline';
        }
        return 'normal';
    }

    /**
     * Log volume analysis for debugging
     */
    logAnalysis(symbol: string, candles: CandleData[]): void {
        const analysis = this.analyzeVolume(candles);

        const signals: string[] = [];
        if (analysis.isSpike) signals.push('🚨 SPIKE');
        if (analysis.isDecline) signals.push('⚠️ DECLINE');
        if (analysis.trend === 'increasing') signals.push('📈 Increasing');
        if (analysis.trend === 'decreasing') signals.push('📉 Decreasing');

        const message = `[VolumeAnalyzer] ${symbol}: Vol=${analysis.currentVolume.toFixed(0)}, Ratio=${analysis.volumeRatio.toFixed(2)}x, Avg=${analysis.avgVolume.toFixed(0)} ${signals.join(' | ')}`;

        if (analysis.isSpike || analysis.isDecline) {
            logWarn(message);
        } else {
            logInfo(message);
        }
    }
}
