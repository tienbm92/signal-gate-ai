/**
 * Scanner Module — Quét thị trường, tính indicators, check triggers
 * Sử dụng ccxt để fetch market data + technicalindicators để tính
 * Output: TriggerResult[] → nếu đủ triggers → tạo MarketBrief
 */

import type { ExchangeAdapter } from '../adapters/types';
import { CandleData, TriggerResult, MarketContext, OpenPosition, SymbolCandidate, TimeframeSnapshot, RecentCandle } from '../types/market';
import { ScannerConfig } from '../types/config';
import { calculateIndicators, quickRsi, isEmaCross } from './indicators';
import { buildMarketBrief } from './marketBrief';
import { logInfo, logWarn, logError } from '../observation/logger';
import { sleep } from '../utils/helpers';
import type { MarketBrief } from '../types/market';
import type { Database } from '../memory/database';
import { MarketDataStore } from '../market/marketDataStore';

export class Scanner {
    private adapter: ExchangeAdapter;
    private config: ScannerConfig;
    private database?: Database;
    private marketDataStore?: MarketDataStore;

    // Position cache — tránh gọi fetchPositions nhiều lần/cycle
    private positionCache: OpenPosition[] | null = null;
    private positionCacheTime = 0;
    private static readonly POSITION_CACHE_TTL_MS = 10_000; // 10s

    /** Expose adapter cho các modules khác sử dụng chung */
    get exchangeAdapter(): ExchangeAdapter { return this.adapter; }

    constructor(config: ScannerConfig, adapter: ExchangeAdapter, database?: Database) {
        this.config = config;
        this.adapter = adapter;
        this.database = database;
    }

    /** Set database instance — dùng để sync positions từ DB */
    setDatabase(database: Database): void {
        this.database = database;
    }

    /** Set MarketDataStore — dùng cho cached market data fetch */
    setMarketDataStore(store: MarketDataStore): void {
        this.marketDataStore = store;
    }

    /** Pre-load markets — gọi 1 lần khi activate, tránh timeout lần đầu */
    async loadMarketsIfNeeded(): Promise<void> {
        try {
            logInfo('[Scanner] Initializing adapter...');
            await this.adapter.initialize();
            logInfo(`[Scanner] Adapter initialized: ${this.adapter.getAvailableSymbols().length} symbols`);
        } catch (err) {
            logWarn(`[Scanner] initialize failed — sẽ retry khi cần: ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    /** Fetch OHLCV candles — uses MarketDataStore cache if available */
    async fetchCandles(symbol: string, timeframe: string, limit: number = 300): Promise<CandleData[]> {
        try {
            if (this.marketDataStore) {
                const ttlMs = this.timeframeToTtlMs(timeframe);
                return await this.marketDataStore.get('ohlcv', symbol, { timeframe, limit, ttlMs });
            }
            return await this.adapter.fetchOHLCV(symbol, timeframe, undefined, limit);
        } catch (err) {
            logError(`[Scanner] fetchCandles failed: ${symbol} ${timeframe}`, err);
            return [];
        }
    }

    /** Convert timeframe to TTL in milliseconds for cache */
    private timeframeToTtlMs(timeframe: string): number {
        const match = timeframe.match(/^(\d+)([mhdw])$/);
        if (!match) return 300_000; // default 5min
        const [, num, unit] = match;
        const minutes = parseInt(num) * (unit === 'm' ? 1 : unit === 'h' ? 60 : unit === 'd' ? 1440 : 10080);
        // TTL = 1× timeframe duration, min 60s, max 4h
        return Math.min(Math.max(minutes * 60 * 1000, 60_000), 14_400_000);
    }

    /** Fetch market context (funding, OI, orderbook imbalance) — uses cache */
    async fetchMarketContext(symbol: string): Promise<MarketContext> {
        try {
            // Funding rate — cached 8h
            let fundingRate = 0;
            try {
                if (this.marketDataStore) {
                    const data = await this.marketDataStore.get('funding', symbol, { ttlMs: 28_800_000 });
                    fundingRate = data?.fundingRate ?? 0;
                } else {
                    const funding = await this.adapter.fetchFundingRate?.(symbol);
                    fundingRate = funding?.fundingRate ?? 0;
                }
            } catch { /* ignore */ }

            // Orderbook imbalance — cached 5s
            let orderbookImbalance = 0;
            try {
                if (this.marketDataStore) {
                    const ob = await this.marketDataStore.get('orderbook', symbol, { depth: 10, ttlMs: 5_000 });
                    const bidVol = ob.bids.reduce((sum: number, b: [number, number]) => sum + (b[1] ?? 0), 0);
                    const askVol = ob.asks.reduce((sum: number, a: [number, number]) => sum + (a[1] ?? 0), 0);
                    const total = bidVol + askVol;
                    orderbookImbalance = total > 0 ? (bidVol - askVol) / total : 0;
                } else {
                    const ob = await this.adapter.fetchOrderbook(symbol, 10);
                    const bidVol = ob.bids.reduce((sum, b) => sum + (b[1] ?? 0), 0);
                    const askVol = ob.asks.reduce((sum, a) => sum + (a[1] ?? 0), 0);
                    const total = bidVol + askVol;
                    orderbookImbalance = total > 0 ? (bidVol - askVol) / total : 0;
                }
            } catch { /* ignore */ }

            // Open Interest change 1h — cached 5min
            await sleep(500);
            let openInterestChange1h = 0;
            try {
                openInterestChange1h = await this.fetchOpenInterestChange1h(symbol);
            } catch { /* ignore */ }

            // BTC correlation 4h — candles cached 1h
            await sleep(300);
            let btcCorrelation4h = 0;
            try {
                const btcCandles = await this.fetchCandles('BTC/USDT:USDT', '4h', 24);
                const symbolCandles = await this.fetchCandles(symbol, '4h', 24);
                if (btcCandles.length >= 24 && symbolCandles.length >= 24) {
                    btcCorrelation4h = this.calculateCorrelation(
                        btcCandles.map(c => c.close),
                        symbolCandles.map(c => c.close),
                    );
                }
            } catch { /* ignore */ }

            return {
                fundingRate,
                openInterestChange1h,
                btcCorrelation4h,
                orderbookImbalance,
            };
        } catch (err) {
            logError(`[Scanner] fetchMarketContext failed: ${symbol}`, err);
            return {
                fundingRate: 0,
                openInterestChange1h: 0,
                btcCorrelation4h: 0,
                orderbookImbalance: 0,
            };
        }
    }

    /** Fetch OI change 1h — uses cache if available */
    private async fetchOpenInterestChange1h(symbol: string): Promise<number> {
        try {
            let hist: any;
            if (this.marketDataStore) {
                hist = await this.marketDataStore.get('openInterest', symbol, { period: '5m', limit: 12, ttlMs: 300_000 });
            } else {
                hist = await this.adapter.fetchOpenInterestHist?.(symbol, '5m', 12);
            }

            if (hist && hist.length >= 2) {
                const oldestOI = parseFloat(hist[0].sumOpenInterest);
                const currentOI = parseFloat(hist[hist.length - 1].sumOpenInterest);
                return oldestOI > 0 ? (currentOI - oldestOI) / oldestOI : 0;
            }
        } catch (err) {
            logWarn(`[Scanner] fetchOpenInterestChange1h failed for ${symbol}: ${err instanceof Error ? err.message : String(err)}`);
        }
        return 0;
    }

    /** Calculate Pearson correlation between two price series */
    private calculateCorrelation(x: number[], y: number[]): number {
        const n = Math.min(x.length, y.length);
        if (n < 5) return 0;

        const dx = x.slice(-n);
        const dy = y.slice(-n);

        // Convert to returns (pct changes)
        const rx: number[] = [];
        const ry: number[] = [];
        for (let i = 1; i < dx.length; i++) {
            if (dx[i - 1] !== 0) rx.push((dx[i] - dx[i - 1]) / dx[i - 1]);
            if (dy[i - 1] !== 0) ry.push((dy[i] - dy[i - 1]) / dy[i - 1]);
        }

        const m = Math.min(rx.length, ry.length);
        if (m < 3) return 0; // Need at least 3 data points

        const meanX = rx.reduce((a, b) => a + b, 0) / m;
        const meanY = ry.reduce((a, b) => a + b, 0) / m;

        let cov = 0, varX = 0, varY = 0;
        for (let i = 0; i < m; i++) {
            const diffX = rx[i] - meanX;
            const diffY = ry[i] - meanY;
            cov += diffX * diffY;
            varX += diffX * diffX;
            varY += diffY * diffY;
        }

        const denom = Math.sqrt(varX * varY);
        return denom > 0 ? cov / denom : 0;
    }

    /** Fetch account balance (USDT) */
    async fetchBalance(): Promise<{ totalUsd: number; freeUsd: number; usedUsd: number }> {
        const balance = await this.adapter.fetchBalance();
        return {
            totalUsd: balance.total,
            freeUsd: balance.free,
            usedUsd: balance.used,
        };
    }

    /** Fetch open positions (cached 10s — tránh rate limit) — ưu tiên đọc từ DB */
    async fetchOpenPositions(): Promise<OpenPosition[]> {
        // Return cache nếu còn fresh
        const now = Date.now();
        if (this.positionCache && (now - this.positionCacheTime) < Scanner.POSITION_CACHE_TTL_MS) {
            return this.positionCache;
        }

        // Ưu tiên đọc từ DB trước (đã sync từ startup)
        if (this.database) {
            try {
                const dbPositions = await this.database.getOpenPositions();

                // FIX: Also check trade_records for OPEN trades that may be missing from open_positions.
                // This can happen when a position is created via the entry flow but the open_positions
                // sync fails or is skipped — the trade still exists in trade_records as OPEN.
                // Without this, those positions are invisible to SLGuardian and the monitor.
                const openTrades = await this.database.getOpenTrades();
                const positionKeys = new Set<string>(dbPositions.map(p => `${p.symbol}_${p.side}`));

                const missingTrades: OpenPosition[] = [];
                for (const trade of openTrades) {
                    const key = `${trade.symbol}_${trade.side}`;
                    if (!positionKeys.has(key)) {
                        // trade_records has 'amount' column but TradeRow interface doesn't expose it
                        const amount = (trade as any).amount ?? 0;
                        logWarn(`[Scanner] Open trade ${trade.symbol} ${trade.side} missing from open_positions — adding from trade_records`);
                        missingTrades.push({
                            symbol: trade.symbol,
                            side: trade.side,
                            entry: trade.entry_price,
                            current: trade.entry_price, // Sẽ được cập nhật từ exchange
                            quantity: amount,
                            leverage: trade.leverage,
                            pnlPct: 0,
                            durationHours: 0,
                            stopLossPrice: trade.stop_loss ?? undefined,
                            takeProfitPrice: trade.take_profit ?? undefined,
                        });
                        // Also sync to open_positions so this doesn't repeat
                        try {
                            await this.database.upsertPosition({
                                id: key,
                                symbol: trade.symbol,
                                side: trade.side,
                                size: amount,
                                entry_price: trade.entry_price,
                                leverage: trade.leverage,
                                stop_loss: trade.stop_loss ?? null,
                                take_profit: trade.take_profit ?? null,
                                unrealized_pnl_pct: 0,
                                opened_at: trade.opened_at,
                                exchange: 'binance',
                                prediction_id: `syn_${trade.symbol.replace(/[^A-Z0-9]/g, '')}_${trade.side}_${Date.now()}`,
                            });
                        } catch (upsertErr) {
                            logWarn(`[Scanner] Failed to upsert missing position ${key}`, upsertErr);
                        }
                    }
                }

                // Merge dbPositions + missingTrades
                const allDbPositions = [...dbPositions, ...missingTrades.map(t => ({
                    symbol: t.symbol,
                    side: t.side,
                    entry_price: t.entry,
                    size: t.quantity,
                    leverage: t.leverage,
                    unrealized_pnl_pct: t.pnlPct,
                    stop_loss: t.stopLossPrice ?? null,
                    take_profit: t.takeProfitPrice ?? null,
                }))];

                if (allDbPositions.length > 0) {
                    // Convert từ PositionRow-like data sang OpenPosition
                    const positions: OpenPosition[] = allDbPositions.map((p: any) => ({
                        symbol: p.symbol,
                        side: p.side,
                        entry: p.entry_price,
                        current: p.entry_price, // Sẽ được cập nhật sau
                        quantity: p.size,
                        leverage: p.leverage,
                        pnlPct: p.unrealized_pnl_pct ?? 0,
                        durationHours: 0, // Sẽ được tính toán sau
                        stopLossPrice: p.stop_loss ?? undefined,
                        takeProfitPrice: p.take_profit ?? undefined,
                    }));
                    logInfo(`[Scanner] Đọc ${positions.length} positions từ DB (${dbPositions.length} open_positions + ${missingTrades.length} from trade_records)`);
                    this.positionCache = positions;
                    this.positionCacheTime = now;
                    return positions;
                }
            } catch (err) {
                logWarn(`[Scanner] Failed to read positions from DB`, err);
            }
        }

        // Fallback: fetch từ exchange
        try {
            const result = await this.adapter.fetchOpenPositions();

            // Sync vào DB để lưu tracking
            if (this.database && result.length > 0) {
                try {
                    await this.database.syncPositionsFromExchange(
                        result.map(p => ({
                            symbol: p.symbol,
                            side: p.side as 'LONG' | 'SHORT',
                            size: p.quantity,
                            entryPrice: p.entry,
                            leverage: p.leverage,
                            stopLoss: p.stopLossPrice,
                            takeProfit: p.takeProfitPrice,
                            unrealizedPnl: p.pnlPct,
                        })),
                        'binance'
                    );
                } catch (syncErr) {
                    logWarn(`[Scanner] Failed to sync positions to DB`, syncErr);
                }
            }

            // Update cache
            this.positionCache = result;
            this.positionCacheTime = now;
            return result;
        } catch (err) {
            logWarn(`[Scanner] fetchOpenPositions failed (có thể chưa setup API key)`, err);
            return this.positionCache ?? []; // Return stale cache nếu có
        }
    }

    /** Invalidate position cache (gọi sau khi trade mới) */
    invalidatePositionCache(): void {
        this.positionCache = null;
        this.positionCacheTime = 0;
    }

    /** Check triggers cho 1 symbol — bộ lọc sơ bộ, Gate AI quyết định cuối cùng */
    checkTriggers(candles: CandleData[], prevCandles?: CandleData[]): TriggerResult[] {
        const indicators = calculateIndicators(candles);
        const closes = candles.map(c => c.close);
        const currentPrice = closes[closes.length - 1];
        const results: TriggerResult[] = [];

        // 1. EMA Cross
        if (this.config.triggers['ema_cross']?.enabled) {
            const cross = isEmaCross(closes, 50, 200);
            results.push({
                name: 'ema_cross',
                matched: cross.crossed,
                value: indicators.ema50,
                threshold: indicators.ema200,
                description: cross.crossed
                    ? `EMA50 cross EMA200 → ${cross.direction}`
                    : `EMA50=${indicators.ema50.toFixed(1)} vs EMA200=${indicators.ema200.toFixed(1)} — no cross`,
            });
        }

        // 2. RSI Extreme
        if (this.config.triggers['rsi_extreme']?.enabled) {
            const rsi = indicators.rsi;
            const oversold = (this.config.triggers['rsi_extreme']['oversold'] as number | undefined) ?? 35;
            const overbought = (this.config.triggers['rsi_extreme']['overbought'] as number | undefined) ?? 65;
            const matched = rsi < oversold || rsi > overbought;
            results.push({
                name: 'rsi_extreme',
                matched,
                value: rsi,
                threshold: rsi < 50 ? oversold : overbought,
                description: matched
                    ? `RSI ${rsi.toFixed(1)} ${rsi < oversold ? '⬇ oversold' : '⬆ overbought'}`
                    : `RSI ${rsi.toFixed(1)} trong vùng trung tính (${oversold}-${overbought})`,
            });
        }

        // 3. Volume Spike
        if (this.config.triggers['volume_spike']?.enabled) {
            const threshold = (this.config.triggers['volume_spike']['multiplier'] as number | undefined) ?? 1.5;
            const matched = indicators.volumeRatio > threshold;
            results.push({
                name: 'volume_spike',
                matched,
                value: indicators.volumeRatio,
                threshold,
                description: matched
                    ? `Volume ${indicators.volumeRatio.toFixed(2)}x > ${threshold}x → spike`
                    : `Volume ${indicators.volumeRatio.toFixed(2)}x < ${threshold}x — bình thường`,
            });
        }

        // 4. Bollinger Squeeze — FIX: đọc width_threshold (snake_case)
        if (this.config.triggers['bollinger_squeeze']?.enabled) {
            const threshold = (this.config.triggers['bollinger_squeeze']['width_threshold'] as number | undefined) ?? 4.0;
            const matched = indicators.bbWidth < threshold;
            results.push({
                name: 'bollinger_squeeze',
                matched,
                value: indicators.bbWidth,
                threshold,
                description: matched
                    ? `BB width ${indicators.bbWidth.toFixed(2)}% < ${threshold}% → squeeze`
                    : `BB width ${indicators.bbWidth.toFixed(2)}% ≥ ${threshold}% — bình thường`,
            });
        }

        // 5. MACD Cross — FIX: check histogram đổi dấu (2 candle gần nhất)
        if (this.config.triggers['macd_cross']?.enabled) {
            const hist = indicators.macd.histogram;
            let matched = false;
            let direction = '';

            // Tính MACD cho candle trước (bỏ candle cuối)
            if (candles.length > 30) {
                const prevSlice = candles.slice(0, -1);
                const prevInd = calculateIndicators(prevSlice);
                const prevHist = prevInd.macd.histogram;

                // Histogram đổi dấu = MACD cross
                if (prevHist <= 0 && hist > 0) {
                    matched = true;
                    direction = 'bullish';
                } else if (prevHist >= 0 && hist < 0) {
                    matched = true;
                    direction = 'bearish';
                }
            }

            results.push({
                name: 'macd_cross',
                matched,
                value: hist,
                description: matched
                    ? `MACD histogram đổi dấu → ${direction} cross`
                    : `MACD hist=${hist.toFixed(4)} — no cross`,
            });
        }

        // 6. Funding Rate Extreme — placeholder, checked in scanSymbol() with market context
        if (this.config.triggers['funding_rate_extreme']?.enabled) {
            results.push({
                name: 'funding_rate_extreme',
                matched: false,
                description: 'Chờ market context...',
            });
        }

        // 7. ADX Trend — NEW: thị trường đang trending
        if (this.config.triggers['adx_trend']?.enabled) {
            const threshold = (this.config.triggers['adx_trend']['threshold'] as number | undefined) ?? 20;
            const matched = indicators.adx > threshold;
            results.push({
                name: 'adx_trend',
                matched,
                value: indicators.adx,
                threshold,
                description: matched
                    ? `ADX ${indicators.adx.toFixed(1)} > ${threshold} → trending`
                    : `ADX ${indicators.adx.toFixed(1)} ≤ ${threshold} — sideways`,
            });
        }

        // 8. EMA Proximity — NEW: giá gần EMA200 = bounce zone tiềm năng
        if (this.config.triggers['ema_proximity']?.enabled) {
            const thresholdPct = (this.config.triggers['ema_proximity']['threshold_pct'] as number | undefined) ?? 2.0;
            const distancePct = indicators.ema200 > 0
                ? Math.abs(currentPrice - indicators.ema200) / indicators.ema200 * 100
                : 999;
            const matched = distancePct < thresholdPct;
            results.push({
                name: 'ema_proximity',
                matched,
                value: distancePct,
                threshold: thresholdPct,
                description: matched
                    ? `Price cách EMA200 ${distancePct.toFixed(2)}% < ${thresholdPct}% → bounce zone`
                    : `Price cách EMA200 ${distancePct.toFixed(2)}% — xa`,
            });
        }

        return results;
    }

    /**
     * Fetch multi-timeframe snapshot cho AI — AI tự chủ, không cần MCP
     * Dùng config.timeframes.multiTf thay vì hardcode
     */
    async fetchMultiTfSnapshots(symbol: string, primaryTf: string): Promise<TimeframeSnapshot[]> {
        const multiTf = this.config.timeframes.multiTf ?? ['15m', '1h'];
        const snapshots: TimeframeSnapshot[] = [];

        for (const tf of multiTf) {
            if (tf === primaryTf) { continue; } // primary đã có trong indicators chính
            try {
                await sleep(300); // Rate limit safe
                const candles = await this.fetchCandles(symbol, tf, 100); // 100 candles đủ cho RSI + EMA
                if (candles.length < 50) { continue; }

                const ind = calculateIndicators(candles);
                const trend = ind.ema50 > ind.ema200 ? 'BULLISH'
                    : ind.ema50 < ind.ema200 ? 'BEARISH' : 'NEUTRAL';

                snapshots.push({
                    timeframe: tf,
                    rsi: ind.rsi,
                    ema50: ind.ema50,
                    ema200: ind.ema200,
                    macdHistogram: ind.macd.histogram,
                    adx: ind.adx,
                    volumeRatio: ind.volumeRatio,
                    bbWidth: ind.bbWidth,
                    trend,
                });
            } catch (err) {
                logWarn(`[Scanner] MultiTF ${symbol}/${tf} failed`, err);
            }
        }
        return snapshots;
    }

    /**
     * Fetch BTC reference data — để AI đánh giá correlation
     */
    async fetchBtcReference(): Promise<MarketBrief['btcReference']> {
        try {
            const btcSymbol = 'BTC/USDT:USDT';
            const candles4h = await this.fetchCandles(btcSymbol, '4h', 50);
            if (candles4h.length < 20) { return undefined; }

            const rsi = quickRsi(candles4h.map(c => c.close), 14);
            const lastPrice = candles4h[candles4h.length - 1].close;
            const price4hAgo = candles4h[Math.max(0, candles4h.length - 2)].close;
            const price1hAgo = candles4h[candles4h.length - 1].open; // gần đúng

            await sleep(300);
            const candles1h = await this.fetchCandles(btcSymbol, '1h', 5);
            const change1h = candles1h.length >= 2
                ? ((candles1h[candles1h.length - 1].close - candles1h[candles1h.length - 2].close) / candles1h[candles1h.length - 2].close) * 100
                : 0;

            const change4h = ((lastPrice - price4hAgo) / price4hAgo) * 100;
            const ind = calculateIndicators(candles4h);
            const trend = ind.ema50 > ind.ema200 ? 'BULLISH' : ind.ema50 < ind.ema200 ? 'BEARISH' : 'NEUTRAL';

            // BTC orderbook imbalance — leading indicator cho direction
            let btcObImbalance = 0;
            try {
                await sleep(300);
                const ob = await this.adapter.fetchOrderbook(btcSymbol, 20);
                const bidVol = ob.bids.reduce((sum, b) => sum + (b[1] ?? 0), 0);
                const askVol = ob.asks.reduce((sum, a) => sum + (a[1] ?? 0), 0);
                const total = bidVol + askVol;
                btcObImbalance = total > 0 ? (bidVol - askVol) / total : 0;
            } catch { /* ignore */ }

            return {
                price: lastPrice,
                change1h,
                change4h,
                rsi,
                trend,
                orderbookImbalance: btcObImbalance,
            };
        } catch (err) {
            logWarn('[Scanner] fetchBtcReference failed', err);
            return undefined;
        }
    }

    /**
     * Extract recent candles — 5 candles gần nhất cho AI thấy price action
     */
    extractRecentCandles(candles: CandleData[], count: number = 5): RecentCandle[] {
        const recent = candles.slice(-count);
        return recent.map(c => ({
            time: new Date(c.timestamp).toISOString().slice(11, 16), // HH:mm
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
            volume: c.volume,
            change: ((c.close - c.open) / c.open) * 100,
        }));
    }

    /**
     * Detect suggested direction from triggers
     * - LONG triggers: bullish MACD, oversold RSI, bullish EMA cross
     * - SHORT triggers: bearish MACD, overbought RSI, price far above EMA
     */
    private detectSuggestedDirection(triggers: TriggerResult[], indicators: any, marketContext: MarketContext): 'LONG' | 'SHORT' | null {
        let longScore = 0;
        let shortScore = 0;

        for (const trigger of triggers) {
            if (!trigger.matched) continue;

            switch (trigger.name) {
                case 'macd_cross':
                    if (trigger.description?.includes('bullish')) longScore++;
                    if (trigger.description?.includes('bearish')) shortScore++;
                    break;
                case 'rsi_extreme':
                    if (trigger.description?.includes('oversold')) longScore++;
                    if (trigger.description?.includes('overbought')) shortScore++;
                    break;
                case 'ema_cross':
                    if (trigger.description?.includes('bullish') || trigger.description?.includes('→ bullish')) longScore++;
                    if (trigger.description?.includes('bearish') || trigger.description?.includes('→ bearish')) shortScore++;
                    break;
                case 'funding_rate_extreme':
                    // Funding rate dương cao → short squeeze potential → LONG
                    // Funding rate âm sâu → long squeeze potential → SHORT
                    if (marketContext.fundingRate > 0.01) longScore++;
                    if (marketContext.fundingRate < -0.01) shortScore++;
                    break;
            }
        }

        if (longScore > shortScore && longScore >= 1) return 'LONG';
        if (shortScore > longScore && shortScore >= 1) return 'SHORT';
        return null;
    }

    /**
     * Detect market regime (BULL/BEAR/SIDEWAYS) từ multi-TF data và market context
     */
    private detectMarketRegime(multiTf: TimeframeSnapshot[], marketContext: MarketContext, btcReference?: any): {
        regime: 'BULL' | 'BEAR' | 'SIDEWAYS';
        confidence: number;
        reasoning: string;
        btcTrend: string;
        fundingBias: 'LONG' | 'SHORT' | 'NEUTRAL';
    } {
        const reasons: string[] = [];
        let bullScore = 0;
        let bearScore = 0;

        // 1. Multi-timeframe trend analysis
        if (multiTf.length > 0) {
            const bullishTfs = multiTf.filter(tf => tf.trend === 'BULLISH').length;
            const bearishTfs = multiTf.filter(tf => tf.trend === 'BEARISH').length;
            const neutralTfs = multiTf.filter(tf => tf.trend === 'NEUTRAL').length;

            if (bullishTfs > bearishTfs) {
                bullScore += bullishTfs;
                reasons.push(`${bullishTfs}/${multiTf.length} TFs bullish`);
            } else if (bearishTfs > bullishTfs) {
                bearScore += bearishTfs;
                reasons.push(`${bearishTfs}/${multiTf.length} TFs bearish`);
            } else {
                reasons.push(`${neutralTfs}/${multiTf.length} TFs neutral/sideways`);
            }
        }

        // 2. BTC trend
        const btcTrend = btcReference?.trend || 'NEUTRAL';
        if (btcTrend.includes('Bull')) {
            bullScore += 2;
            reasons.push(`BTC ${btcTrend}`);
        } else if (btcTrend.includes('Bear')) {
            bearScore += 2;
            reasons.push(`BTC ${btcTrend}`);
        } else {
            reasons.push(`BTC ${btcTrend}`);
        }

        // 3. Funding rate bias
        let fundingBias: 'LONG' | 'SHORT' | 'NEUTRAL' = 'NEUTRAL';
        if (marketContext.fundingRate > 0.01) {
            fundingBias = 'LONG';
            bullScore += 0.5; // Funding dương cao = long đông = có thể bull
            reasons.push(`Funding ${(marketContext.fundingRate * 100).toFixed(2)}% (long đông)`);
        } else if (marketContext.fundingRate < -0.01) {
            fundingBias = 'SHORT';
            bearScore += 0.5;
            reasons.push(`Funding ${(marketContext.fundingRate * 100).toFixed(2)}% (short đông)`);
        } else {
            reasons.push(`Funding ${(marketContext.fundingRate * 100).toFixed(2)}% (neutral)`);
        }

        // 4. Determine regime
        const scoreDiff = Math.abs(bullScore - bearScore);
        const totalScore = bullScore + bearScore;
        const confidence = totalScore > 0 ? Math.min(scoreDiff / totalScore, 1) : 0.5;

        let regime: 'BULL' | 'BEAR' | 'SIDEWAYS' = 'SIDEWAYS';
        if (bullScore > bearScore + 1) regime = 'BULL';
        else if (bearScore > bullScore + 1) regime = 'BEAR';

        return {
            regime,
            confidence,
            reasoning: reasons.join(' | '),
            btcTrend,
            fundingBias,
        };
    }

    /** Scan 1 symbol → trả về MarketBrief nếu đủ triggers */
    async scanSymbol(symbol: string): Promise<{ brief: MarketBrief | null; triggerDetails: string }> {
        logInfo(`[Scanner] Scanning ${symbol}...`);

        const candles = await this.fetchCandles(symbol, this.config.timeframes.primary);
        if (candles.length < 200) {
            logWarn(`[Scanner] ${symbol}: không đủ candles (${candles.length}/200)`);
            return { brief: null, triggerDetails: `⚠️ Không đủ candles (${candles.length}/200)` };
        }

        const triggers = this.checkTriggers(candles);
        const indicators = calculateIndicators(candles);

        // Small delay giữa các API calls để tránh rate limit
        await sleep(500);
        const marketContext = await this.fetchMarketContext(symbol);

        // Check funding rate trigger — FIX: đọc đúng key `threshold` từ config
        const frTrigger = triggers.find(t => t.name === 'funding_rate_extreme');
        if (frTrigger) {
            const threshold = (this.config.triggers['funding_rate_extreme']?.['threshold'] as number | undefined) ?? 0.03;
            frTrigger.matched = Math.abs(marketContext.fundingRate) > threshold;
            frTrigger.value = marketContext.fundingRate;
            frTrigger.threshold = threshold;
            frTrigger.description = frTrigger.matched
                ? `Funding ${(marketContext.fundingRate * 100).toFixed(3)}% > ${(threshold * 100).toFixed(1)}% → extreme`
                : `Funding ${(marketContext.fundingRate * 100).toFixed(3)}% ≤ ${(threshold * 100).toFixed(1)}% — bình thường`;
        }

        // Build detailed trigger log cho stream output
        const matchedCount = triggers.filter(t => t.matched).length;
        const triggerLines = triggers.map(t => {
            const icon = t.matched ? '✅' : '❌';
            return `  ${icon} **${t.name}**: ${t.description ?? 'N/A'}`;
        });
        const triggerDetails = [
            `📊 **${symbol}** — ${matchedCount}/${this.config.minTriggersForSignal} triggers (cần ≥${this.config.minTriggersForSignal})`,
            ...triggerLines,
        ].join('\n');

        if (matchedCount < this.config.minTriggersForSignal) {
            logInfo(`[Scanner] ${symbol}: ${matchedCount}/${this.config.minTriggersForSignal} triggers — skip`);
            return { brief: null, triggerDetails };
        }

        const positions = await this.fetchOpenPositions();

        // Multi-TF data — BTC reference bỏ qua ở đây, GlobalContext sẽ inject
        // Tiết kiệm 2 API calls/symbol (BTC 4h + BTC 1h)
        logInfo(`[Scanner] ${symbol}: fetching multi-TF data...`);
        const multiTf = await this.fetchMultiTfSnapshots(symbol, this.config.timeframes.primary);
        const recentCandles = this.extractRecentCandles(candles, 5);

        // 🆕 Detect suggested direction from triggers
        const suggestedDirection = this.detectSuggestedDirection(triggers, indicators, marketContext);

        // 🆕 Detect market regime
        const marketRegime = this.detectMarketRegime(multiTf, marketContext);

        const brief = buildMarketBrief({
            symbol,
            timeframe: this.config.timeframes.primary,
            indicators,
            marketContext,
            openPositions: positions.filter(p => this.adapter.fromExchangeSymbol(p.symbol) === this.adapter.fromExchangeSymbol(symbol)),
            triggers,
            multiTf,
            recentCandles,
            btcReference: undefined, // GlobalContext sẽ inject qua enrichBriefWithGlobalContext
            suggestedDirection,
            marketRegime,
        });

        logInfo(`[Scanner] ${symbol}: ${matchedCount} triggers matched → MarketBrief created (+ ${multiTf.length} extra TFs, direction: ${suggestedDirection || 'neutral'}, regime: ${marketRegime.regime})`);
        return { brief, triggerDetails };
    }

    /** Scan tất cả symbols → trả về list MarketBrief */
    async scanAll(): Promise<MarketBrief[]> {
        const briefs: MarketBrief[] = [];
        for (const symbol of this.config.symbols) {
            try {
                const { brief } = await this.scanSymbol(symbol);
                if (brief) { briefs.push(brief); }
            } catch (err) {
                logError(`[Scanner] Error scanning ${symbol}`, err);
            }
        }
        return briefs;
    }

    /**
     * Khám phá symbols "nóng" từ exchange — code filter, $0 LLM cost
     * Fetch tickers → filter bằng volume, price change, funding rate
     * Output: SymbolCandidate[] cho Scout Agent đánh giá
     */
    async discoverHotSymbols(): Promise<SymbolCandidate[]> {
        const discovery = this.config.discovery;
        if (!discovery?.enabled) { return []; }

        try {
            logInfo('[Scanner] Discovering hot symbols...');
            const tickers = await this.adapter.fetchTickers();

            // Filter: chỉ USDT perpetual futures
            const candidates: SymbolCandidate[] = [];
            for (const [symbol, ticker] of Object.entries(tickers)) {
                if (!symbol.endsWith('USDT') && !symbol.endsWith('/USDT:USDT')) { continue; }

                const changePct = ticker.percentage ?? 0;
                const volume24h = (ticker.quoteVolume ?? 0);
                const lastPrice = ticker.lastPrice ?? 0;

                // Skip base symbols (sẽ merge sau, tránh duplicate)
                const normalizedSymbol = this.adapter.fromExchangeSymbol(symbol);
                if (discovery.baseSymbols.some(b => normalizedSymbol === b)) { continue; }

                // Filter: min volume + min change
                if (volume24h < discovery.minVolume24hUsd) { continue; }
                if (Math.abs(changePct) < discovery.minChangePct) { continue; }

                const reasons: string[] = [];
                if (Math.abs(changePct) >= 5) { reasons.push(`big move ${changePct.toFixed(1)}%`); }
                else if (Math.abs(changePct) >= discovery.minChangePct) { reasons.push(`active ${changePct.toFixed(1)}%`); }
                if (volume24h >= discovery.minVolume24hUsd * 3) { reasons.push('high volume'); }

                candidates.push({
                    symbol: normalizedSymbol,
                    priceChangePct: changePct,
                    volume24h,
                    volumeChangePct: 0, // TODO: so sánh vs avg
                    fundingRate: 0,     // TODO: batch fetch funding
                    lastPrice,
                    reason: reasons.join(', ') || 'meets criteria',
                });
            }

            // Sort: ưu tiên |change%| cao nhất + volume cao
            candidates.sort((a, b) => {
                const scoreA = Math.abs(a.priceChangePct) * Math.log10(a.volume24h + 1);
                const scoreB = Math.abs(b.priceChangePct) * Math.log10(b.volume24h + 1);
                return scoreB - scoreA;
            });

            const topN = candidates.slice(0, discovery.topCandidates);
            logInfo(`[Scanner] Discovered ${candidates.length} candidates, top ${topN.length} selected`);
            return topN;
        } catch (err) {
            logError('[Scanner] discoverHotSymbols failed', err);
            return [];
        }
    }

    /**
     * Scan tất cả symbols với PARALLEL fetch — giảm thời gian scan từ ~30p → ~5p
     * Parallel fetch candles + market context cho N symbols cùng lúc
     * Sau đó process tuần tự để tránh rate limit LLM
     */
    async scanAllParallel(maxConcurrency: number = 3): Promise<MarketBrief[]> {
        const briefs: MarketBrief[] = [];
        const errors: Error[] = [];

        logInfo(`[Scanner] Starting parallel scan with concurrency=${maxConcurrency}`);

        // Phase 1: Parallel fetch data cho tất cả symbols
        const fetchDataForSymbol = async (symbol: string): Promise<{ symbol: string; candles: CandleData[]; marketContext: MarketContext; multiTf: TimeframeSnapshot[]; positions: OpenPosition[] } | null> => {
            try {
                // Fetch candles — primary timeframe
                const candles = await this.fetchCandles(symbol, this.config.timeframes.primary);
                if (candles.length < 200) {
                    logWarn(`[Scanner] ${symbol}: không đủ candles (${candles.length}/200)`);
                    return null;
                }

                // Fetch market context — parallel với candles
                const marketContext = await this.fetchMarketContext(symbol);

                // Fetch multi-TF snapshots
                const multiTf = await this.fetchMultiTfSnapshots(symbol, this.config.timeframes.primary);

                // Fetch open positions
                const positions = await this.fetchOpenPositions();

                return { symbol, candles, marketContext, multiTf, positions };
            } catch (err) {
                logError(`[Scanner] Failed to fetch data for ${symbol}`, err);
                errors.push(err instanceof Error ? err : new Error(String(err)));
                return null;
            }
        };

        // Process symbols với concurrency limit
        const semaphore: Promise<void>[] = [];
        const results: Map<string, Awaited<ReturnType<typeof fetchDataForSymbol>>> = new Map();

        for (const symbol of this.config.symbols) {
            const promise = (async () => {
                const data = await fetchDataForSymbol(symbol);
                if (data) {
                    results.set(symbol, data);
                }
            })();
            semaphore.push(promise);

            // Wait cho batch hoàn tất
            if (semaphore.length >= maxConcurrency) {
                await Promise.all(semaphore);
                semaphore.length = 0; // Clear
            }
        }

        // Wait cho remaining symbols
        await Promise.all(semaphore);

        logInfo(`[Scanner] Data fetch complete: ${results.size}/${this.config.symbols.length} symbols`);

        // Phase 2: Process tuần tự — tính indicators, check triggers, build brief
        for (const [symbol, data] of results.entries()) {
            try {
                if (!data) { continue; }

                const { candles, marketContext } = data;
                const triggers = this.checkTriggers(candles);
                const indicators = calculateIndicators(candles);

                // Check funding rate trigger
                const frTrigger = triggers.find(t => t.name === 'funding_rate_extreme');
                if (frTrigger) {
                    const threshold = (this.config.triggers['funding_rate_extreme']?.['threshold'] as number | undefined) ?? 0.03;
                    frTrigger.matched = Math.abs(marketContext.fundingRate) > threshold;
                    frTrigger.value = marketContext.fundingRate;
                    frTrigger.threshold = threshold;
                    frTrigger.description = frTrigger.matched
                        ? `Funding ${(marketContext.fundingRate * 100).toFixed(3)}% > ${(threshold * 100).toFixed(1)}% → extreme`
                        : `Funding ${(marketContext.fundingRate * 100).toFixed(3)}% ≤ ${(threshold * 100).toFixed(1)}% — bình thường`;
                }

                const matchedCount = triggers.filter(t => t.matched).length;

                if (matchedCount < this.config.minTriggersForSignal) {
                    logInfo(`[Scanner] ${symbol}: ${matchedCount}/${this.config.minTriggersForSignal} triggers — skip`);
                    continue;
                }

                const positions = data.positions.filter(p =>
                    this.adapter.fromExchangeSymbol(p.symbol) === this.adapter.fromExchangeSymbol(symbol)
                );

                const brief = buildMarketBrief({
                    symbol,
                    timeframe: this.config.timeframes.primary,
                    indicators,
                    marketContext,
                    openPositions: positions,
                    triggers,
                    multiTf: data.multiTf,
                    recentCandles: this.extractRecentCandles(candles, 5),
                    btcReference: undefined,
                });

                briefs.push(brief);
                logInfo(`[Scanner] ${symbol}: ${matchedCount} triggers matched → MarketBrief created (+ ${data.multiTf.length} extra TFs)`);

                // Small delay giữa các symbols để tránh rate limit LLM
                await sleep(500);
            } catch (err) {
                logError(`[Scanner] Error processing ${symbol}`, err);
                errors.push(err instanceof Error ? err : new Error(String(err)));
            }
        }

        if (errors.length > 0) {
            logWarn(`[Scanner] Completed with ${errors.length} errors`);
        }

        return briefs;
    }

    /** MEMORY FIX: Clear internal caches — stub for interface consistency */
    async clearCaches(): Promise<void> {
        this.invalidatePositionCache();
    }
}
