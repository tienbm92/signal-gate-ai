/**
 * BuildTradeContext — Fetch OHLCV quanh entry point của trade, compute RSI/ADX/regime
 * để tạo entryContext string cho LearningEngine phân tích.
 */

import type { ExchangeAdapter } from '../adapters/types';
import type { CandleData } from '../types/market';
import { RSI, ADX, EMA } from 'technicalindicators';
import { logInfo, logWarn } from '../observation/logger';

export interface TradeContext {
    rsi15m: number;
    rsi1h: number;
    rsi4h: number;
    adx15m: number;
    volumeRatio15m: number;
    regime: 'BULL' | 'BEAR' | 'SIDEWAYS';
    trend15m: string;
    support15m: number;
    resistance15m: number;
}

/**
 * Fetch OHLCV + compute technical context cho 1 trade tại thời điểm entry.
 *
 * @param adapter Exchange adapter (đã auth)
 * @param symbol Trading symbol (e.g., "BTCUSDT")
 * @param entryTimestamp Entry time (ms)
 * @returns TradeContext với RSI/ADX/regime/volume
 */
export async function buildTradeContext(
    adapter: ExchangeAdapter,
    symbol: string,
    entryTimestamp: number,
): Promise<TradeContext> {
    // Fetch candles cho 3 timeframes
    const [candles15m, candles1h, candles4h] = await Promise.all([
        safeFetchOHLCV(adapter, symbol, '15m', entryTimestamp - 4 * 3600 * 1000, 100),
        safeFetchOHLCV(adapter, symbol, '1h', entryTimestamp - 24 * 3600 * 1000, 100),
        safeFetchOHLCV(adapter, symbol, '4h', entryTimestamp - 72 * 3600 * 1000, 100),
    ]);

    const closes15m = candles15m.map(c => c.close);
    const highs15m = candles15m.map(c => c.high);
    const lows15m = candles15m.map(c => c.low);
    const volumes15m = candles15m.map(c => c.volume);

    const closes1h = candles1h.map(c => c.close);
    const closes4h = candles4h.map(c => c.close);

    // RSI
    const rsi15m = calcSafeRSI(closes15m);
    const rsi1h = calcSafeRSI(closes1h);
    const rsi4h = calcSafeRSI(closes4h);

    // ADX 15m
    const adx15m = candles15m.length >= 14
        ? (ADX.calculate({ period: 14, close: closes15m, high: highs15m, low: lows15m })[0]?.adx ?? 0)
        : 0;

    // Volume ratio
    const volumeRatio15m = volumes15m.length >= 20
        ? volumes15m[volumes15m.length - 1] / (volumes15m.slice(-20).reduce((a, b) => a + b, 0) / 20)
        : 1;

    // Regime detection từ 4h
    const regime = detectRegime(candles4h);

    // Trend 15m
    const trend15m = detectTrend15m(candles15m);

    // Support/Resistance 15m
    const { support, resistance } = calcSupportResistance(candles15m);

    return {
        rsi15m: Math.round(rsi15m * 10) / 10,
        rsi1h: Math.round(rsi1h * 10) / 10,
        rsi4h: Math.round(rsi4h * 10) / 10,
        adx15m: Math.round(adx15m * 10) / 10,
        volumeRatio15m: Math.round(volumeRatio15m * 100) / 100,
        regime,
        trend15m,
        support15m: Math.round(support * 10000) / 10000,
        resistance15m: Math.round(resistance * 10000) / 10000,
    };
}

/**
 * Format TradeContext thành string để inject vào TradeForAnalysis.entryContext
 */
export function formatContext(ctx: TradeContext): string {
    const adxLabel = ctx.adx15m > 25 ? 'trending' : 'ranging';
    return [
        `Market Regime: ${ctx.regime}`,
        `RSI 15m: ${ctx.rsi15m} | RSI 1h: ${ctx.rsi1h} | RSI 4h: ${ctx.rsi4h}`,
        `ADX 15m: ${ctx.adx15m} (${adxLabel})`,
        `Volume: ${ctx.volumeRatio15m}x avg`,
        `Trend 15m: ${ctx.trend15m}`,
        `Support: ${ctx.support15m} | Resistance: ${ctx.resistance15m}`,
    ].join('\n');
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

async function safeFetchOHLCV(
    adapter: ExchangeAdapter,
    symbol: string,
    timeframe: string,
    since: number,
    limit: number,
): Promise<CandleData[]> {
    try {
        return await adapter.fetchOHLCV(symbol, timeframe, since, limit);
    } catch (err) {
        logWarn(`[buildTradeContext] Failed to fetch ${symbol} ${timeframe}: ${err}`);
        return [];
    }
}

function calcSafeRSI(closes: number[]): number {
    if (closes.length < 15) return 50;
    try {
        const values = RSI.calculate({ period: 14, values: closes });
        return values[values.length - 1] ?? 50;
    } catch {
        return 50;
    }
}

function detectRegime(candles: CandleData[]): 'BULL' | 'BEAR' | 'SIDEWAYS' {
    if (candles.length < 20) return 'SIDEWAYS';

    const closes = candles.map(c => c.close);
    const recent = closes.slice(-10);

    // Check EMA relationship
    const ema50Values = EMA.calculate({ period: Math.min(50, closes.length), values: closes });
    const ema50 = ema50Values[ema50Values.length - 1] ?? closes[closes.length - 1];
    const currentPrice = closes[closes.length - 1];

    // Price vs EMA50
    const aboveEMA = currentPrice > ema50 * 1.02;
    const belowEMA = currentPrice < ema50 * 0.98;

    // Trend direction from recent closes
    const higherHighs = recent[recent.length - 1] > recent[0];
    const higherLows = recent[recent.length - 1] > recent[2];

    if (aboveEMA && higherHighs) return 'BULL';
    if (belowEMA && !higherHighs) return 'BEAR';
    return 'SIDEWAYS';
}

function detectTrend15m(candles: CandleData[]): string {
    if (candles.length < 5) return 'NEUTRAL';
    const closes = candles.map(c => c.close);
    const last5 = closes.slice(-5);
    const change = ((last5[4] - last5[0]) / last5[0]) * 100;

    if (change > 1) return 'UP';
    if (change < -1) return 'DOWN';
    return 'NEUTRAL';
}

function calcSupportResistance(candles: CandleData[]): { support: number; resistance: number } {
    if (candles.length < 10) {
        const last = candles[candles.length - 1];
        return { support: last?.close ?? 0, resistance: last?.close ?? 0 };
    }

    const lows = candles.map(c => c.low).slice(-20);
    const highs = candles.map(c => c.high).slice(-20);

    const support = Math.min(...lows);
    const resistance = Math.max(...highs);

    return { support, resistance };
}
