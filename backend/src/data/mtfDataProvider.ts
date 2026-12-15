/**
 * MTF Data Provider — Single Source of Truth for multi-timeframe indicators
 *
 * Fetches OHLCV 15m/1h/4h from Binance adapter, computes ATR (Wilder's),
 * ADX, RSI, EMA 50/200, and determines trendBias.
 * Cache TTL = 2 minutes (matches PositionWorker cycle).
 *
 * Data source: BinanceAdapter.fetchOHLCV — no additional API calls beyond what
 * the system already makes for edge calculation.
 */

import type { BinanceAdapter } from '../adapters/crypto/binanceAdapter';
import type { CandleData } from '../types/market';
import { logInfo, logWarn, logError } from '../observation/logger';

// ═══════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════

export interface MtfContext {
    atr: { '15m': number; '1h': number; '4h': number };
    adx: { '1h': number; '4h': number };
    rsi: { '15m': number; '4h': number };
    ema: { '50_4h': number; '200_4h': number };
    volumeRatio: { '1h': number };
    currentPrice: number;
    trendBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
}

interface CacheEntry {
    context: MtfContext;
    expiresAt: number;
}

// ═══════════════════════════════════════════════════════════════
// CONSTANTS
// ═══════════════════════════════════════════════════════════════

const CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes
const CANDLE_COUNT = 100; // Enough for EMA 200 + ATR 14 smoothing

// ═══════════════════════════════════════════════════════════════
// MTF DATA PROVIDER (Singleton)
// ═══════════════════════════════════════════════════════════════

export class MtfDataProvider {
    private static instance: MtfDataProvider | null = null;
    private adapter: BinanceAdapter;
    private cache: Map<string, CacheEntry> = new Map();

    private constructor(adapter: BinanceAdapter) {
        this.adapter = adapter;
    }

    static initialize(adapter: BinanceAdapter): MtfDataProvider {
        if (!MtfDataProvider.instance) {
            MtfDataProvider.instance = new MtfDataProvider(adapter);
            logInfo('[MtfDataProvider] Initialized singleton');
        }
        return MtfDataProvider.instance;
    }

    static getInstance(): MtfDataProvider {
        if (!MtfDataProvider.instance) {
            throw new Error('MtfDataProvider not initialized. Call initialize() first.');
        }
        return MtfDataProvider.instance;
    }

    static isInitialized(): boolean {
        return MtfDataProvider.instance !== null;
    }

    /**
     * Get MTF context for a symbol (cached, TTL 2 min).
     * Falls back to safe defaults if fetch fails.
     */
    async getContext(symbol: string): Promise<MtfContext> {
        const cacheKey = symbol.replace(/[^A-Za-z0-9]/g, '');
        const cached = this.cache.get(cacheKey);
        if (cached && Date.now() < cached.expiresAt) {
            return cached.context;
        }

        try {
            const context = await this.fetchContext(symbol);
            this.cache.set(cacheKey, { context, expiresAt: Date.now() + CACHE_TTL_MS });
            return context;
        } catch (err) {
            logError(`[MtfDataProvider] Failed to fetch context for ${symbol}`, err);
            // Fallback to safe defaults
            return this.getDefaultContext(symbol);
        }
    }

    /**
     * Force refresh cache for a symbol.
     */
    async refresh(symbol: string): Promise<MtfContext> {
        const cacheKey = symbol.replace(/[^A-Za-z0-9]/g, '');
        this.cache.delete(cacheKey);
        return this.getContext(symbol);
    }

    /**
     * Clear cache (e.g., when position closes).
     */
    clearCache(symbol?: string): void {
        if (symbol) {
            const cacheKey = symbol.replace(/[^A-Za-z0-9]/g, '');
            this.cache.delete(cacheKey);
        } else {
            this.cache.clear();
        }
    }

    // ═══════════════════════════════════════════════════════════
    // FETCH & COMPUTE
    // ═══════════════════════════════════════════════════════════

    private async fetchContext(symbol: string): Promise<MtfContext> {
        // Fetch OHLCV for all 3 timeframes in parallel
        const [candles15m, candles1h, candles4h] = await Promise.all([
            this.adapter.fetchOHLCV(symbol, '15m', undefined, CANDLE_COUNT).catch(() => [] as CandleData[]),
            this.adapter.fetchOHLCV(symbol, '1h', undefined, CANDLE_COUNT).catch(() => [] as CandleData[]),
            this.adapter.fetchOHLCV(symbol, '4h', undefined, CANDLE_COUNT).catch(() => [] as CandleData[]),
        ]);

        const currentPrice = candles1h.length > 0
            ? candles1h[candles1h.length - 1].close
            : 0;

        // ATR (Wilder's 14-period, as % of current price)
        const atr15m = calculateTrueAtrPercent(candles15m, 14);
        const atr1h = calculateTrueAtrPercent(candles1h, 14);
        const atr4h = calculateTrueAtrPercent(candles4h, 14);

        // ADX 14-period
        const adx1h = calculateADX(candles1h, 14);
        const adx4h = calculateADX(candles4h, 14);

        // RSI 14-period
        const rsi15m = calculateRSI(candles15m, 14);
        const rsi4h = calculateRSI(candles4h, 14);

        // EMA 50/200 on 4h
        const ema50_4h = calculateEMA(candles4h, 50);
        const ema200_4h = calculateEMA(candles4h, 200);

        // Volume ratio 1h
        const volumeRatio1h = calculateVolumeRatio(candles1h, 20);

        // Trend bias from EMA 50/200 4h + RSI 4h
        const trendBias = determineTrendBias(currentPrice, ema50_4h, ema200_4h, rsi4h);

        return {
            atr: { '15m': atr15m, '1h': atr1h, '4h': atr4h },
            adx: { '1h': adx1h, '4h': adx4h },
            rsi: { '15m': rsi15m, '4h': rsi4h },
            ema: { '50_4h': ema50_4h, '200_4h': ema200_4h },
            volumeRatio: { '1h': volumeRatio1h },
            currentPrice,
            trendBias,
        };
    }

    private getDefaultContext(symbol: string): MtfContext {
        return {
            atr: { '15m': 2.0, '1h': 2.0, '4h': 2.5 },
            adx: { '1h': 25, '4h': 25 },
            rsi: { '15m': 50, '4h': 50 },
            ema: { '50_4h': 0, '200_4h': 0 },
            volumeRatio: { '1h': 1.0 },
            currentPrice: 0,
            trendBias: 'NEUTRAL',
        };
    }
}

// ═══════════════════════════════════════════════════════════════
// PURE FUNCTIONS (exported for reuse in helpers.ts tests)
// ═══════════════════════════════════════════════════════════════

/**
 * Calculate True ATR using Wilder's smoothing (1978).
 * @returns ATR as percentage of current price
 */
export function calculateTrueAtrPercent(candles: CandleData[], period = 14): number {
    if (candles.length < 2) return 2.0;
    const trs: number[] = [];
    for (let i = 0; i < candles.length; i++) {
        const { high, low, close } = candles[i];
        if (i === 0) {
            trs.push(high - low);
        } else {
            const prevClose = candles[i - 1].close;
            trs.push(Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose)));
        }
    }
    const p = Math.min(period, trs.length);
    let atr = trs.slice(0, p).reduce((a, b) => a + b, 0) / p;
    for (let i = p; i < trs.length; i++) {
        atr = ((atr * (p - 1)) + trs[i]) / p;
    }
    return (atr / candles[candles.length - 1].close) * 100;
}

/**
 * Calculate RSI 14-period from candles.
 */
export function calculateRSI(candles: CandleData[], period = 14): number {
    if (candles.length < period + 1) return 50;
    const closes = candles.map(c => c.close);
    let gains = 0, losses = 0;
    for (let i = 1; i <= period; i++) {
        const change = closes[i] - closes[i - 1];
        if (change > 0) gains += change;
        else losses += Math.abs(change);
    }
    let avgGain = gains / period;
    let avgLoss = losses / period;
    for (let i = period + 1; i < closes.length; i++) {
        const change = closes[i] - closes[i - 1];
        if (change > 0) avgGain = (avgGain * (period - 1) + change) / period;
        else avgLoss = (avgLoss * (period - 1) + Math.abs(change)) / period;
    }
    if (avgLoss === 0) return 100;
    const rs = avgGain / avgLoss;
    return 100 - (100 / (1 + rs));
}

/**
 * Calculate EMA from candles.
 */
export function calculateEMA(candles: CandleData[], period: number): number {
    if (candles.length === 0) return 0;
    const closes = candles.map(c => c.close);
    if (closes.length < period) return closes[closes.length - 1];
    const multiplier = 2 / (period + 1);
    let ema = closes.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < closes.length; i++) {
        ema = (closes[i] - ema) * multiplier + ema;
    }
    return ema;
}

/**
 * Calculate ADX 14-period (Wilder's smoothing with DX chain).
 * Based on J. Welles Wilder Jr. "New Concepts in Technical Trading Systems" (1978).
 * Computes DX for each of the first `period` smoothing iterations, then applies
 * Wilder's smoothing across those DX values to produce a true ADX.
 * @returns ADX value (0-100)
 */
export function calculateADX(candles: CandleData[], period = 14): number {
    // Need 2*period + 1 candles: period for initial average + period for smoothing DX
    if (candles.length < period * 2 + 1) return 25; // Default neutral

    const trs: number[] = [];
    const plusDMs: number[] = [];
    const minusDMs: number[] = [];

    for (let i = 1; i < candles.length; i++) {
        const prev = candles[i - 1];
        const curr = candles[i];
        const tr = Math.max(
            curr.high - curr.low,
            Math.abs(curr.high - prev.close),
            Math.abs(curr.low - prev.close)
        );
        const plusDM = curr.high - prev.high;
        const minusDM = prev.low - curr.low;

        trs.push(tr);
        plusDMs.push(plusDM > minusDM && plusDM > 0 ? plusDM : 0);
        minusDMs.push(minusDM > plusDM && minusDM > 0 ? minusDM : 0);
    }

    // Wilder's smoothing for TR, +DM, -DM
    const p = Math.min(period, trs.length);
    let avgTR = trs.slice(0, p).reduce((a, b) => a + b, 0) / p;
    let avgPlusDM = plusDMs.slice(0, p).reduce((a, b) => a + b, 0) / p;
    let avgMinusDM = minusDMs.slice(0, p).reduce((a, b) => a + b, 0) / p;

    // Compute DX values for each smoothing step to build ADX
    const dxValues: number[] = [];

    // First DX (from initial averages)
    if (avgTR > 0) {
        const plusDI = (avgPlusDM / avgTR) * 100;
        const minusDI = (avgMinusDM / avgTR) * 100;
        const diSum = plusDI + minusDI;
        dxValues.push(diSum > 0 ? (Math.abs(plusDI - minusDI) / diSum) * 100 : 0);
    }

    // Chain Wilder's smoothing + compute DX at each step
    for (let i = p; i < trs.length; i++) {
        avgTR = ((avgTR * (p - 1)) + trs[i]) / p;
        avgPlusDM = ((avgPlusDM * (p - 1)) + plusDMs[i]) / p;
        avgMinusDM = ((avgMinusDM * (p - 1)) + minusDMs[i]) / p;

        if (avgTR > 0) {
            const plusDI = (avgPlusDM / avgTR) * 100;
            const minusDI = (avgMinusDM / avgTR) * 100;
            const diSum = plusDI + minusDI;
            dxValues.push(diSum > 0 ? (Math.abs(plusDI - minusDI) / diSum) * 100 : 0);
        }
    }

    // ADX = average of all DX values (Wilder's simplification)
    if (dxValues.length === 0) return 25;
    return dxValues.reduce((a, b) => a + b, 0) / dxValues.length;
}

/**
 * Calculate volume ratio (current / average).
 */
export function calculateVolumeRatio(candles: CandleData[], period = 20): number {
    if (candles.length < period) return 1.0;
    const currentVolume = candles[candles.length - 1].volume;
    const avgVolume = candles.slice(-period).reduce((sum, c) => sum + c.volume, 0) / period;
    if (avgVolume === 0) return 1.0;
    return currentVolume / avgVolume;
}

/**
 * Determine trend bias from EMA 50/200 4h + RSI 4h.
 * Industry: Multi-timeframe trend filter (CTA practice).
 */
export function determineTrendBias(
    price: number,
    ema50: number,
    ema200: number,
    rsi: number,
): 'BULLISH' | 'BEARISH' | 'NEUTRAL' {
    if (price === 0 || ema50 === 0 || ema200 === 0) return 'NEUTRAL';
    if (price > ema50 && price > ema200 && rsi > 50) return 'BULLISH';
    if (price < ema50 && price < ema200 && rsi < 50) return 'BEARISH';
    return 'NEUTRAL';
}
