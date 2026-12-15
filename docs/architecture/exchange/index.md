# Exchange Adapters

> Adapter pattern — normalize multiple exchanges to common interface

---

## Core Interface

```typescript
interface ExchangeAdapter {
  // === Market Data ===
  getTicker(symbol: string): Promise<Ticker>;
  getKlines(symbol: string, timeframe: string, limit: number): Promise<Candle[]>;
  getOrderBook(symbol: string, depth?: number): Promise<OrderBook>;

  // === Account ===
  getAccountBalance(): Promise<Balance>;
  getPositions(): Promise<Position[]>;

  // === Orders ===
  placeOrder(params: OrderParams): Promise<OrderResult>;
  cancelOrder(orderId: string): Promise<void>;
  getOrder(orderId: string): Promise<OrderStatus>;

  // === Risk Management ===
  setStopLoss(positionId: string, price: number, size?: number): Promise<void>;
  setTakeProfit(positionId: string, price: number, size?: number): Promise<void>;
  closePosition(positionId: string, size?: number): Promise<CloseResult>;

  // === Capabilities ===
  readonly capabilities: ExchangeCapabilities;
  readonly name: string;
}
```

## Exchange Capabilities

```typescript
interface ExchangeCapabilities {
  supportsReduceOnly: boolean;
  supportsTrailingStop: boolean;
  supportsPartialClose: boolean;
  supportsIsolatedMargin: boolean;
  supportsCrossMargin: boolean;
  maxLeverage: number;
  feeMaker: number;
  feeTaker: number;
  rateLimit: { weight: number; windowMs: number };
  minOrderSize: number;
  tickSize: number;
}
```

## Adapter Implementations

### BinanceAdapter

```
- Futures API (USDT-margined)
- Proxy support via axios proxy config
- Rate limit: 2400 weight/min
- Margin: ISOLATED / CROSS
```

### BybitAdapter

```
- Unified Trading API (USDT)
- Proxy support via axios proxy config
- Rate limit: varies by endpoint
- Margin: ISOLATED / REGULAR_MARGIN
```

### OKXAdapter

```
- Swap API (USDT-margined)
- Proxy support via axios proxy config
- Rate limit: 20 requests/2s
- Margin: cross / isolated
```

---

## Config (per exchange)

```json
{
  "binance": {
    "enabled": true,
    "baseUrl": "https://fapi.binance.com",
    "proxy": "socks5://user:pass@proxy1:1080",
    "rateLimit": { "weight": 2400, "windowMs": 60000 },
    "defaultMarginType": "ISOLATED",
    "defaultLeverage": 5
  },
  "bybit": {
    "enabled": false,
    "baseUrl": "https://api.bybit.com",
    "proxy": null,
    "rateLimit": { "weight": 100, "windowMs": 1000 },
    "defaultMarginType": "ISOLATED",
    "defaultLeverage": 3
  }
}
```

---

## Order Normalization

Different exchanges have different order formats. Adapter normalizes:

```typescript
// Core order format (what Trading Engine uses)
interface OrderParams {
  symbol: string;
  side: 'BUY' | 'SELL';
  type: 'LIMIT' | 'MARKET' | 'STOP_MARKET' | 'TAKE_PROFIT_MARKET';
  size: number;
  price?: number;       // For LIMIT orders
  stopPrice?: number;   // For STOP/TP orders
  reduceOnly?: boolean;
  stopLoss?: number;
  takeProfit?: number;
}

// Each adapter converts to exchange-specific format
// e.g., Binance: { symbol, side, type, quantity, price?, reduceOnly }
//      Bybit: { category, symbol, side, orderType, qty, price?, reduceOnly }
```

### Binance Stop Market Order Requirement

⚠️ **Binance API yêu cầu `triggerPrice` trong `params` object cho stop_market orders.**

Nếu chỉ truyền `stopPrice` trong top-level params, ccxt sẽ throw error:
```
binance createOrder() requires a triggerPrice extra param for a stop_market order
```

**Correct format:**
```typescript
await adapter.createOrder({
  symbol: 'BTC/USDT',
  side: 'SELL',
  type: 'STOP_MARKET',
  quantity: 0.1,
  stopPrice: 50000,
  params: { triggerPrice: 50000 },  // REQUIRED cho Binance stop_market
  reduceOnly: true,
});
```

Both `stopPrice` (top-level) và `triggerPrice` (trong params) phải có cùng giá trị.

---

## Error Handling

```typescript
interface ExchangeError extends Error {
  type: 'RATE_LIMIT' | 'INSUFFICIENT_BALANCE' | 'INVALID_ORDER'
       | 'POSITION_NOT_FOUND' | 'PROXY_ERROR' | 'NETWORK_ERROR';
  exchange: string;
  retryable: boolean;
}

// Retry strategy:
// - RATE_LIMIT → wait + retry
// - NETWORK_ERROR / PROXY_ERROR → retry with fallback proxy
// - INVALID_ORDER / INSUFFICIENT_BALANCE → do NOT retry, log error
```

---

## Market Data Provider

> Adapter là source of truth cho mọi data từ sàn. MarketDataStore là cache layer phía trên.

### Flow

```
Worker → MarketDataStore.get(type, symbol, options)
           ↓ L1 hit (lru-cache, < 1ms)
           ↓ L2 hit (PostgreSQL, ~10ms)
           ↓ L3 fetch (ExchangeAdapter, 100ms-2s)
```

### Data Types

| Type | Source | Persist | TTL | Dedup |
|------|--------|---------|-----|-------|
| OHLCV | ccxt (standard) | PostgreSQL | Per timeframe | Yes |
| Ticker | ccxt (standard) | No | 1s | Yes |
| Orderbook | ccxt (standard) | No | 5s | Yes |
| OpenInterest | Raw API (exchange-specific) | PostgreSQL | 5min | Yes |
| FundingRate | ccxt (standard) | PostgreSQL | 8h | Yes |
| Liquidations | Raw API (exchange-specific) | PostgreSQL | 1min | Yes |

### Adapter responsibility

Adapter **phải** implement tất cả data fetch methods. Không được có code raw API call nào nằm ngoài adapter:

```typescript
interface ExchangeAdapter {
  // Standard (ccxt-backed)
  fetchOHLCV(symbol, timeframe, limit): Promise<Candle[]>
  fetchTicker(symbol): Promise<Ticker>
  fetchOrderbook(symbol, depth): Promise<Orderbook>
  fetchFundingRate(symbol): Promise<FundingRate>

  // Exchange-specific (raw API — encapsulated trong adapter)
  fetchOpenInterestHist(symbol, period, limit): Promise<OIEntry[]>
  fetchLiquidations(symbol, limit): Promise<LiquidationEntry[]>
}
```

### Adding new exchange

1. Implement `ExchangeAdapter` interface
2. Cung cấp raw API endpoints cho data types không có trong ccxt
3. Register trong `AdapterFactory`
4. MarketDataStore tự động dùng — worker code không đổi

**Chi tiết:** [`architecture/exchange/market-data-cache.md`](architecture/exchange/market-data-cache.md)
