/**
 * SymbolFilter — Lọc và xếp hạng symbols trước khi scan
 * 
 * Lấy ý tưởng từ katfather_trade/symbol/symbol_filter.py:
 * - Fetch tickers (bulk, 1 API call) → lọc volume, change
 * - Fetch klines + funding per symbol → tính ATR, RSI
 * - Score: volume + funding + ATR + RSI → ranked list
 * 
 * Code filter thuần — $0 LLM cost, thay thế AI Scout Agent
 */

import type { ExchangeAdapter } from '../adapters/types';
import { RSI } from 'technicalindicators';
import type { SymbolFilterConfig, FilterResult, FilterScore, CandleData } from '../types/market';
import { logInfo, logWarn, logError } from '../observation/logger';
import { sleep, withTimeout } from '../utils/helpers';

/** Default filter configs — inspired by FILTER_4H / FILTER_1H trong katfather_trade */
export const FILTER_4H: SymbolFilterConfig = {
    minVolumeUsdt: 5_000_000,      // Giảm từ 20M → 5M để mở rộng pool symbols
    maxFundingRate: 0.02,
    minAtrPercent: 0.015,          // Giảm từ 3% → 1.5% để bắt nhiều biến động hơn
    maxRsi: 95,                    // Mở rộng khoảng RSI
    minRsi: 5,
    topN: 20,
};

export const FILTER_1H: SymbolFilterConfig = {
    minVolumeUsdt: 3_000_000,      // Giảm từ 10M → 3M
    maxFundingRate: 0.02,
    minAtrPercent: 0.01,           // Giảm từ 2% → 1%
    maxRsi: 90,                    // Giữ nguyên
    minRsi: 10,
    topN: 10,
};

export class SymbolFilter {
    private adapter: ExchangeAdapter;

    constructor(adapter: ExchangeAdapter) {
        this.adapter = adapter;
    }

    /**
     * Lọc symbols theo config (1 timeframe)
     * Flow: fetchTickers → lọc volume → fetch klines+funding per symbol → ATR/RSI → score → rank
     */
    async filter(
        config: SymbolFilterConfig,
        timeframe: string,
        baseSymbols: string[] = [],
    ): Promise<FilterResult> {
        const startTime = Date.now();
        const excluded: Record<string, string> = {};
        const scores: Record<string, FilterScore> = {};

        try {
            // Step 1: Bulk fetch tickers (1 API call)
            logInfo(`[SymbolFilter] Fetching tickers...`);
            const tickers = await this.adapter.fetchTickers();

            // Step 2: Pre-filter → chỉ USDT perpetual + volume đủ
            const candidates: Array<{ symbol: string; volume: number; lastPrice: number }> = [];
            for (const [rawSymbol, ticker] of Object.entries(tickers)) {
                if (!rawSymbol.endsWith('USDT') && !rawSymbol.endsWith('/USDT:USDT')) { continue; }

                const symbol = this.normalizeSymbol(rawSymbol);
                const volume = ticker.quoteVolume ?? 0;

                if (volume < config.minVolumeUsdt) {
                    excluded[symbol] = 'Volume quá thấp';
                    continue;
                }

                candidates.push({
                    symbol,
                    volume,
                    lastPrice: ticker.lastPrice ?? 0,
                });
            }

            logInfo(`[SymbolFilter] ${candidates.length} candidates sau volume filter`);

            // Step 3: Chi tiết per symbol — klines + funding với TIMEOUT
            const validScores: FilterScore[] = [];
            let processed = 0;
            const batchSize = 20; // Log progress mỗi 20 symbols
            const SYMBOL_TIMEOUT_MS = 8_000; // 8s timeout per symbol — tránh 1 symbol chết làm treo chain

            for (const cand of candidates) {
                try {
                    // Wrap evaluateSymbol trong timeout — nếu quá 8s → skip symbol này
                    const score = await withTimeout(
                        this.evaluateSymbol(
                            cand.symbol, cand.volume, cand.lastPrice, config, timeframe,
                        ),
                        SYMBOL_TIMEOUT_MS,
                        `Symbol ${cand.symbol} timeout after ${SYMBOL_TIMEOUT_MS}ms`,
                    );

                    if (score) {
                        validScores.push(score);
                        scores[score.symbol] = score;
                    }
                } catch (err) {
                    const msg = err instanceof Error ? err.message : String(err);
                    // Log warning nhưng KHÔNG stop — tiếp tục symbol sau
                    logWarn(`[SymbolFilter] ${cand.symbol}: ${msg.slice(0, 100)}`);
                    excluded[cand.symbol] = `Lỗi: ${msg.slice(0, 80)}`;
                }

                processed++;
                // Progress log mỗi 20 symbols
                if (processed % batchSize === 0) {
                    logInfo(`[SymbolFilter] Progress: ${processed}/${candidates.length} (${Math.round(processed / candidates.length * 100)}%) — ${validScores.length} passed`);
                }

                // Rate limit: delay giữa các symbol (giữ 200ms để tránh rate limit exchange)
                await sleep(200);
            }

            // Step 4: Xếp hạng theo score
            validScores.sort((a, b) => b.score - a.score);

            // Step 5: Merge baseSymbols (luôn ưu tiên) + top N
            const topSymbols = validScores.slice(0, config.topN).map(s => s.symbol);
            const merged = [...new Set([...baseSymbols, ...topSymbols])];

            const filterTimeMs = Date.now() - startTime;
            logInfo(`[SymbolFilter] Hoàn tất: ${merged.length} symbols (${filterTimeMs}ms)`);

            return {
                symbols: merged,
                scores,
                excluded,
                metadata: {
                    totalConsidered: Object.keys(tickers).length,
                    totalPassed: validScores.length,
                    totalExcluded: Object.keys(excluded).length,
                    filterTimeMs,
                },
            };
        } catch (err) {
            logError('[SymbolFilter] Filter failed', err);
            // Fallback: trả về baseSymbols
            return {
                symbols: baseSymbols,
                scores: {},
                excluded: {},
                metadata: {
                    totalConsidered: 0,
                    totalPassed: 0,
                    totalExcluded: 0,
                    filterTimeMs: Date.now() - startTime,
                },
            };
        }
    }

    /**
     * Multi-pass filter — lọc 4h trước, rồi 1h (giống katfather_trade)
     * Kết quả: danh sách symbols chất lượng cao nhất
     */
    async multiPassFilter(
        primaryConfig: SymbolFilterConfig,
        confirmConfig: SymbolFilterConfig,
        primaryTimeframe: string,
        confirmTimeframe: string,
        baseSymbols: string[] = [],
    ): Promise<FilterResult> {
        // Pass 1: Lọc rộng (4h)
        logInfo('[SymbolFilter] === Pass 1: Lọc khung lớn ===');
        const pass1 = await this.filter(primaryConfig, primaryTimeframe, baseSymbols);
        logInfo(`[SymbolFilter] Pass 1: ${pass1.symbols.length} symbols`);

        if (pass1.symbols.length === 0) { return pass1; }

        // Pass 2: Lọc hẹp (1h) — chỉ từ kết quả pass 1
        logInfo('[SymbolFilter] === Pass 2: Lọc khung nhỏ ===');
        const pass2 = await this.filter(confirmConfig, confirmTimeframe, baseSymbols);

        // Intersect: chỉ giữ symbols qua cả 2 pass
        const pass1Set = new Set(pass1.symbols);
        const finalSymbols = pass2.symbols.filter(s => pass1Set.has(s) || baseSymbols.includes(s));

        // Merge scores (lấy pass2 scores, enriched)
        const mergedScores = { ...pass1.scores, ...pass2.scores };

        return {
            symbols: finalSymbols.length > 0 ? finalSymbols : baseSymbols,
            scores: mergedScores,
            excluded: { ...pass1.excluded, ...pass2.excluded },
            metadata: {
                totalConsidered: pass1.metadata.totalConsidered,
                totalPassed: finalSymbols.length,
                totalExcluded: pass1.metadata.totalExcluded + pass2.metadata.totalExcluded,
                filterTimeMs: pass1.metadata.filterTimeMs + pass2.metadata.filterTimeMs,
            },
        };
    }

    /**
     * Evaluate 1 symbol — fetch klines, tính ATR/RSI, check thresholds
     * Trả null nếu bị loại
     */
    private async evaluateSymbol(
        symbol: string,
        volumeUsdt: number,
        lastPrice: number,
        config: SymbolFilterConfig,
        timeframe: string,
    ): Promise<FilterScore | null> {
        // Fetch klines với timeout
        const candles = await this.adapter.fetchOHLCV(symbol, timeframe, undefined, 100);
        if (candles.length < 20) {
            logWarn(`[SymbolFilter] ${symbol}: insufficient candles (${candles.length})`);
            return null;
        }

        const closes = candles.map(c => c.close);
        const highs = candles.map(c => c.high);
        const lows = candles.map(c => c.low);

        // ATR (14 periods)
        const atr = this.computeAtr(candles, 14);
        const relativeAtr = atr && lastPrice > 0 ? atr / lastPrice : 0;

        if (relativeAtr < config.minAtrPercent) {
            return null; // ATR quá thấp — thiếu biến động
        }

        // RSI (14 periods)
        const rsiValues = RSI.calculate({ period: 14, values: closes });
        const rsi = rsiValues[rsiValues.length - 1] ?? 50;

        if (rsi < config.minRsi || rsi > config.maxRsi) {
            return null; // RSI ngoài phạm vi
        }

        // Funding rate
        let fundingRate = 0;
        try {
            const funding = await this.adapter.fetchFundingRate?.(symbol);
            fundingRate = funding?.fundingRate ?? 0;
        } catch { /* ignore — funding không phải lúc nào cũng có */ }

        if (Math.abs(fundingRate) > config.maxFundingRate) {
            return null; // Funding quá cao
        }

        // Compute score (0-100) — giống katfather_trade
        const score = this.computeScore(volumeUsdt, fundingRate, relativeAtr, rsi);

        return {
            symbol,
            volumeUsdt,
            fundingRate,
            atr: atr ?? 0,
            relativeAtr,
            rsi,
            lastPrice,
            score,
        };
    }

    /**
     * Tính ATR từ OHLCV (giống compute_atr_klines trong katfather_trade)
     */
    private computeAtr(candles: CandleData[], period: number = 14): number | null {
        const trs: number[] = [];
        for (let i = 1; i < candles.length; i++) {
            const high = candles[i].high;
            const low = candles[i].low;
            const prevClose = candles[i - 1].close;
            const tr = Math.max(
                high - low,
                Math.abs(high - prevClose),
                Math.abs(low - prevClose),
            );
            trs.push(tr);
        }
        if (trs.length < period) { return null; }
        const recentTrs = trs.slice(-period);
        return recentTrs.reduce((sum, v) => sum + v, 0) / period;
    }

    /**
     * Score 0-100 — ported from katfather_trade compute_score()
     * Volume: 30đ | Funding: 15đ | ATR: 20đ | RSI balance: 20đ | Reserve: 15đ
     */
    private computeScore(
        volumeUsdt: number,
        fundingRate: number,
        relativeAtr: number,
        rsi: number,
    ): number {
        let score = 0;

        // Volume: max 30đ — volume/$100M
        score += Math.min(volumeUsdt / 1e8, 1) * 30;

        // Funding: gần 0 → max 15đ
        score += Math.max(0, 1 - Math.abs(fundingRate) / 0.01) * 15;

        // ATR: biến động cao → max 20đ (relative ATR max 10%)
        score += Math.min(relativeAtr / 0.10, 1) * 20;

        // RSI balance: gần 50 → max 20đ
        const rsiScore = 1 - Math.abs(rsi - 50) / 50;
        score += Math.max(0, rsiScore) * 20;

        // Reserve: 15đ bonus cho symbols có ATR + volume tốt đồng thời
        if (relativeAtr > 0.02 && volumeUsdt > 50_000_000) {
            score += 15;
        }

        return Math.round(score * 100) / 100;
    }

    private normalizeSymbol(symbol: string): string {
        return symbol.replace(/\/USDT:USDT$/, 'USDT').replace(/\//, '');
    }

    /** MEMORY FIX: Clear any cached data — stub for interface consistency */
    async clearCaches(): Promise<void> {
        // SymbolFilter không có caches — data được fetch trực tiếp mỗi cycle
    }
}
