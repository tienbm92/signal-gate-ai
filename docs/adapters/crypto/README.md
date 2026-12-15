# Crypto Exchange Adapter — Overview

> Provider đầu tiên: **Binance Futures** (via ccxt). Đây là adapter wrap code hiện tại (scanner.ts, executor.ts) vào interface chung `ExchangeAdapter`.

---

## Mục tiêu

1. Wrap existing ccxt-based code vào `ExchangeAdapter` interface — zero behavior change
2. Cho phép thêm provider khác (Bybit, Coinbase) bằng cách implement cùng interface
3. Giữ backward compatibility: nếu config không đổi → system hoạt động y hệt

## Tại sao Crypto Adapter = refactor, không build from scratch?

Codebase hiện tại đã dùng ccxt trực tiếp trong:

- `scanner.ts` → `ccxt.fetchOHLCV()`, `ccxt.fetchTicker()`, `ccxt.fapiPublicGetOpenInterest()`
- `executor.ts` → `ccxt.createOrder()`, `ccxt.cancelOrder()`, `ccxt.fetchOpenOrders()`
- `globalContext.ts` → `ccxt.fetchTicker('BTC/USDT')`
- `symbolContext.ts` → `ccxt.fetchFundingRate()`

**Task**: extract ccxt calls → wrap trong `BinanceAdapter implements ExchangeAdapter`

## Sub-docs

| Doc | Nội dung |
|-----|----------|
| [adapter-spec.md](adapter-spec.md) | Binance/ccxt endpoint mapping, margin modes, order types, response schemas |
| [resources.md](resources.md) | Binance API URLs, rate limits, WebSocket streams, testnet config |

## Source Files

| File | Dòng | Mô tả |
|------|------|-------|
| `src/adapters/types.ts` | ~60 | `ExchangeAdapter` interface (shared) |
| `src/adapters/crypto/binanceAdapter.ts` | DONE | Binance/ccxt wrapper implementation |

## Providers

| Provider | Priority | Via | Notes |
|----------|----------|-----|-------|
| **Binance Futures** | P0 — implementing | ccxt | Existing code, wrap vào adapter |
| Bybit | P1 | ccxt | Similar API, easy adapter |
| Coinbase Advanced | P2 | REST | No futures, spot only |
| OKX | P2 | ccxt | Futures support |
