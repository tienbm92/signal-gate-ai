/**
 * Market Brief Builder — Tạo MarketBrief JSON từ raw data
 * Input: candle data + indicators + market context + open positions
 * Output: MarketBrief object cho AI agents đọc
 */

import { MarketBrief, IndicatorData, MarketContext, OpenPosition, TriggerResult, TimeframeSnapshot, RecentCandle } from '../types/market';
import { formatTimestamp } from '../utils/helpers';

/** Build MarketBrief từ các components */
export function buildMarketBrief(params: {
    symbol: string;
    timeframe: string;
    indicators: IndicatorData;
    marketContext: MarketContext;
    openPositions: OpenPosition[];
    triggers: TriggerResult[];
    multiTf?: TimeframeSnapshot[];
    recentCandles?: RecentCandle[];
    btcReference?: MarketBrief['btcReference'];
    suggestedDirection?: 'LONG' | 'SHORT';
    marketRegime?: MarketBrief['marketRegime'];
}): MarketBrief {
    const matchedTriggers = params.triggers.filter(t => t.matched);

    return {
        type: 'NEW_SIGNAL',
        symbol: params.symbol,
        timestamp: formatTimestamp(),
        timeframe: params.timeframe,
        triggersMatched: matchedTriggers.map(t => t.name),
        triggersCount: matchedTriggers.length,
        indicators: params.indicators,
        marketContext: params.marketContext,
        openPositions: params.openPositions,
        multiTf: params.multiTf,
        recentCandles: params.recentCandles,
        btcReference: params.btcReference,
        suggestedDirection: params.suggestedDirection,
        marketRegime: params.marketRegime,
    };
}

/** Format MarketBrief thành text ngắn gọn cho AI prompt */
export function briefToPromptText(brief: MarketBrief): string {
    const ind = brief.indicators;
    const ctx = brief.marketContext;

    const lines = [
        `📊 ${brief.symbol} | ${brief.timeframe} | ${brief.timestamp}`,
        `Triggers: ${brief.triggersMatched.join(', ')} (${brief.triggersCount})`,
        ``,
        `--- Indicators ---`,
        `RSI: ${ind.rsi.toFixed(1)} | ADX: ${ind.adx.toFixed(1)}`,
        `EMA50: ${ind.ema50.toFixed(2)} | EMA200: ${ind.ema200.toFixed(2)}`,
        `MACD: ${ind.macd.line.toFixed(4)} | Signal: ${ind.macd.signal.toFixed(4)} | Hist: ${ind.macd.histogram.toFixed(4)}`,
        `BB Width: ${ind.bbWidth.toFixed(2)}% | Upper: ${ind.bbUpper.toFixed(2)} | Lower: ${ind.bbLower.toFixed(2)}`,
        `Volume Ratio: ${ind.volumeRatio.toFixed(2)}x`,
    ];

    if (ind.stochastic) {
        lines.push(`Stochastic: K=${ind.stochastic.k.toFixed(1)} D=${ind.stochastic.d.toFixed(1)}`);
    }

    lines.push('');
    lines.push('--- Market Regime ---');
    lines.push(`Regime: ${brief.marketRegime ?? 'UNKNOWN'} | Suggested Direction: ${brief.suggestedDirection ?? 'NEUTRAL'}`);
    lines.push('');
    lines.push('--- Market Context ---');
    lines.push(`Funding Rate: ${(ctx.fundingRate * 100).toFixed(4)}%`);
    lines.push(`OI Change 1h: ${(ctx.openInterestChange1h * 100).toFixed(2)}%`);
    lines.push(`BTC Correlation 4h: ${(ctx.btcCorrelation4h * 100).toFixed(1)}%`);
    lines.push(`Orderbook Imbalance: ${(ctx.orderbookImbalance * 100).toFixed(1)}%`);

    // Multi-timeframe data — AI thấy toàn cảnh
    if (brief.multiTf && brief.multiTf.length > 0) {
        lines.push('');
        lines.push('--- Multi-Timeframe ---');
        for (const tf of brief.multiTf) {
            lines.push(`[${tf.timeframe}] ${tf.trend} | RSI: ${tf.rsi.toFixed(1)} | ADX: ${tf.adx.toFixed(1)} | MACD Hist: ${tf.macdHistogram.toFixed(4)} | BB: ${tf.bbWidth.toFixed(2)}% | Vol: ${tf.volumeRatio.toFixed(1)}x`);
        }
    }

    // BTC reference — cho AI đánh giá broad market
    if (brief.btcReference) {
        const btc = brief.btcReference;
        lines.push('');
        lines.push('--- BTC Reference ---');
        lines.push(`BTC: $${btc.price.toFixed(0)} | 1h: ${btc.change1h >= 0 ? '+' : ''}${btc.change1h.toFixed(2)}% | 4h: ${btc.change4h >= 0 ? '+' : ''}${btc.change4h.toFixed(2)}% | RSI: ${btc.rsi.toFixed(1)} | ${btc.trend}`);
    }

    // Recent candles — AI thấy price action gần nhất
    if (brief.recentCandles && brief.recentCandles.length > 0) {
        lines.push('');
        lines.push('--- Recent Price Action (last 5 candles) ---');
        for (const c of brief.recentCandles) {
            const dir = c.change >= 0 ? '▲' : '▼';
            lines.push(`${c.time} | O:${c.open.toFixed(2)} H:${c.high.toFixed(2)} L:${c.low.toFixed(2)} C:${c.close.toFixed(2)} | ${dir}${Math.abs(c.change).toFixed(2)}%`);
        }
    }

    if (brief.openPositions.length > 0) {
        lines.push('');
        lines.push('--- Open Positions ---');
        for (const pos of brief.openPositions) {
            const pnlSign = pos.pnlPct >= 0 ? '+' : '';
            lines.push(`${pos.symbol} ${pos.side} | Entry: ${pos.entry} | PnL: ${pnlSign}${pos.pnlPct.toFixed(2)}% | ${pos.durationHours.toFixed(1)}h`);
        }
    }

    // Performance context — AI học từ kết quả trước
    if (brief.performanceContext) {
        lines.push('');
        lines.push('--- Performance History ---');
        lines.push(brief.performanceContext);
    }

    return lines.join('\n');
}

/** Đánh giá severity level cho brief */
export function briefSeverity(brief: MarketBrief): 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' {
    const tc = brief.triggersCount;
    const rsi = brief.indicators.rsi;
    const adx = brief.indicators.adx;
    const volRatio = brief.indicators.volumeRatio;

    if (tc >= 4 && (rsi < 25 || rsi > 75) && volRatio > 2) { return 'CRITICAL'; }
    if (tc >= 3 && adx > 30) { return 'HIGH'; }
    if (tc >= 2) { return 'MEDIUM'; }
    return 'LOW';
}
