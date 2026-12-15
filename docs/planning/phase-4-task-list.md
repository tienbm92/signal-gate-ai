# Phase 4: Market Domain (L1 MFR + L2 Direction + Shared Data Cache)

## Mục tiêu
Implement Market Domain hoàn chỉnh: L1 Market Regime (Noisy-OR), L2 Market Direction (Noisy-OR), Shared Market Data Cache.

## Tài liệu BẮT BUỘC đọc trước
- `docs/index.md` — Docs index, AI Routing Guide, System Vision, Component Mapping, Build & Run

## Phụ thuộc
- Phase 1 (types), Phase 2 (config schemas)

## Docs tham chiếu
- `docs/architecture/domains/market.md` — L1+L2 spec + Market Data Cache
- `docs/architecture/scoring-system/layer1.md` — L1 detail
- `docs/architecture/scoring-system/layer2.md` — L2 detail
- `docs/architecture/domains/index.md` — Data Sharing Model

## Tasks

### L1 — Market Regime (MFR)

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 1 | Evidence detectors (7) | Pipeline | — | `backend/src/domains/market/evidence/` | 7 evidence functions: regimeType, atrSpike, adxExtreme, volumeAnomaly, fundingRate, oiChange, correlationBreak | `docs/architecture/scoring-system/layer1.md` (evidence table, triggers) |
| 2 | Noisy-OR calculator | Pipeline | — | `backend/src/domains/market/noisyOr.ts` | `P(total) = 1 - Π(1 - w_i × P_i)` — generic noisy-OR implementation | `docs/architecture/scoring-system/layer1.md` (formula) |
| 3 | MFR orchestrator | Pipeline | — | `backend/src/domains/market/marketRegime.ts` | Fetch evidence → noisy-OR → label + adjustment | `docs/architecture/domains/market.md` (MFRResult output) |

### L2 — Market Direction

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 4 | Direction evidence (5) | Pipeline | — | `backend/src/domains/market/direction/evidence/` | 5 evidence functions: btcEma, btc4hChange, rsiMomentum, orderbookImbalance, fundingRateBias | `docs/architecture/scoring-system/layer2.md` (evidence table) |
| 5 | Direction calculator | Pipeline | — | `backend/src/domains/market/marketDirection.ts` | Independent bullish/bearish Noisy-OR → net direction, label, confidence | `docs/architecture/domains/market.md` (DirectionResult output) |

### Regime Risk Gate (L4 dependency)

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 6 | Regime Risk Gate | Pipeline | — | `backend/src/domains/market/regimeRiskGate.ts` | MFR HIGH + WEAK signal → SKIP. Decision Domain gọi function này từ Market Domain | `docs/architecture/scoring-system/layer4.md` (Evidence 2: Regime Risk Gate) |

### Shared Market Data Cache

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 7 | Cache engine | Cache-Aside | — | `backend/src/domains/market/dataCache.ts` | Fetch once per exchange, TTL-based invalidation, per-exchange isolation | `docs/architecture/domains/market.md` (Market Data Cache section) |
| 8 | Data fetcher | Adapter | — | `backend/src/domains/market/dataFetcher.ts` | Fetch klines (15m,1h,4h), funding, OI, orderbook, Fear&Greed từ exchange adapter | `docs/architecture/exchange/index.md` (adapter interface) |
| 9 | Market Domain orchestrator | Pipeline | — | `backend/src/domains/market/index.ts` | Combine L1 + L2 + regimeRiskGate → MarketState, dùng shared cache | `docs/architecture/domains/market.md` (Combined Output) |

### Quality Control

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|------|----------|---------------|
| 10 | **Quality Check: Noisy-OR math** | — | `backend/src/domains/market/__tests__/noisyOr.test.ts` | Test Noisy-OR formula: 7 evidence weights, P(risk) calculation, boundary cases (all 0, all 1) | `docs/architecture/scoring-system/layer1.md` (formula, evidence table) |
| 11 | **Quality Check: Direction logic** | — | `backend/src/domains/market/__tests__/direction.test.ts` | Test 5 evidence → bull/bear probability, net direction, label classification | `docs/architecture/scoring-system/layer2.md` |
| 12 | **Quality Check: Regime Risk Gate** | — | `backend/src/domains/market/__tests__/regimeRiskGate.test.ts` | Test MFR HIGH + WEAK → SKIP, all label combinations | `docs/architecture/scoring-system/layer4.md` (Evidence 2) |
| 13 | **Quality Check: Data Cache** | — | `backend/src/domains/market/__tests__/dataCache.test.ts` | Test TTL invalidation, per-exchange isolation, cache hit/miss | `docs/architecture/domains/market.md` (cache invalidation) |
| 14 | **Quality Check: Compile** | — | `npx tsc --noEmit` → 0 errors | — |
