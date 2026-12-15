/**
 * Signal evidence detectors for gate scoring.
 * Source: docs/architecture/scoring-system/layer3-signal-quality.md
 */

export interface SignalDataContext {
    rsi: number;
    macdLine: number;
    macdSignal: number;
    macdHistogram: number;
    volume: number;
    volumeAvg20: number;
    price: number;
    ema50: number;
    ema200: number;
    supportLevel?: number;
    resistanceLevel?: number;
    patterns?: string[];
    tf15mSignal?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    tf1hSignal?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    tf4hSignal?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    // Phase 2 evidence fields (winrate-improvement-phase2.md)
    btcChange4h?: number;           // BTC 4h price change %
    symbolDirection?: 'BULLISH' | 'BEARISH';  // Signal direction for correlation check
    atr14?: number;                  // ATR(14) absolute value
    atr14Pct?: number;              // ATR(14) / price * 100
    avgAtr14Pct20d?: number;        // 20-day average of ATR(14)%
    adx14?: number;                  // ADX(14) trend strength
    fundingRate?: number;           // Current funding rate (per 8h)
}

export function rsiEvidence(ctx: SignalDataContext, weight: number): { score: number; triggered: boolean; value: number } {
    // RSI < 30 = oversold (bullish signal), RSI > 70 = overbought (bearish signal)
    if (ctx.rsi < 30) return { score: 10, triggered: true, value: ctx.rsi };
    if (ctx.rsi < 40) return { score: 7, triggered: true, value: ctx.rsi };
    if (ctx.rsi > 70) return { score: 10, triggered: true, value: ctx.rsi };
    if (ctx.rsi > 60) return { score: 5, triggered: true, value: ctx.rsi };
    return { score: 0, triggered: false, value: ctx.rsi };
}

export function macdEvidence(ctx: SignalDataContext, weight: number): { score: number; triggered: boolean; value: number } {
    const cross = ctx.macdLine > ctx.macdSignal;
    const strength = Math.abs(ctx.macdHistogram);
    if (strength > 0.5) return { score: 10, triggered: true, value: ctx.macdHistogram };
    if (cross && strength > 0.1) return { score: 7, triggered: true, value: ctx.macdHistogram };
    return { score: 0, triggered: false, value: ctx.macdHistogram };
}

export function volumeEvidence(ctx: SignalDataContext, weight: number): { score: number; triggered: boolean; value: number } {
    const ratio = ctx.volumeAvg20 > 0 ? ctx.volume / ctx.volumeAvg20 : 1;
    if (ratio > 3) return { score: 10, triggered: true, value: ratio };
    if (ratio > 2) return { score: 7, triggered: true, value: ratio };
    if (ratio > 1.5) return { score: 4, triggered: true, value: ratio };
    return { score: 0, triggered: false, value: ratio };
}

export function srProximityEvidence(ctx: SignalDataContext, weight: number): { score: number; triggered: boolean; value: number } {
    if (!ctx.supportLevel && !ctx.resistanceLevel) return { score: 0, triggered: false, value: 0 };
    const distSupport = ctx.supportLevel ? Math.abs(ctx.price - ctx.supportLevel) / ctx.price : 1;
    const distResistance = ctx.resistanceLevel ? Math.abs(ctx.price - ctx.resistanceLevel) / ctx.price : 1;
    const minDist = Math.min(distSupport, distResistance);
    if (minDist < 0.02) return { score: 10, triggered: true, value: minDist };
    if (minDist < 0.05) return { score: 7, triggered: true, value: minDist };
    if (minDist < 0.10) return { score: 4, triggered: true, value: minDist };
    return { score: 0, triggered: false, value: minDist };
}

export function patternEvidence(ctx: SignalDataContext, weight: number): { score: number; triggered: boolean; value: number } {
    const count = ctx.patterns?.length ?? 0;
    if (count >= 2) return { score: 10, triggered: true, value: count };
    if (count === 1) return { score: 6, triggered: true, value: count };
    return { score: 0, triggered: false, value: 0 };
}

export function timeframeAlignmentEvidence(ctx: SignalDataContext, weight: number): { score: number; triggered: boolean; value: number } {
    const signals = [ctx.tf15mSignal, ctx.tf1hSignal, ctx.tf4hSignal].filter(s => s && s !== 'NEUTRAL');
    if (signals.length >= 3) {
        const allSame = signals.every(s => s === signals[0]);
        if (allSame) return { score: 10, triggered: true, value: 3 };
        return { score: 5, triggered: true, value: signals.length };
    }
    if (signals.length >= 2) {
        const bullish = signals.filter(s => s === 'BULLISH').length;
        const bearish = signals.filter(s => s === 'BEARISH').length;
        if (bullish >= 2 || bearish >= 2) return { score: 7, triggered: true, value: signals.length };
        return { score: 3, triggered: true, value: signals.length };
    }
    return { score: 0, triggered: false, value: signals.length };
}

// ─── Phase 2 Evidence Functions (winrate-improvement-phase2.md) ───────────

/**
 * BTC Correlation Evidence — altcoin phụ thuộc BTC 80%+.
 * Score cao khi BTC direction aligns với symbol direction.
 * Score thấp khi BTC đi ngược hướng.
 *
 * @param ctx SignalDataContext với btcChange4h và symbolDirection
 * @param weight Evidence weight (không dùng trực tiếp, scoringEngine apply sau)
 */
export function btcCorrelationEvidence(ctx: SignalDataContext, weight: number): { score: number; triggered: boolean; value: number } {
    if (ctx.btcChange4h === undefined || ctx.symbolDirection === undefined) {
        return { score: 0, triggered: false, value: 0 };
    }

    const btcIsBullish = ctx.btcChange4h > 0;
    const btcIsBearish = ctx.btcChange4h < 0;
    const symbolIsBullish = ctx.symbolDirection === 'BULLISH';
    const symbolIsBearish = ctx.symbolDirection === 'BEARISH';

    // Direction alignment check
    const aligned = (symbolIsBullish && btcIsBullish) || (symbolIsBearish && btcIsBearish);
    const conflicted = (symbolIsBullish && btcIsBearish) || (symbolIsBearish && btcIsBullish);

    if (aligned && Math.abs(ctx.btcChange4h) > 1) {
        // Strong alignment — BTC moving >1% cùng hướng
        return { score: 10, triggered: true, value: ctx.btcChange4h };
    }
    if (aligned && Math.abs(ctx.btcChange4h) > 0.5) {
        // Moderate alignment — BTC moving >0.5% cùng hướng
        return { score: 7, triggered: true, value: ctx.btcChange4h };
    }
    if (aligned) {
        // Weak alignment — BTC flat/slight cùng hướng
        return { score: 4, triggered: true, value: ctx.btcChange4h };
    }
    if (conflicted && Math.abs(ctx.btcChange4h) > 1) {
        // Strong conflict — BTC moving >1% ngược hướng (rất nguy hiểm)
        return { score: 0, triggered: true, value: ctx.btcChange4h };
    }
    if (conflicted) {
        // Weak conflict — BTC ngược hướng nhẹ
        return { score: 2, triggered: true, value: ctx.btcChange4h };
    }
    // BTC flat — neutral, không hỗ trợ không phản đối
    return { score: 3, triggered: false, value: ctx.btcChange4h };
}

/**
 * Volatility Regime Evidence — ATR(14)% so với avg 20-day.
 * High vol = high risk, score thấp hơn.
 * Low/stable vol = score cao hơn.
 *
 * @param ctx SignalDataContext với atr14Pct và avgAtr14Pct20d
 * @param weight Evidence weight
 */
export function volatilityRegimeEvidence(ctx: SignalDataContext, weight: number): { score: number; triggered: boolean; value: number } {
    if (ctx.atr14Pct === undefined || ctx.avgAtr14Pct20d === undefined || ctx.avgAtr14Pct20d === 0) {
        return { score: 0, triggered: false, value: 0 };
    }

    const volRatio = ctx.atr14Pct / ctx.avgAtr14Pct20d;

    // Low volatility — stable, predictable
    if (volRatio < 0.7) {
        return { score: 10, triggered: true, value: volRatio };
    }
    // Normal volatility — acceptable
    if (volRatio < 1.2) {
        return { score: 7, triggered: true, value: volRatio };
    }
    // Elevated volatility — cautious
    if (volRatio < 1.8) {
        return { score: 4, triggered: true, value: volRatio };
    }
    // Extreme volatility — high risk
    if (volRatio < 2.5) {
        return { score: 2, triggered: true, value: volRatio };
    }
    // Very extreme — avoid
    return { score: 0, triggered: true, value: volRatio };
}

/**
 * ADX Trend Strength Evidence — ADX(14) đo trend strength.
 * ADX > 25 = strong trend (entry cùng trend đáng tin).
 * ADX < 20 = weak/no trend (choppy market, ít đáng tin).
 *
 * @param ctx SignalDataContext với adx14
 * @param weight Evidence weight
 */
export function adxTrendStrengthEvidence(ctx: SignalDataContext, weight: number): { score: number; triggered: boolean; value: number } {
    if (ctx.adx14 === undefined) {
        return { score: 0, triggered: false, value: 0 };
    }

    const adx = ctx.adx14;

    // Strong trend — high confidence
    if (adx > 40) {
        return { score: 10, triggered: true, value: adx };
    }
    // Moderate-strong trend
    if (adx > 30) {
        return { score: 8, triggered: true, value: adx };
    }
    // Decent trend
    if (adx > 25) {
        return { score: 6, triggered: true, value: adx };
    }
    // Weak trend — choppy
    if (adx > 20) {
        return { score: 3, triggered: true, value: adx };
    }
    // No trend — very choppy, risky
    return { score: 0, triggered: false, value: adx };
}

/**
 * Funding Rate Signal Evidence — funding rate cao = overleveraged.
 * Funding dương cao = longs overleveraged → potential reversal.
 * Funding âm cao = shorts overleveraged → potential squeeze.
 * Funding near zero = healthy.
 *
 * @param ctx SignalDataContext với fundingRate
 * @param weight Evidence weight
 */
export function fundingRateEvidence(ctx: SignalDataContext, weight: number): { score: number; triggered: boolean; value: number } {
    if (ctx.fundingRate === undefined) {
        return { score: 0, triggered: false, value: 0 };
    }

    const rate = ctx.fundingRate;
    const absRate = Math.abs(rate);

    // Near zero funding — healthy market
    if (absRate < 0.005) {
        return { score: 8, triggered: true, value: rate };
    }
    // Normal funding — acceptable
    if (absRate < 0.01) {
        return { score: 6, triggered: true, value: rate };
    }
    // Elevated funding — caution
    if (absRate < 0.03) {
        return { score: 4, triggered: true, value: rate };
    }
    // High funding — potential reversal
    if (absRate < 0.05) {
        return { score: 2, triggered: true, value: rate };
    }
    // Extreme funding — very risky, likely squeeze/reversal
    return { score: 0, triggered: true, value: rate };
}
