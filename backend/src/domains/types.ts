/**
 * Shared domain types — extracted from adapter/legacy types.
 * These are pure type definitions with NO implementation logic.
 */

// ─── Candle ─────────────────────────────────────────────────────────────────

/**
 * Normalized OHLCV candle.
 * Source: backend/src/types/market.ts → CandleData
 */
export interface Candle {
    timestamp: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
}

// ─── Ticker ─────────────────────────────────────────────────────────────────

/**
 * Normalized ticker snapshot.
 * Source: backend/src/adapters/types.ts → TickerData
 */
export interface Ticker {
    bid: number;
    ask: number;
    timestamp: number;
    spread?: number;
    lastPrice?: number;
    quoteVolume?: number;
    percentage?: number;
    high24h?: number;
    low24h?: number;
}

// ─── OrderBook ──────────────────────────────────────────────────────────────

/**
 * Normalized order book snapshot.
 * Source: backend/src/types/market.ts → OrderbookData
 */
export interface OrderBook {
    bids: Array<[number, number]>;  // [price, quantity]
    asks: Array<[number, number]>;  // [price, quantity]
    timestamp: number;
}

// ─── Balance ────────────────────────────────────────────────────────────────

/**
 * Normalized account balance.
 * Source: backend/src/adapters/types.ts → AccountBalance
 */
export interface Balance {
    total: number;
    free: number;
    used: number;
    currency: string;
}

// ─── Position (domain-level) ────────────────────────────────────────────────

/**
 * Compact position interface for domain use.
 * Source: backend/src/types/market.ts → OpenPosition (simplified)
 */
export interface Position {
    symbol: string;
    side: 'LONG' | 'SHORT';
    entry: number;
    current: number;
    pnlPct: number;
    durationHours: number;
    quantity: number;
    leverage: number;
    stopLossPrice?: number;
    takeProfitPrice?: number;
    pnlPeak?: number;
    timestamp?: number;
}

// ─── OrderParams ────────────────────────────────────────────────────────────

/**
 * Normalized order creation parameters.
 * Source: backend/src/adapters/types.ts → CreateOrderRequest (simplified)
 */
export interface OrderParams {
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
}
