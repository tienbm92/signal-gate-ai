# Phase 10: Live Integration Test (Testnet + Seed User)

## Mục tiêu
Test end-to-end full pipeline trên Bybit/OKX testnet với seed user từ Phase 7.5. Verify toàn bộ system hoạt động đúng: scanner → market data → scoring → entry → position management → learning → notifications. Khi OK → enable Telegram auth cho user thật.

## Tài liệu BẮT BUỘC đọc trước
- `docs/index.md` — Docs index, AI Routing Guide, System Vision, Component Mapping, Build & Run
- `docs/standards/ai-implementation-workflow.md` — AI implementation workflow
- `docs/standards/coding-conventions.md` — Coding conventions

## Phụ thuộc
- Phase 7.5 (Seed test user + bypass auth)
- Phase 8 (Telegram Bot + API Gateway)
- Phase 9 (Multi-Exchange Adapter + testnet support)

## Docs tham chiếu
- `docs/architecture/workflows/entry-flow.md` — Entry pipeline, order placement
- `docs/architecture/workflows/position-flow.md` — State machine, SL trailing
- `docs/architecture/workflows/order-lifecycle.md` — Full state journey
- `docs/architecture/exchange/connection-manager.md` — Testnet connection
- `docs/architecture/scoring-system/` — 7 scoring layers
- `docs/architecture/design-patterns.md` — Adapter, Pipeline, State Machine patterns

## Tasks

### Test Environment Setup

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 1 | Testnet configuration | — | `.env.test` | Bybit/OKX testnet endpoints, testnet API keys, fake USDT balance | `docs/architecture/exchange/index.md` |
| 2 | Test runner setup | — | `scripts/testnet-runner.ts` | Script khởi động hệ thống với test user, run full cycle, output report | — |
| 3 | Logging for testnet | Observer | `backend/src/utils/logger.ts` | Structured logging với test mode context — output JSON để parse report | `docs/standards/coding-conventions.md` (Section 5) |

### Pipeline Test: Market Domain (L1 + L2)

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 4 | Test L1 Market Regime | Pipeline | `backend/src/__tests__/integration/l1.test.ts` | Fetch real testnet klines → L1 MFR → verify risk label (LOW/MODERATE/ELEVATED/HIGH), totalRisk 0-1 | `docs/architecture/scoring-system/layer1-market-regime.md` |
| 5 | Test L2 Market Direction | Pipeline | `backend/src/__tests__/integration/l2.test.ts` | Fetch real testnet klines → L2 Direction → verify net direction (BULLISH/BEARISH/NEUTRAL), confidence 0-1 | `docs/architecture/scoring-system/layer2-market-direction.md` |
| 6 | Test Market Data Cache | Cache-Aside | `backend/src/__tests__/integration/dataCache.test.ts` | Fetch klines 2 lần → lần 1 cache miss, lần 2 cache hit → verify TTL invalidation | `docs/architecture/domains/market.md` (Market Data Cache) |

### Pipeline Test: Signal + Decision (L3 + L4)

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 7 | Test L3 Signal Quality | Pipeline | `backend/src/__tests__/integration/l3.test.ts` | Real testnet symbol data → L3 scoring → verify score 0-10, signal type classification | `docs/architecture/scoring-system/layer3-signal-quality.md` |
| 8 | Test L4 Decision Tree | Pipeline | `backend/src/__tests__/integration/l4.test.ts` | L3 output + L1+L2 → L4 Decision Tree → verify direction (LONG/SHORT/SKIP), confidence, entry zone | `docs/architecture/scoring-system/layer4-direction-decision.md` |
| 9 | Test Decision → Prediction save | Repository | `backend/src/__tests__/integration/predictionSave.test.ts` | L4 output → INSERT predictions DB → verify row exists, fields correct | `docs/database/index.md` (predictions table) |

### Pipeline Test: Entry (L5)

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 10 | Test L5 Entry Cascade | Cascade/Fail-Fast | `backend/src/__tests__/integration/l5.test.ts` | Prediction + fresh market data → 5-Tier cascade → verify each tier PASS/FAIL, early exit on fail | `docs/architecture/scoring-system/layer5-entry-confirmation.md` |
| 11 | Test Entry → Order placement | Saga | `backend/src/__tests__/integration/entryOrder.test.ts` | L5 PASS → place testnet order → verify order filled, position created, audit log written | `docs/architecture/workflows/entry-flow.md` |
| 12 | Test Entry evidence tracking | Repository | `backend/src/__tests__/integration/entryEvidence.test.ts` | Verify entry evidence saved: gate_score, funding_rate, slippage, fill_latency | `docs/database/index.md` (trades table) |

### Pipeline Test: Position Management (L6)

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 13 | Test L6 State Machine | State Machine | `backend/src/__tests__/integration/l6.test.ts` | Open testnet position → simulate price moves → verify state transitions: NEW → HOLD → PROFIT_ZONE → TRAIL_ACTIVE → LOCK_BE → SCALE_OUT → CLOSED | `docs/architecture/scoring-system/layer6-position-management.md` |
| 14 | Test SL trailing | State Machine | `backend/src/__tests__/integration/slTrailing.test.ts` | Position in profit → verify SL moves up via MTF Chandelier → SL never moves down | `docs/architecture/position/index.md` (MTF Chandelier) |
| 15 | Test scale-out | State Machine | `backend/src/__tests__/integration/scaleOut.test.ts` | Position PnL > 10% → verify 50% close, SL moved to entry, partial trade created | `docs/database/index.md` (trades table: is_partial, parent_trade_id) |
| 16 | Test emergency close | State Machine | `backend/src/__tests__/integration/emergencyClose.test.ts` | Position PnL < -3% → verify emergency close, state transition logged | `docs/architecture/position/index.md` (Emergency Close Logic) |
| 17 | Test position state log | Repository | `backend/src/__tests__/integration/stateLog.test.ts` | Every state transition → verify position_state_log row: state, price_at_transition, unrealized_pnl_usdt | `docs/database/index.md` (position_state_log table) |

### Pipeline Test: Learning (L7)

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 18 | Test L7 Learning | Pipeline | `backend/src/__tests__/integration/l7.test.ts` | Closed trade → L7 Pattern Counting → verify patterns counted, distilled rules generated | `docs/architecture/scoring-system/layer7-learning.md` |
| 19 | Test Learning → Entry feedback | Pipeline | `backend/src/__tests__/integration/learningFeedback.test.ts` | Distilled rules → injected vào L5 Tier 0.5 → verify "avoid" rules skip matching setups | `docs/architecture/domains/entry.md` (Tier 0.5) |

### Notification + Integration Test

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 20 | Test Telegram notifications | Observer | `backend/src/__tests__/integration/notifications.test.ts` | Trade entry → Telegram alert sent; Trade exit → PnL summary sent; Emergency → alert sent | `docs/architecture/multi-tenant/index.md` (Notifications) |
| 20b | Test SOC monitoring pipeline | Pipeline | `backend/src/__tests__/integration/socPipeline.test.ts` | Run SOC cycle → verify all 8 phases execute, threshold breach detected, incident response triggered, auto-scheduler interval correct | `skills/signal-gate-monitor/SKILL.md` |
| 21 | Test exchange health monitoring | Circuit Breaker | `backend/src/__tests__/integration/exchangeHealth.test.ts` | Simulate exchange down → circuit breaker triggers → skip predictions → exchange recovers → resume | `docs/architecture/multi-tenant/index.md` (Exchange Health) |
| 22 | Test reconciliation | Pipeline | `backend/src/__tests__/integration/reconciliation.test.ts` | DB position vs testnet position → verify reconcile detects and handles discrepancies | `docs/architecture/workflows/reconciliation.md` |

### Production Readiness Check

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 23 | Audit log verification | Repository | — | Run full cycle → verify audit_logs: config changes, position states, trade entries/exits all logged | `docs/database/index.md` (audit_logs table) |
| 24 | DB query performance | — | — | Run EXPLAIN ANALYZE on key queries: findOpenByUserId, findByState, getLatestConfig → verify < 10ms | `docs/database/index.md` (indexes) |
| 25 | Test mode disable | — | `scripts/disable-test-mode.ts` | Set TEST_MODE=false → verify auth bypass disabled, test user cannot access without JWT | `docs/architecture/security/index.md` |
| 26 | **Quality Check: Full pipeline** | Pipeline | — | Run 5 full cycles on testnet → verify: no crashes, all states tested, notifications sent, PnL correct, learning feedback works | All docs above |
| 27 | **Quality Check: Production readiness report** | — | `docs/operations/testnet-report.md` | Document: cycles run, trades executed, states tested, issues found/fixed, differences testnet vs production, go/no-go decision | — |
| 28 | **Quality Check: Compile** | — | — | `npx tsc --noEmit` → 0 errors | — |

---

## Exit Criteria — Production Go/No-Go

**PHẢI đạt TẤT CẢ trước khi enable Telegram auth cho user thật:**

- [ ] 5+ full cycles chạy thành công trên testnet
- [ ] Ít nhất 1 trade entry → position → exit hoàn chỉnh
- [ ] Ít nhất 1 scale-out event
- [ ] Ít nhất 1 emergency close (simulated)
- [ ] Tất cả 8 position states tested
- [ ] Telegram notifications hoạt động
- [ ] SOC monitoring pipeline hoạt động (8 phases, auto-scheduler, incident response)
- [ ] Exchange health monitoring hoạt động
- [ ] PnL calculation correct (so sánh manual vs system)
- [ ] No memory leak (RSS stable after 5+ cycles)
- [ ] TEST_MODE=false → system yêu cầu auth bình thường
