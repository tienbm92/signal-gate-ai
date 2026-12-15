/**
 * Technical Indicators — Tính toán RSI, MACD, volume ratio cho thesis validation
 *
 * Purpose: Cung cấp real-time indicators để check thesis validity
 */

import type { CandleData } from '../types/market';
import { logWarn } from '../observation/logger';

/**
 * Calculate RSI (Relative Strength Index)
 * @param closes Array of closing prices
 * @param period RSI period (default: 14)
 */
export function calculateRSI(closes: number[], period: number = 14): number {
    if (closes.length < period + 1) {
        return 50; // Neutral if not enough data
    }

    let gains = 0;
    let losses = 0;

    // Calculate first average gain/loss
    for (let i = 1; i <= period; i++) {
        const change = closes[i] - closes[i - 1];
        if (change > 0) {
            gains += change;
        } else {
            losses += Math.abs(change);
        }
    }

    let avgGain = gains / period;
    let avgLoss = losses / period;

    // Smoothed average for subsequent values
    for (let i = period + 1; i < closes.length; i++) {
        const change = closes[i] - closes[i - 1];
        if (change > 0) {
            avgGain = (avgGain * (period - 1) + change) / period;
        } else {
            avgLoss = (avgLoss * (period - 1) + Math.abs(change)) / period;
        }
    }

    if (avgLoss === 0) {
        return 100;
    }

    const rs = avgGain / avgLoss;
    return 100 - (100 / (1 + rs));
}

/**
 * Calculate MACD (Moving Average Convergence Divergence)
 * @param closes Array of closing prices
 * @param fastPeriod Fast EMA period (default: 12)
 * @param slowPeriod Slow EMA period (default: 26)
 * @param signalPeriod Signal EMA period (default: 9)
 */
export function calculateMACD(
    closes: number[],
    fastPeriod: number = 12,
    slowPeriod: number = 26,
    signalPeriod: number = 9
): {
    macdLine: number;
    signalLine: number;
    histogram: number;
    crossover: 'bullish' | 'bearish' | null;
} {
    if (closes.length < slowPeriod + signalPeriod) {
        return {
            macdLine: 0,
            signalLine: 0,
            histogram: 0,
            crossover: null,
        };
    }

    // Calculate EMAs
    const fastEMA = calculateEMA(closes, fastPeriod);
    const slowEMA = calculateEMA(closes, slowPeriod);

    // MACD Line = Fast EMA - Slow EMA
    const macdLine = fastEMA - slowEMA;

    // Calculate signal line (EMA of MACD line)
    // For simplicity, use last `signalPeriod` MACD values
    const macdValues = [];
    for (let i = closes.length - signalPeriod; i < closes.length; i++) {
        const fast = calculateEMA(closes.slice(0, i + 1), fastPeriod);
        const slow = calculateEMA(closes.slice(0, i + 1), slowPeriod);
        macdValues.push(fast - slow);
    }

    const signalLine = calculateEMA(macdValues, signalPeriod);
    const histogram = macdLine - signalLine;

    // Detect crossover
    const prevMacdValues = [];
    for (let i = closes.length - signalPeriod - 1; i < closes.length - 1; i++) {
        const fast = calculateEMA(closes.slice(0, i + 1), fastPeriod);
        const slow = calculateEMA(closes.slice(0, i + 1), slowPeriod);
        prevMacdValues.push(fast - slow);
    }
    const prevMacd = prevMacdValues[prevMacdValues.length - 1] - calculateEMA(prevMacdValues, signalPeriod);

    let crossover: 'bullish' | 'bearish' | null = null;
    if (histogram > 0 && prevMacd <= 0) {
        crossover = 'bullish';
    } else if (histogram < 0 && prevMacd >= 0) {
        crossover = 'bearish';
    }

    return { macdLine, signalLine, histogram, crossover };
}

/**
 * Calculate EMA (Exponential Moving Average)
 */
function calculateEMA(values: number[], period: number): number {
    if (values.length === 0) return 0;
    if (values.length < period) return values[values.length - 1];

    const multiplier = 2 / (period + 1);

    // Calculate SMA for first period
    let ema = values.slice(0, period).reduce((a, b) => a + b, 0) / period;

    // Calculate EMA for remaining values
    for (let i = period; i < values.length; i++) {
        ema = (values[i] - ema) * multiplier + ema;
    }

    return ema;
}

/**
 * Calculate Volume Ratio (current volume / average volume)
 * @param volumes Array of volumes
 * @param period Average period (default: 20)
 */
export function calculateVolumeRatio(volumes: number[], period: number = 20): number {
    if (volumes.length < period) {
        return 1; // Normal if not enough data
    }

    const currentVolume = volumes[volumes.length - 1];
    const avgVolume = volumes.slice(-period).reduce((a, b) => a + b, 0) / period;

    if (avgVolume === 0) {
        return 1;
    }

    return currentVolume / avgVolume;
}

/**
 * Detect RSI Divergence (price makes higher high but RSI makes lower high)
 * @param closes Price closes
 * @param highs Price highs
 * @param period RSI period
 */
export function detectRSIDivergence(
    closes: number[],
    highs: number[],
    period: number = 14
): {
    bearishDivergence: boolean;
    bullishDivergence: boolean;
} {
    if (closes.length < period * 2) {
        return { bearishDivergence: false, bullishDivergence: false };
    }

    const rsiValues = [];
    for (let i = period; i < closes.length; i++) {
        const rsi = calculateRSI(closes.slice(i - period, i + 1), period);
        rsiValues.push({ rsi, index: i });
    }

    // Look for divergences in recent data (last 10 candles)
    const recentCount = Math.min(10, rsiValues.length);
    const recentRSI = rsiValues.slice(-recentCount);
    const recentHighs = highs.slice(-recentCount);
    const recentCloses = closes.slice(-recentCount);

    // Bearish divergence: price higher high, RSI lower high
    let bearishDivergence = false;
    if (recentCount >= 3) {
        const priceHH = recentHighs[recentCount - 1] > recentHighs[recentCount - 3];
        const rsiLH = recentRSI[recentCount - 1].rsi < recentRSI[recentCount - 3].rsi;
        bearishDivergence = priceHH && rsiLH;
    }

    // Bullish divergence: price lower low, RSI higher low
    let bullishDivergence = false;
    if (recentCount >= 3) {
        const priceLL = recentCloses[recentCount - 1] < recentCloses[recentCount - 3];
        const rsiHL = recentRSI[recentCount - 1].rsi > recentRSI[recentCount - 3].rsi;
        bullishDivergence = priceLL && rsiHL;
    }

    return { bearishDivergence, bullishDivergence };
}

/**
 * Calculate ATR (Average True Range)
 * @param candles Candle data
 * @param period ATR period (default: 14)
 */
export function calculateATR(candles: CandleData[], period: number = 14): number {
    if (candles.length < period) {
        return 0;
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

    // Simple average for ATR
    const atr = trueRanges.slice(-period).reduce((a, b) => a + b, 0) / period;

    return atr;
}
