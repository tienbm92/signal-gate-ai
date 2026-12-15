# Crypto Resources — Binance Futures (ccxt)

> Tài nguyên kỹ thuật cho Binance Futures. Sử dụng ccxt library như abstraction layer.

---

## Binance Futures API

| Resource | URL |
|----------|-----|
| **API Docs** | https://binance-docs.github.io/apidocs/futures/en/ |
| **Testnet Portal** | https://testnet.binancefuture.com |
| **Testnet Faucet** | Testnet portal → Transfer → Get test funds |
| **API Key Management** | https://www.binance.com/en/my/settings/api-management |
| **WebSocket Docs** | https://binance-docs.github.io/apidocs/futures/en/#websocket-market-streams |
| **Error Codes** | https://binance-docs.github.io/apidocs/futures/en/#error-codes |

## ccxt Library

| Resource | URL |
|----------|-----|
| **GitHub** | https://github.com/ccxt/ccxt |
| **Docs** | https://docs.ccxt.com/ |
| **Binance-specific** | https://docs.ccxt.com/exchanges/binance |
| **Pro (WebSocket)** | https://docs.ccxt.com/#pro |
| **npm** | `ccxt` (already in package.json) |

## Base URLs

| Env | REST | WebSocket |
|-----|------|-----------|
| Testnet | `https://testnet.binancefuture.com` | `wss://stream.binancefuture.com/ws` |
| Production | `https://fapi.binance.com` | `wss://fstream.binance.com/ws` |

ccxt handles this automatically with `sandbox: true/false`.

## Auth

- **Type**: API Key + Secret (HMAC-SHA256 signature)
- **Header**: `X-MBX-APIKEY: {apiKey}` (ccxt handles automatically)
- **Testnet**: separate API key from testnet portal
- **IP Whitelist**: recommended for production

## Rate Limits

| Type | Limit | Window | Recovery |
|------|-------|--------|----------|
| **Request weight** | 2400 | 1 minute | Per IP, resets each minute |
| **Order rate** | 300 | 1 minute | Per account |
| **Order rate (10s)** | 100 | 10 seconds | Per account |
| **WebSocket connections** | 300 | Per account | Close to open new |
| **WebSocket subscribe** | 200 streams | Per connection | Use combined streams |
| **Candle history** | 1500 candles | Per request | Paginate with `startTime` |

**ccxt rate limit built-in**: `exchange.rateLimit = 50` (ms between requests). Adapter nên dùng thay vì tự implement.

## WebSocket Streams (useful)

| Stream | URL suffix | Data |
|--------|-----------|------|
| Ticker | `{symbol}@ticker` | 24h stats, bid/ask |
| Book Ticker | `{symbol}@bookTicker` | Best bid/ask only (fastest) |
| Kline | `{symbol}@kline_{interval}` | Candle updates |
| Depth | `{symbol}@depth{levels}@{speed}` | Orderbook updates |
| Mark Price | `{symbol}@markPrice@1s` | Mark price + funding rate |
| Liquidation | `{symbol}@forceOrder` | Liquidation events |
| User Data | User Data Stream | Account + order updates |

## Futures-specific Endpoints (beyond standard ccxt)

| Endpoint | Method | ccxt equivalent | Notes |
|----------|--------|----------------|-------|
| `/fapi/v1/fundingRate` | GET | `fetchFundingRate()` | Current funding rate |
| `/fapi/v1/openInterest` | GET | `fapiPublicGetOpenInterest()` | Current OI |
| `/fapi/v2/positionRisk` | GET | `fetchPositions()` | All positions |
| `/fapi/v1/leverageBracket` | GET | — | Max leverage per symbol |

## Testnet Notes

- Testnet data may be stale or have different symbols
- Testnet API key ≠ production API key
- Free test funds available via faucet
- WebSocket streams available but less reliable

## Other Providers (future)

| Provider | Priority | Via | Auth | Notes |
|----------|----------|-----|------|-------|
| **Bybit** | P1 | ccxt | API Key + Secret | Very similar to Binance, easy adapter |
| OKX | P2 | ccxt | API Key + Secret + Passphrase | Futures support |
| Coinbase Adv | P3 | REST | OAuth/API Key | Spot only, no futures |
| Bitget | P3 | ccxt | API Key + Secret | Futures support |
