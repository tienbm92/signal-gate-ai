# Phase 9: Multi-Exchange Adapter + Proxy Pool

## Mục tiêu
Implement ExchangeAdapter interface hoàn chỉnh, thêm Bybit/OKX adapters, proxy routing với health check + failover.

## Tài liệu BẮT BUỘC đọc trước
- `docs/index.md` — Docs index, AI Routing Guide, System Vision, Component Mapping, Build & Run

## Phụ thuộc
- Phase 7 (PostgreSQL + user_exchanges/proxies tables)
- Phase 8 (Telegram auth — bot thông báo proxy status)

## Docs tham chiếu
- `docs/architecture/exchange/index.md` — ExchangeAdapter interface, capabilities
- `docs/architecture/exchange/connection-manager.md` — Connection pool, API key per user, health
- `docs/architecture/multi-tenant/index.md` — Proxy architecture, routing, health check
- `docs/architecture/workflows/reconciliation.md` — DB vs exchange reconcile flow, recovery, startup check
- `docs/architecture/workflows/entry-flow.md` — Order placement, evidence tracking
- `docs/standards/tech-stack.md` — ccxt 4.5, adapter pattern

## Tasks

### Exchange Adapter Core

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|------|----------|---------------|
| 1 | ExchangeAdapter interface | Adapter | `backend/src/exchange/types.ts` | Define ExchangeAdapter interface + ExchangeCapabilities | `docs/architecture/exchange/index.md` (Core Interface) |
| 2 | Order normalization | Adapter | `backend/src/exchange/orderNormalizer.ts` | Core OrderParams → exchange-specific format | `docs/architecture/exchange/index.md` (Order Normalization) |
| 3 | Error handling + retry | Adapter | `backend/src/exchange/errorHandler.ts` | ExchangeError types, retry strategy (RATE_LIMIT → wait+retry, NETWORK_ERROR → fallback proxy, INVALID_ORDER → no retry) | `docs/architecture/exchange/index.md` (Error Handling) |

### Binance Adapter

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|------|----------|---------------|
| 4 | BinanceAdapter | Adapter | `backend/src/exchange/adapters/binanceAdapter.ts` | Implement ExchangeAdapter interface, proxy support, rate limit handling | `docs/architecture/exchange/index.md` (BinanceAdapter) |
| 5 | Binance capabilities | Adapter | `backend/src/exchange/adapters/binanceCapabilities.ts` | supportsReduceOnly, supportsTrailingStop, maxLeverage, fees, rate limits | `docs/architecture/exchange/index.md` (ExchangeCapabilities) |

### Bybit Adapter (new)

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|------|----------|---------------|
| 6 | BybitAdapter | Adapter | `backend/src/exchange/adapters/bybitAdapter.ts` | Unified Trading API (USDT), proxy support, rate limit handling | `docs/architecture/exchange/index.md` (BybitAdapter) |
| 7 | Bybit capabilities | Adapter | `backend/src/exchange/adapters/bybitCapabilities.ts` | supportsReduceOnly, supportsTrailingStop, supportsPartialClose, fees, rate limits | `docs/architecture/exchange/index.md` (ExchangeCapabilities) |

### OKX Adapter (new)

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|------|----------|---------------|
| 8 | OKXAdapter | Adapter | `backend/src/exchange/adapters/okxAdapter.ts` | Swap API (USDT-margined), proxy support, rate limit handling | `docs/architecture/exchange/index.md` (OKXAdapter) |
| 9 | OKX capabilities | Adapter | `backend/src/exchange/adapters/okxCapabilities.ts` | supportsReduceOnly, supportsTrailingStop, fees, rate limits | `docs/architecture/exchange/index.md` (ExchangeCapabilities) |

### Exchange Orchestrator

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|------|----------|---------------|
| 10 | Exchange orchestrator | Factory | `backend/src/exchange/orchestrator.ts` | Factory: create adapter per exchange, per-user proxy injection, route orders | `docs/architecture/exchange/index.md` |
| 11 | Entry → Exchange handoff | Adapter | `backend/src/exchange/orderExecutor.ts` | Receive OrderReady[] từ Entry Domain → call Exchange Orchestrator placeOrder → log execution result | `docs/architecture/domains/entry.md` (OrderReady output) |
| 12 | Position reconciliation | — | `backend/src/exchange/reconciliation.ts` | On startup: compare DB positions vs exchange open positions → reconcile missing/stale positions | `docs/architecture/workflows/reconciliation.md` (Startup Check, Recovery flow) |
| 13 | ReconcileWorker | Pipeline | `backend/src/workers/reconcileWorker.ts` | Periodic reconcile (interval based on open position count: 60m/30m/15m), startup immediate check, handle discrepancies (missing in DB → recover, missing on exchange → force close), alert admin, transaction-safe | `docs/architecture/workflows/reconciliation.md` (Reconcile Flow, Recovery, Force Close, Frequency table) |
| 14 | Multi-exchange cycle | Saga | `backend/src/exchange/multiExchangeCycle.ts` | RunCycle flow: fetch active users → fetch market data once (shared) → per-user pipeline → execute orders → invalidate cache. Per-user spread timing (stagger cycle start times) | `docs/architecture/multi-tenant/index.md` (Cycle Execution), `docs/architecture/workflows/order-lifecycle.md` (Phase 1-5) |

### Proxy Pool

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|------|----------|---------------|
| 14 | Proxy router | Connection Pool | `backend/src/exchange/proxyRouter.ts` | Find active proxy for user, sticky sessions (same user → same proxy), failover to next available | `docs/architecture/multi-tenant/index.md` (Proxy Routing) |
| 15 | Health check | Circuit Breaker | `backend/src/exchange/proxyHealthCheck.ts` | Ping proxy every 30s, mark down after 3 consecutive failures, alert on status change | `docs/architecture/multi-tenant/index.md` (Proxy Health Check) |
| 16 | Proxy repository | Repository | `backend/src/db/repositories/proxyRepository.ts` | CRUD proxies, query active proxies, update assigned_users | `docs/database/index.md` (proxies table) |

### Quality Control

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|------|----------|---------------|
| 17 | **Quality Check: Adapter interface** | — | `backend/src/exchange/__tests__/adapterInterface.test.ts` | Test tất cả adapters implement ExchangeAdapter interface: getTicker, getKlines, placeOrder, setStopLoss, closePosition | `docs/architecture/exchange/index.md` (Core Interface) |
| 18 | **Quality Check: Order normalization** | — | `backend/src/exchange/__tests__/orderNormalizer.test.ts` | Test OrderParams → Binance/Bybit/OKX format, reduceOnly flag, SL/TP params | `docs/architecture/exchange/index.md` (Order Normalization) |
| 19 | **Quality Check: Error handling** | — | `backend/src/exchange/__tests__/errorHandler.test.ts` | Test error classification, retry strategy per error type, proxy failover | `docs/architecture/exchange/index.md` (Error Handling) |
| 20 | **Quality Check: Proxy routing** | — | `backend/src/exchange/__tests__/proxyRouter.test.ts` | Test sticky sessions, failover, health check status changes | `docs/architecture/multi-tenant/index.md` (Proxy Architecture) |
| 21 | **Quality Check: Capabilities** | — | `backend/src/exchange/__tests__/capabilities.test.ts` | Test mỗi exchange capabilities đúng (maxLeverage, feeMaker/feeTaker, supported features) | `docs/architecture/exchange/index.md` (ExchangeCapabilities) |
| 22 | **Quality Check: Entry → Exchange flow** | — | `backend/src/exchange/__tests__/orderExecutor.test.ts` | Test OrderReady → placeOrder → trade creation in DB, error handling (order reject, insufficient margin) | `docs/architecture/domains/entry.md` (OrderReady) |
| 23 | **Quality Check: Reconciliation** | — | `backend/src/exchange/__tests__/reconciliation.test.ts` | Test startup + periodic reconcile: DB position missing on exchange → mark closed + create trade, exchange position missing in DB → recover with prediction_id=NULL, size mismatch → update, alert admin on discrepancy | `docs/architecture/workflows/reconciliation.md` (Handle Discrepancies, Recovery, Force Close) |
| 24 | **Quality Check: Compile** | — | `npx tsc --noEmit` → 0 errors | — |
