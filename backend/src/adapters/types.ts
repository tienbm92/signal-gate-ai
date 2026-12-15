import type { CandleData, OrderbookData, OpenPosition } from '../types/market';

// ─── Error ──────────────────────────────────────────────────────────────────

export class ExchangeError extends Error {
    code?: string;
    rateLimit?: boolean;
    retryAfterMs?: number;

    constructor(message: string, code?: string, rateLimit?: boolean, retryAfterMs?: number) {
        super(message);
        this.name = 'ExchangeError';
        this.code = code;
        this.rateLimit = rateLimit;
        this.retryAfterMs = retryAfterMs;
    }
}

export class UnsupportedOperationError extends ExchangeError {
    constructor(operation: string, adapterId: string) {
        super(`${operation} is not supported by ${adapterId}`, 'UNSUPPORTED');
        this.name = 'UnsupportedOperationError';
    }
}

// ─── Metadata ───────────────────────────────────────────────────────────────

export interface ExchangeMetadata {
    pricePrecision: number;
    quantityPrecision: number;
    quantityStep: number;
    maxLeverage: number;
    marginModes: ('isolated' | 'cross')[];
    orderbookType: 'full' | 'top-of-book';
    tradingHours?: string;     // e.g. "24/7" or "Sun 22:00 – Fri 22:00 UTC"
}

// ─── Market Data Types ──────────────────────────────────────────────────────

export interface TickerData {
    bid: number;
    ask: number;
    timestamp: number;
    spread?: number;
    lastPrice?: number;
    quoteVolume?: number;
    percentage?: number;
    /** 24h high — for volatility filter */
    high24h?: number;
    /** 24h low — for volatility filter */
    low24h?: number;
}

export interface AccountBalance {
    total: number;
    free: number;
    used: number;
    currency: string;
}

export interface FundingRateData {
    symbol: string;
    fundingRate: number;
    fundingTimestamp: number;
    nextFundingTimestamp?: number;
}

// ─── Order Types ────────────────────────────────────────────────────────────

export interface CreateOrderRequest {
    symbol: string;
    side: 'BUY' | 'SELL';
    type: 'MARKET' | 'LIMIT' | 'STOP' | 'STOP_MARKET' | 'TAKE_PROFIT_MARKET';
    price?: number;
    stopPrice?: number;
    quantity: number;
    reduceOnly?: boolean;
    timeInForce?: 'GTC' | 'IOC' | 'FOK';
    marginMode?: 'isolated' | 'cross';
    clientOrderId?: string;
    /** Exchange-specific params (e.g., { triggerPrice } for Binance stop_market) */
    params?: Record<string, unknown>;
}

export interface CreateOrderResult {
    orderId: string;
    status: 'NEW' | 'FILLED' | 'CANCELLED' | 'REJECTED' | 'PARTIALLY_FILLED';
    filledPrice?: number;
    filledQuantity?: number;
    feeUsdt?: number;     // Fee in USDT (extracted from CCXT order result)
    raw?: unknown;
}

export interface OrderInfo {
    orderId: string;
    symbol: string;
    side: 'BUY' | 'SELL';
    type: string;
    status: string;
    price?: number;
    stopPrice?: number;
    quantity: number;
    filledQuantity: number;
    timestamp: number;
    reduceOnly?: boolean;
}

export interface TradeInfo {
    tradeId: string;
    orderId: string;
    symbol: string;
    side: 'BUY' | 'SELL';
    price: number;
    quantity: number;
    fee: number;
    timestamp: number;
}

export interface IncomeRecord {
    incomeType: string;     // REALIZED_PNL, FUNDING_FEE, COMMISSION, etc.
    symbol: string;         // BTCUSDT, ETHUSDT
    income: number;         // PnL amount (can be negative)
    asset: string;          // USDT
    timestamp: number;
    tradeId?: string;       // For REALIZED_PNL type
}

export interface OIEntry {
    symbol: string;
    sumOpenInterest: string;
    sumOpenInterestValue: string;
    timestamp: number;
}

// ─── Exchange Adapter Interface ─────────────────────────────────────────────

export interface ExchangeAdapter {
    // === Identity ===
    readonly id: string;
    readonly marketType: 'crypto';
    readonly supports: {
        rest: boolean;
        ws: boolean;
        fundingRate: boolean;
        marginModes: boolean;
        leverageConfig: boolean;
    };

    // === Lifecycle ===
    initialize(): Promise<void>;
    dispose(): void;

    // === Symbol Normalization ===
    toExchangeSymbol(internal: string): string;
    fromExchangeSymbol(raw: string): string;
    getAvailableSymbols(): string[];

    // === Market Data (Required) ===
    fetchOHLCV(symbol: string, timeframe: string, since?: number, limit?: number): Promise<CandleData[]>;
    fetchOrderbook(symbol: string, depth?: number): Promise<OrderbookData>;
    fetchTicker(symbol: string): Promise<TickerData>;
    fetchTickers(symbols?: string[]): Promise<Record<string, TickerData>>;

    // === Account (Required) ===
    fetchBalance(): Promise<AccountBalance>;
    fetchOpenPositions(): Promise<OpenPosition[]>;

    // === Orders (Required) ===
    createOrder(order: CreateOrderRequest): Promise<CreateOrderResult>;
    cancelOrder(orderId: string, symbol: string): Promise<boolean>;
    fetchOrder(orderId: string, symbol: string): Promise<OrderInfo>;

    // === Orders (Optional) ===
    fetchOpenOrders?(symbol?: string): Promise<OrderInfo[]>;
    cancelAllOrders?(symbol: string): Promise<number>;
    fetchMyTrades?(symbol: string, since?: number, limit?: number): Promise<TradeInfo[]>;

    // === Risk Setup (Optional — Crypto only) ===
    setLeverage?(leverage: number, symbol: string): Promise<void>;
    setMarginMode?(mode: 'isolated' | 'cross', symbol: string): Promise<void>;
    fetchFundingRate?(symbol: string): Promise<FundingRateData | null>;
    fetchIncomeHistory?(params: {
        incomeType?: string;
        symbol?: string;
        startTime?: number;
        endTime?: number;
        limit?: number;
    }): Promise<IncomeRecord[]>;

    // === Precision (Required) ===
    amountToPrecision(symbol: string, amount: number): string;
    priceToPrecision(symbol: string, price: number): string;

    // === Streaming (Optional) ===
    subscribeQuotes?(symbol: string, onUpdate: (tick: TickerData) => void): () => void;

    // === Public Market Data (Optional — raw API endpoints) ===
    fetchOpenInterestHist?(symbol: string, period?: string, limit?: number): Promise<OIEntry[]>;
}

export default ExchangeAdapter;
