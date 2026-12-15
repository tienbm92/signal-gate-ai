# Adapter Types — Binance Futures (ccxt)

> Tất cả type extensions cho Exchange Adapter layer. Source: `src/adapters/types.ts`.
> Các trường mới đều **optional** để giữ backward compatibility.

---

## 1. ExchangeAdapter Interface (updated)

```typescript
interface ExchangeAdapter {
    id: string;                                    // 'binance', 'bybit'
    marketType: 'CRYPTO';
    supports: { rest: boolean; ws: boolean };
    metadata: ExchangeMetadata;

    fetchOHLCV(symbol: string, timeframe: string, since?: number, limit?: number): Promise<CandleData[]>;
    fetchOrderbook(symbol: string): Promise<OrderbookData>;
    fetchTicker(symbol: string): Promise<TickerData>;
    createOrder(order: CreateOrderRequest): Promise<CreateOrderResult>;
    cancelOrder(orderId: string): Promise<boolean>;
    fetchOpenPositions(): Promise<OpenPosition[]>;
    subscribeQuotes(symbol: string, onUpdate: (tick: TickerData) => void): () => void;
}
```

## 2. ExchangeMetadata (MỚI)

Adapter trả metadata cho caller biết capabilities:
```typescript
interface ExchangeMetadata {
    pricePrecision: number;          // Số decimal cho giá (Crypto: 2-8)
    quantityStep: number;            // Min lot step (Crypto: 0.001)
    minNotional?: number;            // Min order value
    maxLeverage: number;             // Max leverage cho provider/instrument
    marginModes?: ('isolated' | 'cross')[];  // Crypto only
    orderbookType?: 'FULL';  // Binance = FULL depth
    tradingHours?: string;           // '24/7' | '24/5' | custom
}
```

## 3. TickerData (MỚI — thay tuple)

```typescript
interface TickerData {
    bid: number;
    ask: number;
    timestamp: number;
    spread?: number;          // ask - bid
    lastPrice?: number;       // Last trade price
}
```

## 4. CreateOrderRequest (updated)

```typescript
interface CreateOrderRequest {
    symbol: string;
    side: 'BUY' | 'SELL';
    type: 'MARKET' | 'LIMIT' | 'STOP' | 'STOP_MARKET' | 'TAKE_PROFIT';
    price?: number;            // Required for LIMIT, STOP
    stopPrice?: number;        // For STOP_MARKET, TAKE_PROFIT (Crypto)
    quantity: number;
    clientOrderId?: string;
    marginMode?: 'isolated' | 'cross';  // Crypto only
}
```

## 5. CreateOrderResult (updated)

```typescript
interface CreateOrderResult {
    orderId: string;
    status: 'NEW' | 'FILLED' | 'CANCELLED' | 'REJECTED' | 'PARTIALLY_FILLED';
    filledPrice?: number;      // Actual fill price
    filledQuantity?: number;   // Actual filled quantity
    raw?: any;                 // Provider raw response (debugging)
}
```

## 6. ExchangeError (updated)

```typescript
interface ExchangeError extends Error {
    code: string;              // 'RATE_LIMIT' | 'AUTH_FAILED' | 'INVALID_ORDER' | 'NOT_FOUND' | 'SERVER_ERROR' | 'INSUFFICIENT_BALANCE'
    rateLimit: boolean;
    retryAfterMs?: number;     // Hint for retry timing
}
```

---

## 7. Existing Type Extensions (optional fields)

### MarketBrief additions

| Field | Type | Mô tả |
|-------|------|-------|
| `baseCurrency` | `string` | `BTC`, `ETH` |
| `quoteCurrency` | `string` | `USDT`, `USDC` |
| `liquidityTier` | `'HIGH'\|'MEDIUM'\|'LOW'` | Current liquidity assessment |
| `fundingRate` | `number` | 8h funding rate |

### OpenPosition additions

| Field | Type | Mô tả |
|-------|------|-------|
| *(none — crypto has no swap fees)* | | |

### DataPackage.metadata additions

| Field | Type | Mô tả |
|-------|------|-------|
| `marketType` | `'CRYPTO'` | Loại market đang phân tích |
| `provider` | `string` | Provider ID ('binance') |

