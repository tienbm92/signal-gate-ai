/**
 * Indicators Module — Wrapper cho technicalindicators library
 * Tính RSI, EMA, MACD, Bollinger Bands, ADX, Stochastic
 */

import { RSI, EMA, MACD, BollingerBands, ADX, Stochastic } from 'technicalindicators';
import { CandleData, IndicatorData } from '../types/market';

/** Tính toàn bộ indicators từ candle data */
export function calculateIndicators(candles: CandleData[]): IndicatorData {
    const closes = candles.map(c => c.close);
    const highs = candles.map(c => c.high);
    const lows = candles.map(c => c.low);
    const volumes = candles.map(c => c.volume);

    // RSI 14
    const rsiValues = RSI.calculate({ period: 14, values: closes });
    const rsi = rsiValues[rsiValues.length - 1] ?? 50;

    // EMA 50 & 200
    const ema50Values = EMA.calculate({ period: 50, values: closes });
    const ema200Values = EMA.calculate({ period: 200, values: closes });
    const ema50 = ema50Values[ema50Values.length - 1] ?? closes[closes.length - 1];
    const ema200 = ema200Values[ema200Values.length - 1] ?? closes[closes.length - 1];

    // MACD (12, 26, 9)
    const macdValues = MACD.calculate({
        fastPeriod: 12,
        slowPeriod: 26,
        signalPeriod: 9,
        SimpleMAOscillator: false,
        SimpleMASignal: false,
        values: closes,
    });
    const macdLast = macdValues[macdValues.length - 1];
    const macd = {
        line: macdLast?.MACD ?? 0,
        signal: macdLast?.signal ?? 0,
        histogram: macdLast?.histogram ?? 0,
    };

    // Bollinger Bands (20, 2)
    const bbValues = BollingerBands.calculate({
        period: 20,
        stdDev: 2,
        values: closes,
    });
    const bbLast = bbValues[bbValues.length - 1];
    const bbUpper = bbLast?.upper ?? 0;
    const bbLower = bbLast?.lower ?? 0;
    const bbMiddle = bbLast?.middle ?? 0;
    const bbWidth = bbMiddle > 0
        ? ((bbUpper - bbLower) / bbMiddle) * 100
        : 0;

    // ADX (14)
    const adxValues = ADX.calculate({
        period: 14,
        close: closes,
        high: highs,
        low: lows,
    });
    const adx = adxValues[adxValues.length - 1]?.adx ?? 0;

    // Volume ratio (current vs 20-period average)
    const recentVolumes = volumes.slice(-20);
    const avgVolume = recentVolumes.reduce((a, b) => a + b, 0) / recentVolumes.length;
    const volumeRatio = avgVolume > 0
        ? volumes[volumes.length - 1] / avgVolume
        : 1;

    // Stochastic (14, 3, 3) — optional
    let stochastic: { k: number; d: number } | undefined;
    if (candles.length >= 14) {
        const stochValues = Stochastic.calculate({
            period: 14,
            signalPeriod: 3,
            high: highs,
            low: lows,
            close: closes,
        });
        const stochLast = stochValues[stochValues.length - 1];
        if (stochLast) {
            stochastic = { k: stochLast.k, d: stochLast.d };
        }
    }

    return {
        rsi,
        ema50,
        ema200,
        macd,
        adx,
        volumeRatio,
        bbWidth,
        bbUpper,
        bbLower,
        bbMiddle,
        stochastic,
    };
}

/** Quick RSI check — dùng cho trigger scan nhanh */
export function quickRsi(closes: number[], period: number = 14): number {
    const values = RSI.calculate({ period, values: closes });
    return values[values.length - 1] ?? 50;
}

/** EMA cross check */
export function isEmaCross(closes: number[], fast: number = 50, slow: number = 200): {
    crossed: boolean;
    direction: 'bullish' | 'bearish' | 'none';
} {
    const emaFast = EMA.calculate({ period: fast, values: closes });
    const emaSlow = EMA.calculate({ period: slow, values: closes });

    if (emaFast.length < 2 || emaSlow.length < 2) {
        return { crossed: false, direction: 'none' };
    }

    const currFast = emaFast[emaFast.length - 1];
    const prevFast = emaFast[emaFast.length - 2];
    const currSlow = emaSlow[emaSlow.length - 1];
    const prevSlow = emaSlow[emaSlow.length - 2];

    if (prevFast <= prevSlow && currFast > currSlow) {
        return { crossed: true, direction: 'bullish' };
    }
    if (prevFast >= prevSlow && currFast < currSlow) {
        return { crossed: true, direction: 'bearish' };
    }

    return { crossed: false, direction: 'none' };
}
