# Adapters — Exchange Integration (Crypto)

> Reference docs cho exchange adapter layer — Binance Futures qua ccxt.

---

## Navigation

| Cần làm gì? | Đọc doc |
|-------------|---------|
| Hiểu tổng quan adapter layer: interface chung, design principles, symbol normalization | File này |
| Binance adapter spec — endpoints, auth, margin modes, SL/TP types | [crypto/adapter-spec.md](crypto/adapter-spec.md) |
| Binance/ccxt resources — API URLs, rate limits, WebSocket streams, testnet | [crypto/resources.md](crypto/resources.md) |
| Adapter types mở rộng — MarketBrief, OpenPosition, metadata fields | [types.md](types.md) |
| Crypto adapter overview + README | [crypto/README.md](crypto/README.md) |

---

## Interface Chung (`ExchangeAdapter`)

Source: `src/adapters/types.ts`

Xem code: [backend/src/adapters/types.ts](../../backend/src/adapters/types.ts)

Key methods: `fetchOHLCV`, `fetchOrderbook`, `fetchTicker`, `createOrder`, `cancelOrder`, `fetchOpenPositions`

---

## Design Principles

| Principle | Giải thích |
|-----------|-----------|
| **Một interface, nhiều provider** | Scanner/Execution chỉ biết `ExchangeAdapter` |
| **Symbol canonical** | Hệ thống dùng `BTCUSDT`. Adapter tự mapping sang `BTC/USDT` |
| **Timestamps UTC epoch-ms** | Mọi timestamp trả về phải là epoch milliseconds UTC |
| **Normalized types** | Adapter trả cùng shape cho mọi provider |
| **Error structured** | `ExchangeError` với `.code` và `.rateLimit` boolean |
| **Config-driven** | Provider selection + credentials từ config |

---

## Symbol Normalization

| Canonical (system) | Binance (ccxt) |
|--------|----------------|
| `BTCUSDT` | `BTC/USDT` |
| `ETHUSDT` | `ETH/USDT` |
| `SOLUSDT` | `SOL/USDT` |

---

## File Map

```
docs/adapters/
├── index.md                      ← Đọc file này
├── types.md                      # Types mở rộng
├── crypto/
│   ├── README.md                 # Overview
│   ├── adapter-spec.md           # Binance/ccxt spec
│   └── resources.md              # API reference

src/adapters/
├── types.ts                      # ExchangeAdapter interface
├── index.ts                      # Adapter registry/factory
└── crypto/
    └── binanceAdapter.ts         # Binance/ccxt implementation
```
