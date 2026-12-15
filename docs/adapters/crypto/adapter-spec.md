# Crypto Adapter Spec — Binance Futures (ccxt)

> Contract chi tiết cho Binance Futures adapter sử dụng ccxt library. Đây là tài liệu implementation-ready.

---

## 1. Interface Methods → ccxt/Binance Endpoints

| Adapter Method | ccxt Method | Binance Raw Endpoint | Notes |
|---------------|-------------|---------------------|-------|
| `fetchOHLCV` | `exchange.fetchOHLCV(symbol, timeframe, since, limit)` | `GET /fapi/v1/klines` | Returns `[timestamp, o, h, l, c, volume][]` |
| `fetchOrderbook` | `exchange.fetchOrderBook(symbol, limit)` | `GET /fapi/v1/depth` | Full depth with actual quantities |
| `fetchTicker` | `exchange.fetchTicker(symbol)` | `GET /fapi/v1/ticker/24hr` | bid, ask, last, volume, change |
| `createOrder` (market) | `exchange.createOrder(symbol, 'market', side, amount)` | `POST /fapi/v1/order` | Fills immediately |
| `createOrder` (limit) | `exchange.createOrder(symbol, 'limit', side, amount, price)` | `POST /fapi/v1/order` | `timeInForce: 'GTC'` default |
| `createOrder` (stop) | `exchange.createOrder(symbol, 'stop_market', side, amount, undefined, { stopPrice })` | `POST /fapi/v1/order` | `type: 'STOP_MARKET'` |
| `cancelOrder` | `exchange.cancelOrder(orderId, symbol)` | `DELETE /fapi/v1/order` | Requires symbol + orderId |
| `fetchOpenPositions` | `exchange.fetchPositions([symbol])` | `GET /fapi/v2/positionRisk` | Filter `positionAmt != 0` |
| `subscribeQuotes` | `exchange.watchTicker(symbol)` (ccxt pro) | `wss://fstream.binance.com/ws/{symbol}@ticker` | WebSocket, real-time |

---

## 2. Auth

```typescript
const exchange = new ccxt.binance({
    apiKey: config.apiKey,
    secret: config.apiSecret,
    options: {
        defaultType: 'future',        // Futures mode
        adjustForTimeDifference: true,
    },
    sandbox: config.testnet,           // true = testnet
});
```

Config (`my-settings.yaml`):
```yaml
exchange:
  provider: binance
  marketType: CRYPTO
  apiKey: "your-binance-api-key"
  apiSecret: "your-binance-secret"
  testnet: true
  marginMode: isolated    # 'isolated' | 'cross'
```

---

## 3. Symbol Normalization

| Canonical (system) | ccxt format | Binance raw |
|-------------------|-------------|-------------|
| `BTCUSDT` | `BTC/USDT` | `BTCUSDT` |
| `ETHUSDT` | `ETH/USDT` | `ETHUSDT` |
| `SOLUSDT` | `SOL/USDT` | `SOLUSDT` |

```typescript
function toCcxtSymbol(canonical: string): string {
    // BTCUSDT → BTC/USDT (insert / before last 4 chars for USDT pairs)
    return canonical.replace(/^(.+)(USDT|USDC|BUSD)$/, '$1/$2');
}
function fromCcxtSymbol(ccxtSymbol: string): string {
    return ccxtSymbol.replace('/', '');
}
```

---

## 4. Timeframe Mapping

| System TF | ccxt TF | Binance raw |
|-----------|---------|-------------|
| `1m` | `'1m'` | `1m` |
| `5m` | `'5m'` | `5m` |
| `15m` | `'15m'` | `15m` |
| `1h` | `'1h'` | `1h` |
| `4h` | `'4h'` | `4h` |
| `1d` | `'1d'` | `1d` |
| `1w` | `'1w'` | `1w` |

ccxt dùng lowercase strings — giống hệ thống, không cần mapping.

---

## 5. Response Schemas

### fetchOHLCV → CandleData
ccxt trả `[timestamp, open, high, low, close, volume][]`:
```typescript
const candles: CandleData[] = raw.map(([t, o, h, l, c, v]) => ({
    timestamp: t,
    open: o,
    high: h,
    low: l,
    close: c,
    volume: v,
}));
```

### fetchOrderbook → OrderbookData
ccxt trả `{ bids: [[price, qty], ...], asks: [[price, qty], ...], timestamp }`:
```typescript
const book: OrderbookData = {
    bids: raw.bids,   // Already [number, number][]
    asks: raw.asks,
    timestamp: raw.timestamp,
};
```

### fetchOpenPositions → OpenPosition[]
ccxt `fetchPositions` trả array of position objects:
```typescript
{
    symbol: 'BTC/USDT',
    side: 'long',          // ccxt lowercase
    entryPrice: 65000,
    markPrice: 65500,
    unrealizedPnl: 50.0,
    contracts: 0.01,
    leverage: 5,
    // ...
}
```
→ Map to `OpenPosition`:
```typescript
{
    symbol: 'BTCUSDT',
    side: 'LONG',           // uppercase
    entry: raw.entryPrice,
    current: raw.markPrice,
    pnlPct: (raw.markPrice - raw.entryPrice) / raw.entryPrice * 100,
    durationHours: computed,
    quantity: raw.contracts,
    leverage: raw.leverage,
}
```

---

## 6. Order Types (Binance Futures)

| Type | ccxt `type` param | Use Case |
|------|------------------|----------|
| MARKET | `'market'` | Immediate fill |
| LIMIT | `'limit'` | Specific price, GTC |
| STOP_MARKET | ccxt params: `{ stopPrice }` | Stop loss (market fill at stopPrice) |
| TAKE_PROFIT_MARKET | ccxt params: `{ stopPrice, type: 'TAKE_PROFIT_MARKET' }` | Take profit |
| TRAILING_STOP_MARKET | ccxt params: `{ callbackRate }` | Trailing stop |

---

## 7. Margin Mode Handling

```typescript
// Set margin mode per symbol (one-time)
await exchange.setMarginMode('isolated', 'BTC/USDT');
// Or
await exchange.setMarginMode('cross', 'BTC/USDT');

// Set leverage
await exchange.setLeverage(5, 'BTC/USDT');
```

**Note**: margin mode change fails if position is open. Adapter should catch and warn.

---

## 8. Crypto-specific Data

| Data | How to fetch | Inject where |
|------|-------------|--------------|
| Funding rate | `exchange.fetchFundingRate(symbol)` | `MarketContext.fundingRate` |
| Open Interest | `exchange.fapiPublicGetOpenInterest({ symbol })` | `MarketContext.openInterestChange1h` |
| Liquidations | WebSocket stream (nếu cần) | `MarketBrief` extension |

---

## 9. Error Codes (Binance-specific)

| HTTP | Binance Code | Adapter `.code` | `.rateLimit` |
|------|-------------|-----------------|-------------|
| 400 | -2010 | `INSUFFICIENT_BALANCE` | false |
| 400 | -1013 | `INVALID_QUANTITY` | false |
| 400 | -2022 | `ORDER_REJECTED` | false |
| 401 | -2015 | `AUTH_FAILED` | false |
| 418 | — | `IP_BANNED` | true |
| 429 | — | `RATE_LIMIT` | true |
| 500+ | — | `SERVER_ERROR` | false |

---

## 10. Rate Limits (Binance Futures)

| Type | Limit | Window |
|------|-------|--------|
| Request weight | 2400/min | Per IP |
| Order rate | 300/min | Per account |
| WebSocket connections | 300 | Per account |
| WebSocket messages | 5/s per connection | Per connection |
| Candle history | 1500 candles/request | Single request |
