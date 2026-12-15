/**
 * BinanceAdapter — Wrap ccxt.binance thành ExchangeAdapter
 *
 * Đây là adapter cho Binance Futures (USDM Perpetual).
 * Toàn bộ ccxt calls được encapsulate ở đây — các modules khác
 * KHÔNG import ccxt trực tiếp.
 *
 * Pattern: extract từ scanner.ts + executor.ts, giữ nguyên behavior.
 */

import * as ccxt from 'ccxt';
import * as https from 'https';
import type {
    ExchangeAdapter, CreateOrderRequest, CreateOrderResult,
    TickerData, AccountBalance, OrderInfo, TradeInfo,
    FundingRateData, ExchangeMetadata, IncomeRecord, OIEntry,
} from '../types';
import { ExchangeError } from '../types';
import type { CandleData, OrderbookData, OpenPosition } from '../../types/market';
import { logInfo, logWarn, logError, logSecurity } from '../../observation/logger';

/** Detect LONG/SHORT from ccxt position response.
 * ccxt returns `side: 'both'` in Binance One-Way mode — cannot rely on it.
 * Use positionAmt sign instead: positive = LONG, negative = SHORT. */
function detectPositionSide(p: any): boolean {
    const rawInfo = p.info ?? {};
    const positionAmt = rawInfo.positionAmt ?? p.contracts;
    const amtNum = parseFloat(String(positionAmt));
    if (!isNaN(amtNum) && amtNum !== 0) {
        return amtNum > 0;
    }
    return p.side === 'long';
}

export interface BinanceAdapterConfig {
    apiKey: string;
    apiSecret: string;
    testnet: boolean;
}

export class BinanceAdapter implements ExchangeAdapter {
    readonly id = 'binance';
    readonly marketType = 'crypto' as const;
    readonly supports = {
        rest: true,
        ws: true,
        fundingRate: true,
        marginModes: true,
        leverageConfig: true,
    };
    readonly metadata: ExchangeMetadata = {
        pricePrecision: 2,
        quantityPrecision: 3,
        quantityStep: 0.001,
        maxLeverage: 125,
        marginModes: ['isolated', 'cross'],
        orderbookType: 'full',
    };

    private exchange: ccxt.Exchange;
    private symbols: string[] = [];

    constructor(cfg: BinanceAdapterConfig) {
        this.exchange = new ccxt.binance({
            apiKey: cfg.apiKey || '',
            secret: cfg.apiSecret || '',
            timeout: 30_000,
            enableRateLimit: true,
            options: {
                defaultType: 'swap',  // Perpetual USDT futures (not delivery/quarterly)
                sandboxMode: cfg.testnet,
                // FIX 2026-04-13: Skip SAPI fetchCurrencies — it requires Spot wallet permissions
                // and triggers -2015 "Invalid API-key, IP, or permissions" even for Futures-only keys.
                // Public market loading is unaffected.
                fetchCurrencies: false,
            },
        });
    }

    // ─── Lifecycle ───────────────────────────────────────────────────────

    async initialize(): Promise<void> {
        if (this.exchange.markets && Object.keys(this.exchange.markets).length > 0) {
            return;
        }
        try {
            await this.exchange.loadMarkets();
            // Filter to crypto-only: exclude TradFi/stock tokens (EQUITY, COMMODITY, INDEX, etc.)
            // Binance contract types: PERPETUAL=COIN (crypto), TRADIFI_PERPETUAL=EQUITY (stocks)
            const allSymbols = Object.keys(this.exchange.markets);
            const cryptoSymbols = allSymbols.filter(sym => {
                const m = this.exchange.markets[sym];
                return m?.info?.underlyingType === 'COIN';
            });
            this.symbols = cryptoSymbols;
            const filtered = allSymbols.length - cryptoSymbols.length;
            if (filtered > 0) {
                logInfo(`[BinanceAdapter] Filtered ${filtered} non-crypto symbols (TradFi/stock/commodity) — ${cryptoSymbols.length} crypto remaining`);
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (msg.includes('-2015') || msg.includes('Invalid API') || msg.includes('permission')) {
                logSecurity('Binance API Auth Failed', {
                    error: msg.slice(0, 300),
                    testnet: (this.exchange as any).sandbox ?? false,
                });
            }
            throw err;
        }
    }

    dispose(): void {
        this.exchange.close().catch(() => { /* ignore */ });
    }

    // ─── Symbol Normalization ────────────────────────────────────────────
    // Giữ nguyên format ccxt: "BTC/USDT:USDT" cho Binance Futures
    // Internal format dùng trong config: "BTCUSDT"

    toExchangeSymbol(internal: string): string {
        if (internal.includes('/')) return internal;
        // BTCUSDT → BTC/USDT:USDT
        const base = internal.replace(/USDT$/, '');
        return `${base}/USDT:USDT`;
    }

    fromExchangeSymbol(raw: string): string {
        // BTC/USDT:USDT → BTCUSDT
        return raw.replace(/\/USDT:USDT$/, 'USDT').replace(/\//, '');
    }

    getAvailableSymbols(): string[] {
        return this.symbols;
    }

    // ─── Market Data ─────────────────────────────────────────────────────

    async fetchOHLCV(symbol: string, timeframe: string, since?: number, limit?: number): Promise<CandleData[]> {
        const ccxtSymbol = this.toExchangeSymbol(symbol);
        const ohlcv = await this.exchange.fetchOHLCV(ccxtSymbol, timeframe, since ?? undefined, limit ?? 300);
        return ohlcv.map(c => ({
            timestamp: c[0] as number,
            open: c[1] as number,
            high: c[2] as number,
            low: c[3] as number,
            close: c[4] as number,
            volume: c[5] as number,
        }));
    }

    async fetchOrderbook(symbol: string, depth?: number): Promise<OrderbookData> {
        const ccxtSymbol = this.toExchangeSymbol(symbol);
        const ob = await this.exchange.fetchOrderBook(ccxtSymbol, depth ?? 10);
        return {
            bids: ob.bids as Array<[number, number]>,
            asks: ob.asks as Array<[number, number]>,
            timestamp: ob.timestamp ?? Date.now(),
        };
    }

    async fetchTicker(symbol: string): Promise<TickerData> {
        const ccxtSymbol = this.toExchangeSymbol(symbol);
        const t = await this.exchange.fetchTicker(ccxtSymbol);
        return {
            bid: t.bid ?? 0,
            ask: t.ask ?? 0,
            timestamp: t.timestamp ?? Date.now(),
            spread: (t.ask ?? 0) - (t.bid ?? 0),
            lastPrice: t.last ?? 0,
            quoteVolume: t.quoteVolume ?? 0,
            percentage: t.percentage ?? 0,
            high24h: t.high ?? undefined,
            low24h: t.low ?? undefined,
        };
    }

    async fetchTickers(symbols?: string[]): Promise<Record<string, TickerData>> {
        const raw = await this.exchange.fetchTickers(symbols);
        const result: Record<string, TickerData> = {};
        for (const [sym, t] of Object.entries(raw)) {
            // Filter non-crypto symbols (TradFi/stock/commodity) — only COIN underlying type
            const market = this.exchange.markets?.[sym];
            if (market?.info?.underlyingType !== 'COIN') continue;

            result[sym] = {
                bid: t.bid ?? 0,
                ask: t.ask ?? 0,
                timestamp: t.timestamp ?? Date.now(),
                spread: (t.ask ?? 0) - (t.bid ?? 0),
                lastPrice: t.last ?? 0,
                quoteVolume: t.quoteVolume ?? 0,
                percentage: t.percentage ?? 0,
                high24h: t.high ?? undefined,
                low24h: t.low ?? undefined,
            };
        }
        return result;
    }

    // ─── Account ─────────────────────────────────────────────────────────

    async fetchBalance(): Promise<AccountBalance> {
        const balance = await this.exchange.fetchBalance();
        const usdt = balance['USDT'] ?? { total: 0, free: 0, used: 0 };
        return {
            total: parseFloat(String(usdt.total ?? 0)),
            free: parseFloat(String(usdt.free ?? 0)),
            used: parseFloat(String(usdt.used ?? 0)),
            currency: 'USDT',
        };
    }

    async fetchOpenPositions(): Promise<OpenPosition[]> {
        const positions = await this.exchange.fetchPositions();
        return positions
            .filter(p => Math.abs(parseFloat(String(p.contracts ?? 0))) > 0)
            .map(p => {
                // Extract timestamp from CCXT position info
                // CCXT returns: { info: { updateTime, ... }, ... }
                const rawInfo = (p as any).info || {};
                const updateTime = rawInfo.updateTime || rawInfo.time || p.timestamp;

                // FIX: Calculate PnL ourselves to ensure correct sign for SHORT positions
                // CCXT's `percentage` field may have inconsistent sign convention
                const entryPrice = parseFloat(String(p.entryPrice ?? 0));
                const markPrice = parseFloat(String(p.markPrice ?? 0));
                const isLong = detectPositionSide(p);

                // FIX Bug: Calculate leverage from notional/margin instead of trusting CCXT's leverage field
                // CCXT returns leverage=1 for cross margin positions (wrong!)
                // Leverage = notional / margin (e.g., 79.8 / 3.98 = 20x)
                const notional = Math.abs(parseFloat(String((p as any).notional ?? 0)));
                const margin = Math.abs(parseFloat(String((p as any).initialMargin ?? (p as any).margin ?? 0)));
                let leverage: number;
                if (notional > 0 && margin > 0) {
                    leverage = Math.round(notional / margin);
                    if (leverage < 1) leverage = 1;
                    if (leverage > 125) leverage = 125; // Binance max
                } else {
                    // Fallback to CCXT leverage (may be wrong for cross margin)
                    leverage = parseFloat(String(p.leverage ?? 1));
                }

                // Calculate PnL % with correct sign:
                // LONG: profit when price goes up → (current - entry) / entry
                // SHORT: profit when price goes down → (entry - current) / entry
                let pnlPct = 0;
                if (entryPrice > 0 && markPrice > 0) {
                    const basePnl = isLong
                        ? ((markPrice - entryPrice) / entryPrice) * 100
                        : ((entryPrice - markPrice) / entryPrice) * 100;
                    pnlPct = basePnl * leverage;
                }

                return {
                    symbol: p.symbol ?? '',
                    side: isLong ? 'LONG' : 'SHORT',
                    entry: entryPrice,
                    current: markPrice,
                    pnlPct,
                    durationHours: 0,
                    quantity: Math.abs(parseFloat(String(p.contracts ?? 0))),
                    leverage,
                    timestamp: updateTime ? Number(updateTime) : undefined,
                    notional,
                    margin,
                };
            });
    }

    // ─── Orders ──────────────────────────────────────────────────────────

    async createOrder(order: CreateOrderRequest): Promise<CreateOrderResult> {
        const ccxtSymbol = this.toExchangeSymbol(order.symbol);
        const side = order.side === 'BUY' ? 'buy' : 'sell';

        // Map order types
        let ccxtType: string;
        const params: Record<string, unknown> = {};

        switch (order.type) {
            case 'MARKET':
                ccxtType = 'market';
                break;
            case 'LIMIT':
                ccxtType = 'limit';
                break;
            case 'STOP':
            case 'STOP_MARKET':
                ccxtType = 'stop_market';
                if (order.stopPrice) params.stopPrice = order.stopPrice;
                break;
            case 'TAKE_PROFIT_MARKET':
                ccxtType = 'take_profit_market';
                if (order.stopPrice) params.stopPrice = order.stopPrice;
                break;
            default:
                ccxtType = 'market';
        }

        // MARKET orders on Binance Futures do NOT support timeInForce
        // CCXT may inject it from exchange defaults — explicitly remove for market orders
        if (ccxtType === 'market') {
            delete params.timeInForce;
        }

        if (order.reduceOnly) params.reduceOnly = true;
        if (order.timeInForce && ccxtType !== 'market') params.timeInForce = order.timeInForce;

        // Forward exchange-specific params from caller (e.g., triggerPrice for Binance stop_market)
        if (order.params) {
            Object.assign(params, order.params);
        }

        // Apply precision rounding to quantity to avoid Binance "below minimum" errors
        const preciseQuantity = this.amountToPrecision(order.symbol, order.quantity);
        const numericQty = parseFloat(preciseQuantity);

        // Check against exchange minimum if available
        const market = (this.exchange as any).markets?.[ccxtSymbol];
        const minAmount = market?.limits?.amount?.min;
        let finalQuantity = numericQty;
        if (minAmount && numericQty > 0 && numericQty < minAmount) {
            logWarn(`[BinanceAdapter] Quantity ${numericQty} below minimum ${minAmount} for ${ccxtSymbol} — using minimum`);
            finalQuantity = parseFloat(this.amountToPrecision(order.symbol, minAmount));
        }

        const result = await this.exchange.createOrder(
            ccxtSymbol,
            ccxtType,
            side,
            finalQuantity,
            order.price ?? undefined,
            params,
        );

        return {
            orderId: String(result.id ?? ''),
            status: this.mapOrderStatus(result.status),
            filledPrice: result.average ?? result.price ?? undefined,
            filledQuantity: result.filled ?? undefined,
            feeUsdt: this.extractFeeUsdt(result),
            raw: result,
        };
    }

    async cancelOrder(orderId: string, symbol: string): Promise<boolean> {
        try {
            const ccxtSymbol = this.toExchangeSymbol(symbol);
            // Try standard cancel first
            await this.exchange.cancelOrder(orderId, ccxtSymbol);
            return true;
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            // -2011 "Unknown order" on Binance Futures often means it's a conditional order
            // (STOP_MARKET / TAKE_PROFIT_MARKET) that needs the `stop: true` parameter
            if (msg.includes('-2011') || msg.includes('Unknown order')) {
                try {
                    const ccxtSymbol = this.toExchangeSymbol(symbol);
                    await this.exchange.cancelOrder(orderId, ccxtSymbol, { stop: true });
                    logInfo(`[BinanceAdapter] Cancelled conditional order ${orderId} via stop endpoint`);
                    return true;
                } catch (stopErr) {
                    // Truly unknown order — mark as phantom
                    const stopMsg = stopErr instanceof Error ? stopErr.message : String(stopErr);
                    logWarn(`[BinanceAdapter] cancelOrder failed (standard + stop fallback): ${stopMsg}`);
                    return false;
                }
            }
            logWarn(`[BinanceAdapter] cancelOrder failed: ${msg}`);
            return false;
        }
    }

    async fetchOrder(orderId: string, symbol: string): Promise<OrderInfo> {
        const ccxtSymbol = this.toExchangeSymbol(symbol);
        const o = await this.exchange.fetchOrder(orderId, ccxtSymbol);
        return {
            orderId: String(o.id),
            symbol: o.symbol ?? symbol,
            side: (o.side ?? '').toUpperCase() === 'BUY' ? 'BUY' : 'SELL',
            type: o.type ?? '',
            status: o.status ?? '',
            price: o.price ?? undefined,
            quantity: o.amount ?? 0,
            filledQuantity: o.filled ?? 0,
            timestamp: o.timestamp ?? Date.now(),
        };
    }

    async fetchOpenOrders(symbol?: string): Promise<OrderInfo[]> {
        const ccxtSymbol = symbol ? this.toExchangeSymbol(symbol) : undefined;
        // Fetch regular open limit orders
        const regularOrders = await this.exchange.fetchOpenOrders(ccxtSymbol);

        // Fetch conditional stop orders (STOP_MARKET, TAKE_PROFIT_MARKET on Binance Futures)
        let stopOrders: any[] = [];
        try {
            stopOrders = await this.exchange.fetchOpenOrders(ccxtSymbol, undefined, undefined, { stop: true });
        } catch (err) {
            // Re-throw so caller knows the order list may be incomplete — critical for pre-flight cancellation safety
            logError(`[BinanceAdapter] Failed to fetch stop orders for ${symbol ?? 'ALL'}: ${err}`);
            throw err;
        }

        const allOrders = [...regularOrders, ...stopOrders];

        return allOrders.map(o => {
            // ccxt normalizes Binance's conditional orders to 'market', but slGuardian needs 'stop_market' / 'take_profit_market'.
            // The exact raw type on Binance API is usually in o.info.orderType or o.info.origType
            const info = o.info as Record<string, string>;
            const rawType = (info?.orderType || info?.origType || o.type || '').toLowerCase();

            return {
                orderId: String(o.id),
                symbol: o.symbol ?? '',
                side: (o.side ?? '').toUpperCase() === 'BUY' ? 'BUY' : 'SELL',
                type: rawType,
                status: o.status ?? '',
                price: o.price ?? undefined,
                stopPrice: o.stopPrice ?? undefined,
                quantity: o.amount ?? 0,
                filledQuantity: o.filled ?? 0,
                timestamp: o.timestamp ?? Date.now(),
                reduceOnly: o.reduceOnly ?? false,
            };
        });
    }

    async cancelAllOrders(symbol: string): Promise<number> {
        const ccxtSymbol = this.toExchangeSymbol(symbol);
        let totalCancelled = 0;

        // 1. Cancel regular limit orders
        try {
            const cancelled = await this.exchange.cancelAllOrders(ccxtSymbol);
            totalCancelled += Array.isArray(cancelled) ? cancelled.length : 1;
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            logWarn(`[BinanceAdapter] cancelAllOrders (regular) failed for ${symbol}: ${msg.slice(0, 200)}`);
            throw err;
        }

        // 2. Cancel conditional/stop orders (STOP_MARKET, TAKE_PROFIT_MARKET)
        // Binance Futures cancelAllOrders does NOT cancel conditional orders — must cancel individually
        try {
            const stopOrders = await this.exchange.fetchOpenOrders(ccxtSymbol, undefined, undefined, { stop: true });
            for (const order of stopOrders) {
                try {
                    await this.exchange.cancelOrder(order.id, ccxtSymbol, { stop: true });
                    totalCancelled++;
                } catch (err) {
                    // Order may have been filled or already cancelled — log but continue
                    logWarn(`[BinanceAdapter] Failed to cancel stop order ${order.id} on ${symbol}: ${err}`);
                }
            }
        } catch (err) {
            logWarn(`[BinanceAdapter] fetchOpenOrders (stop) during cancel failed for ${symbol}: ${err}`);
            // Don't throw here — regular orders were already cancelled
        }

        logInfo(`[BinanceAdapter] Cancelled ${totalCancelled} order(s) on ${symbol} (${totalCancelled > 1 ? 'including stop orders' : 'regular only'})`);
        return totalCancelled;
    }

    async fetchMyTrades(symbol: string, since?: number, limit?: number): Promise<TradeInfo[]> {
        const ccxtSymbol = this.toExchangeSymbol(symbol);
        const trades = await this.exchange.fetchMyTrades(ccxtSymbol, since, limit ?? 50);
        return trades.map(t => ({
            tradeId: String(t.id),
            orderId: String(t.order ?? ''),
            symbol: t.symbol ?? symbol,
            side: (t.side ?? '').toUpperCase() === 'BUY' ? 'BUY' as const : 'SELL' as const,
            price: t.price ?? 0,
            quantity: t.amount ?? 0,
            fee: t.fee?.cost ?? 0,
            timestamp: t.timestamp ?? Date.now(),
        }));
    }

    // ─── Risk Setup ──────────────────────────────────────────────────────

    async setLeverage(leverage: number, symbol: string): Promise<void> {
        try {
            const ccxtSymbol = this.toExchangeSymbol(symbol);
            await this.exchange.setLeverage(leverage, ccxtSymbol);
            logInfo(`[BinanceAdapter] Leverage set to ${leverage}x for ${ccxtSymbol}`);
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (msg.includes('No need to change leverage')) {
                logInfo(`[BinanceAdapter] Leverage already ${leverage}x for ${symbol}`);
            } else {
                // Symbol không support leverage này → throw để caller skip entry
                throw err;
            }
        }
    }

    async setMarginMode(mode: 'isolated' | 'cross', symbol: string): Promise<void> {
        try {
            const ccxtSymbol = this.toExchangeSymbol(symbol);
            await this.exchange.setMarginMode(mode, ccxtSymbol);
            logInfo(`[BinanceAdapter] Margin mode set to ${mode.toUpperCase()} for ${ccxtSymbol}`);
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (msg.includes('No need to change margin type')) {
                logInfo(`[BinanceAdapter] Margin mode already ${mode.toUpperCase()} for ${symbol}`);
            } else {
                // Lỗi thực sự (VD: position đang mở → không cho đổi mode) → throw để executor xử lý
                logError(`[BinanceAdapter] ❌ setMarginMode(${mode}) FAILED for ${symbol}: ${msg}`);
                throw err;
            }
        }
    }

    async fetchFundingRate(symbol: string): Promise<FundingRateData | null> {
        try {
            const ccxtSymbol = this.toExchangeSymbol(symbol);
            const funding = await this.exchange.fetchFundingRate(ccxtSymbol);
            return {
                symbol,
                fundingRate: funding.fundingRate ?? 0,
                fundingTimestamp: funding.fundingTimestamp ?? Date.now(),
                nextFundingTimestamp: funding.nextFundingTimestamp ?? undefined,
            };
        } catch {
            return null;
        }
    }

    async fetchIncomeHistory(params: {
        incomeType?: string;
        symbol?: string;
        startTime?: number;
        endTime?: number;
        limit?: number;
    }): Promise<IncomeRecord[]> {
        try {
            const request: Record<string, unknown> = {
                type: params.incomeType ?? 'REALIZED_PNL',
                limit: params.limit ?? 500,
            };
            if (params.symbol) {
                request.symbol = this.toExchangeSymbol(params.symbol).replace('/USDT:USDT', 'USDT');
            }
            if (params.startTime) request.startTime = params.startTime;
            if (params.endTime) request.endTime = params.endTime;

            const response = await (this.exchange as any).fapiPrivateGetIncome(request);

            return (Array.isArray(response) ? response : []).map((item: any) => ({
                incomeType: item.incomeType ?? params.incomeType ?? 'REALIZED_PNL',
                symbol: item.symbol ?? '',
                income: parseFloat(item.income ?? '0'),
                asset: item.asset ?? 'USDT',
                timestamp: parseInt(item.time ?? '0'),
                tradeId: item.tradeId?.toString(),
            }));
        } catch (err) {
            logWarn(`[BinanceAdapter] fetchIncomeHistory failed: ${err instanceof Error ? err.message : String(err)}`);
            return [];
        }
    }

    // ─── Precision ───────────────────────────────────────────────────────

    amountToPrecision(symbol: string, amount: number): string {
        try {
            const ccxtSymbol = this.toExchangeSymbol(symbol);
            return this.exchange.amountToPrecision(ccxtSymbol, amount);
        } catch {
            return amount.toFixed(6);
        }
    }

    priceToPrecision(symbol: string, price: number): string {
        try {
            const ccxtSymbol = this.toExchangeSymbol(symbol);
            return this.exchange.priceToPrecision(ccxtSymbol, price);
        } catch {
            return price.toFixed(2);
        }
    }

    // ─── Streaming ───────────────────────────────────────────────────────

    subscribeQuotes(symbol: string, onUpdate: (tick: TickerData) => void): () => void {
        // Polling fallback — ccxt WebSocket TODO
        const iv = setInterval(async () => {
            try {
                const t = await this.fetchTicker(symbol);
                onUpdate(t);
            } catch { /* swallow */ }
        }, 1000);
        return () => clearInterval(iv);
    }

    // ─── Raw ccxt access (for testOrder.ts compatibility) ────────────────

    /**
     * Expose raw ccxt exchange instance cho advanced use cases.
     * CHỈ dùng bởi testOrder.ts cần access market() metadata.
     * @deprecated Sẽ remove khi testOrder migrate hoàn toàn sang adapter API.
     */
    get rawExchange(): ccxt.Exchange {
        return this.exchange;
    }

    // ─── Public Market Data (raw API) ────────────────────────────────────

    /**
     * Fetch Open Interest history from Binance public API.
     * Returns data sorted oldest→newest.
     */
    async fetchOpenInterestHist(
        symbol: string,
        period: '5m' | '15m' | '1h' = '5m',
        limit: number = 12
    ): Promise<OIEntry[]> {
        const binanceSymbol = this.toExchangeSymbol(symbol)
            .replace(/\/USDT:USDT$/, 'USDT')
            .replace(/\//, '');

        const data = await this.binancePublicGet('futures/data/openInterestHist', {
            symbol: binanceSymbol,
            period,
            limit: String(limit),
        });

        if (!Array.isArray(data)) return [];

        return data.map((item: any) => ({
            symbol: binanceSymbol,
            sumOpenInterest: String(item.sumOpenInterest ?? '0'),
            sumOpenInterestValue: String(item.sumOpenInterestValue ?? '0'),
            timestamp: parseInt(item.timestamp ?? '0'),
        }));
    }

    /** Call Binance public (futures) API — no API key needed */
    private binancePublicGet(path: string, params: Record<string, string>): Promise<any> {
        const query = Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
        const url = `https://fapi.binance.com/${path}${query ? '?' + query : ''}`;
        return new Promise((resolve, reject) => {
            https.get(url, {
                timeout: 10000,
                headers: {
                    'User-Agent': 'Mozilla/5.0 (compatible; SignalGate/1.0)',
                },
            }, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    try {
                        const json = JSON.parse(data);
                        if (res.statusCode !== 200) {
                            reject(new Error(`Binance API ${res.statusCode}: ${JSON.stringify(json)}`));
                        } else {
                            resolve(json);
                        }
                    } catch {
                        reject(new Error(`Invalid JSON from Binance: ${data.substring(0, 200)}`));
                    }
                });
            }).on('error', reject);
        });
    }

    // ─── Helpers ─────────────────────────────────────────────────────────

    private mapOrderStatus(status?: string): CreateOrderResult['status'] {
        switch (status) {
            case 'open': return 'NEW';
            case 'closed': return 'FILLED';
            case 'canceled': return 'CANCELLED';
            case 'expired': return 'CANCELLED';
            case 'rejected': return 'REJECTED';
            default: return 'NEW';
        }
    }

    /**
     * Extract fee in USDT from CCXT order result.
     * CCXT returns fee as { currency, cost } or via raw.info.commission (Binance-specific).
     * FIX 2026-06-03: T-03 Fee tracking — previously all fees were hardcoded to $0.
     */
    private extractFeeUsdt(result: any): number | undefined {
        try {
            // Method 1: CCXT standard fee field
            if (result.fee && result.fee.cost != null) {
                const cost = Number(result.fee.cost);
                const currency = (result.fee.currency ?? 'USDT').toUpperCase();
                if (currency === 'USDT' || currency === 'BUSD') {
                    return cost > 0 ? cost : 0;
                }
                // Non-USDT fee — return as-is (approximate, would need price lookup)
                return cost > 0 ? cost : 0;
            }

            // Method 2: Binance raw commission from info
            if (result.info?.commission) {
                const commission = Number(result.info.commission);
                const commissionAsset = (result.info.commissionAsset ?? 'USDT').toUpperCase();
                if (commissionAsset === 'USDT' || commissionAsset === 'BUSD') {
                    return commission > 0 ? commission : 0;
                }
            }

            // Method 3: CCXT fills array (for partial fills)
            if (result.fills && result.fills.length > 0) {
                let totalFee = 0;
                for (const fill of result.fills) {
                    if (fill.fee && fill.fee.cost != null) {
                        const feeCurrency = (fill.fee.currency ?? 'USDT').toUpperCase();
                        if (feeCurrency === 'USDT' || feeCurrency === 'BUSD') {
                            totalFee += Number(fill.fee.cost);
                        }
                    }
                }
                if (totalFee > 0) return totalFee;
            }
        } catch {
            // Fee extraction failed — return undefined (caller will default to 0)
        }
        return undefined;
    }
}
