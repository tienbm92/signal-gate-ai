# Signal Gate AI — Docs Index

> **File DUY NHẤT AI cần đọc khi mới vào dự án.**
> DDD Multi-Tenant Architecture | V3 Migration (feature/v2-revamp)
> **Updated:** 2026-07-06 — Doc audit: fixed all V3 refs, scoring thresholds synced, snapshot mechanism added

---

## 0. DOC VERSION SNAPSHOT

> **Cơ chế sync docs với code:** Mỗi lần update docs, snapshot commit hash hiện tại vào đây.
> Lần sau cần update docs: `git diff <snapshot_hash>..HEAD -- backend/src/ config/score-config.json` → chỉ cần audit files thay đổi.

| Field | Value |
|-------|-------|
| **Doc Snapshot Commit** | `287af85e5e5b40862d56fa832ef1e8946858d65a` |
| **Snapshot Date** | 2026-08-15 |
| **Last Audit** | 2026-08-15 — Full audit: Pipeline pattern + 11 stages + orchestrators + extracted modules |

### Doc Update Workflow (AI tự đọc và làm theo)

```
KHI ĐƯỢC YÊU CẦU UPDATE DOCS:

1. Lấy doc_snapshot_commit từ file này (section 0)
2. Chạy: git diff <doc_snapshot_commit>..HEAD -- backend/src/ config/score-config.json
3. Chỉ audit những file thay đổi trong diff
4. Cập nhật docs bị ảnh hưởng
5. Cập nhật doc_snapshot_commit = HEAD
6. Cập nhật Snapshot Date = hôm nay
7. Commit với message: "docs: sync with code @ <new_commit_hash>"

→ KHÔNG cần audit toàn bộ docs mỗi lần — chỉ diff từ snapshot.
→ Nếu diff quá lớn (>50 files) hoặc không tìm thấy snapshot → full audit.
```

---

## 0.5. AI ONBOARDING PROTOCOL — BẮT BUỘC KHI VÀO SESSION MỚI

**AI PHẢI đi qua 4 bước này TRƯỚC khi làm bất cứ gì:**

| Bước | Hành động | Mục đích |
|------|-----------|----------|
| 1 | Check `backend/graphify-out/graph.json` có tồn tại? | Biết project structure |
| 2 | Nếu CÓ → `cd backend && graphify query "project architecture overview"` | Understand dependencies |
|   | Nếu KHÔNG → `cd backend && /graphify .` | Build knowledge graph |
| 3 | Đọc file này (`docs/index.md`) | Map tổng thể |
| 4 | Nếu task cụ thể → Đọc section tương ứng trong "AI Routing Guide" | Context cụ thể |

**⚠️ Lưu ý:** graphify-out nằm trong `backend/` folder, KHÔNG phải root. Mọi graphify commands đều phải `cd backend` trước.

### graphify Quick Commands

```bash
# cd vào backend folder trước
cd backend

# Understand architecture
graphify query "what are the main domains?"

# Impact assessment trước khi code
graphify query "what depends on positionWorkerV3.ts?"

# Data flow validation
graphify query "data flow from scanner to entry"

# Explain specific module
graphify explain "exitThresholdResolver"

# Trace path between 2 concepts
graphify path "scannerWorkerV3" "entryWorker"
```

### Khi nào rebuild graphify?

- Sau major refactor (>10 files thay đổi) → `cd backend && graphify . --update`
- Sau khi thêm domain mới → `cd backend && graphify . --update`
- Mỗi 2 tuần → `cd backend && graphify . --update`
- Khi query trả về kết quả lạ → Check `backend/graphify-out/GRAPH_REPORT.md`, rebuild nếu cần

---

## 1. AI Routing Guide — Đọc gì khi nào?

**Khi AI mới vào dự án, làm theo thứ tự:**

| Bước | Đọc | Tại sao |
|------|-----|---------|
| 0 | [`architecture/design-patterns.md`](architecture/design-patterns.md) | **BẮT BUỘC trước khi implement** — xác định pattern áp dụng cho task |
| 1 | File này (`docs/index.md`) | Map tổng thể — biết file nào ở đâu |
| 2 | `architecture/index.md` | Hiểu kiến trúc hệ thống |
| 3 | [`architecture/domains/index.md`](architecture/domains/index.md) | Hiểu 6 DDD domains và dependencies |
| 4 | Domain cần làm việc | Chi tiết domain đó |
| 5 | `architecture/scoring-system/layerX.md` | Chi tiết scoring layer cần modify |

**Khi cần fix bug / understand code hiện tại:**

| Nhu cầu | Đọc |
|---------|-----|
| Worker timeout / cycle fail | `modules/index.md` → `backend/logs/backend.log` |
| Entry không execute | `modules/index.md` → `entryWorker.ts` |
| SL không move / scale-out loop | `modules/execution.md` → `slGuardianV3.ts`, `exitManagerV3.ts`, `positionWorkerV3.ts` |
| Scale-out escalation | `positionWorkerV3.ts` → thesis monitoring loop |
| Profit protection | `positionWorkerV3.ts` → profit protection section |
| Score-driven exit thresholds | `config/exitThresholdResolver.ts` → `config/score-config.json` (exitThresholds) |
| Discord không gửi | `integrations/index.md` → `discordWebhook.ts` |

**Khi optimize winrate / cải thiện system performance:**

| Task | Đọc trước | Sau đó đọc |
|------|----------|----------|
| Tổng thể investigation + plan | [`plans/wr-improvement-phase3-plan.md`](plans/wr-improvement-phase3-plan.md) | [`plans/wr-improvement-phase3-research.md`](plans/wr-improvement-phase3-research.md) |
| Symbol blacklist + time gating | `plans/wr-improvement-phase3-plan.md` → Phase 0 | `scannerWorkerV3.ts`, `entryWorker.ts`, `score-config.json` |
| Emergency SL threshold | `plans/wr-improvement-phase3-plan.md` → Phase 1 | `exitThresholdResolver.ts`, `score-config.json` (exitThresholds) |
| Profit protection + scale-out | `plans/wr-improvement-phase3-plan.md` → Phase 2 | `positionWorkerV3.ts`, `slGuardianV3.ts`, `exitManagerV3.ts` |
| Thêm/bớt evidence, điều chỉnh weights | `plans/winrate-improvement-phase2.md` → Part A | `architecture/domains/signal.md` → `evidence/index.ts` |
| SL distance theo ATR per symbol | `plans/winrate-improvement-phase2.md` → Part B-B2 | `slGuardianV3.ts` → `utils/helpers.ts` |
| Breakeven trigger linh hoạt theo score | `plans/winrate-improvement-phase2.md` → Part B-B4 | `domains/position/breakeven.ts` → `slGuardianV3.ts` |
| Score-driven scale-out close % | `domains/position/scaleOut.ts` | `config/score-config.json` (exitThresholds) |

**Khi design feature mới:**

| Feature | Đọc |
|---------|-----|
| Multi-user, per-user config | `architecture/multi-tenant/index.md` |
| Thêm exchange mới | `architecture/exchange/index.md` |
| Market data cache / dedup | `architecture/exchange/market-data-cache.md` |
| Thay đổi scoring | `architecture/scoring-system/index.md` + layer tương ứng |
| Thay đổi score config | [`plans/score-config-unification.md`](plans/score-config-unification.md) |
| Position management | `architecture/position/index.md` (80% PnL) |
| Symbol risk / blacklist strategy | `plans/wr-improvement-phase3-research.md` §1.2 + discussion notes |

---

## 2. System Vision

| Field | Value |
|---|---|
| Architecture | DDD Multi-Tenant, 6 domains |
| Runtime | Node.js, port **3101** |
| Database | SQLite (trading_data.db, signal_gate.db) → PostgreSQL migration planned |
| Auth | Telegram Mini App |
| Exchanges | Binance, Bybit, OKX (adapter pattern) |
| Market Data | Cache-Aside (lru-cache L1 + DB L2), dedup, TTL-per-type |
| Strategy | Per-user config, hot-reload, versioned (`config/score-config.json`) |
| Monitoring | Telegram bot (summary, alerts, quick commands) |
| Management | Native exchange apps (deep management) |

---

## 3. Architecture

### Architecture

| Nếu cần hiểu... | Đọc file |
|-----------------|----------|
| Tổng quan kiến trúc | [`architecture/index.md`](architecture/index.md) |
| 6 Domains map + interfaces | [`architecture/domains/index.md`](architecture/domains/index.md) |
| Market Domain (L1+L2) | [`architecture/domains/market.md`](architecture/domains/market.md) |
| Signal Domain (L3) | [`architecture/domains/signal.md`](architecture/domains/signal.md) |
| Decision Domain (L4) | [`architecture/domains/decision.md`](architecture/domains/decision.md) |
| Entry Domain (L5) | [`architecture/domains/entry.md`](architecture/domains/entry.md) |
| **Position Domain (L6) — 80% PnL** | [`architecture/domains/position.md`](architecture/domains/position.md) |
| Learning Domain (L7) | [`architecture/domains/learning.md`](architecture/domains/learning.md) |
| Scoring System L1-L9 | [`architecture/scoring-system/`](architecture/scoring-system/) |
| Multi-Tenant (user, auth, proxy) | [`architecture/multi-tenant/index.md`](architecture/multi-tenant/index.md) |
| Exchange Adapters | [`architecture/exchange/index.md`](architecture/exchange/index.md) |
| Exchange Connection Manager | [`architecture/exchange/connection-manager.md`](architecture/exchange/connection-manager.md) |
| Market Data Cache | [`architecture/exchange/market-data-cache.md`](architecture/exchange/market-data-cache.md) |
| Position Management chi tiết | [`architecture/position/index.md`](architecture/position/index.md) |
| Security | [`architecture/security/index.md`](architecture/security/index.md) |
| **Workflows** | |
| Entry Workflow (PENDING → Order) | [`architecture/workflows/entry-flow.md`](architecture/workflows/entry-flow.md) |
| Position Workflow (Entry → Exit) | [`architecture/workflows/position-flow.md`](architecture/workflows/position-flow.md) |
| Order Lifecycle (Full State Journey) | [`architecture/workflows/order-lifecycle.md`](architecture/workflows/order-lifecycle.md) |
| Reconciliation (DB vs Exchange) | [`architecture/workflows/reconciliation.md`](architecture/workflows/reconciliation.md) |
| Trade History Sync (Exchange → DB) | [`architecture/workflows/trade-history-sync.md`](architecture/workflows/trade-history-sync.md) |
| **Design Patterns** | [`architecture/design-patterns.md`](architecture/design-patterns.md) |
| **Pipeline Infrastructure** | [`architecture/pipeline/index.md`](architecture/pipeline/index.md) |

### Pipeline Infrastructure (NEW — 2026-08)

> **Pattern:** Stage = 1 concern = 1 class + 1 interface + 1 test file. Orchestrator chỉ assemble stages, không chứa business logic.

| Component | Source File | Purpose |
|-----------|-------------|---------|
| Pipeline Core | `backend/src/pipeline/Pipeline.ts` | Stage orchestrator — chạy stages theo thứ tự, short-circuit on failure |
| Pipeline Types | `backend/src/pipeline/types.ts` | PipelineStage, PipelineContext, StageResult, PipelineResult |
| ScannerOrchestrator | `backend/src/workers/ScannerOrchestrator.ts` | 3 stages: Scan → Gate → Lead |
| EntryOrchestrator | `backend/src/workers/EntryOrchestrator.ts` | 6 stages: MarketData → Learning → EntryZone → CodeFilter → RiskFilter → Thesis |
| PositionOrchestrator | `backend/src/workers/PositionOrchestrator.ts` | 2 stages: SlGuard → Exit (Outcome + Cooldown handled inline) |
| SlGuardianOrchestrator | `backend/src/workers/SlGuardianOrchestrator.ts` | 3 stages: Guard → Recovery → Cleanup |

### Pipeline Stages

| Stage | Source File | Pipeline | Purpose |
|-------|-------------|----------|---------|
| ScanStage | `backend/src/workers/stages/scanner/ScanStage.ts` | Scanner | Scan all symbols for signals |
| GateStage | `backend/src/workers/stages/scanner/GateStage.ts` | Scanner | Batch gate evaluation |
| LeadStage | `backend/src/workers/stages/scanner/LeadStage.ts` | Scanner | Batch lead analyst evaluation |
| MarketDataStage | `backend/src/workers/stages/MarketDataStage.ts` | Entry | Fetch market trend context |
| LearningStage | `backend/src/workers/stages/LearningStage.ts` | Entry | Fetch learning context (winrate, lessons) |
| EntryZoneStage | `backend/src/workers/stages/EntryZoneStage.ts` | Entry | Recalculate S/R entry zone |
| CodeFilterStage | `backend/src/workers/stages/CodeFilterStage.ts` | Entry | Tier 1 code filter (entry gate scoring) |
| RiskFilterStage | `backend/src/workers/stages/RiskFilterStage.ts` | Entry | Tier 2 risk filter (volume, ATR, position size, PnL) |
| ThesisStage | `backend/src/workers/stages/ThesisStage.ts` | Entry | Edge evaluation at entry (BTC RSI, edge retention, TTL) |
| SlGuardStage | `backend/src/workers/stages/position/SlGuardStage.ts` | Position | SL guardian logic |
| ExitStage | `backend/src/workers/stages/position/ExitStage.ts` | Position | Exit evaluation |
| CooldownStage | `backend/src/workers/stages/position/CooldownStage.ts` | Position | Exit cooldown checks |
| OutcomeStage | `backend/src/workers/stages/position/OutcomeStage.ts` | Position | Outcome tracking |
| RecoveryStage (pos) | `backend/src/workers/stages/position/RecoveryStage.ts` | Position | Recovery logic |
| GuardStage | `backend/src/workers/stages/guardian/GuardStage.ts` | Guardian | SL guard logic |
| RecoveryStage (guard) | `backend/src/workers/stages/guardian/RecoveryStage.ts` | Guardian | SL management (calculate, place, move, trailing) |
| CleanupStage | `backend/src/workers/stages/guardian/CleanupStage.ts` | Guardian | Cancel duplicate orders + force-close emergency |

### Codebase Reference — V3 Workers (CURRENT)

| Module | Doc | Code |
|--------|-----|------|
| ScannerWorkerV3 | [`modules/scanner.md`](modules/scanner.md) | `backend/src/workers/scannerWorkerV3.ts` |
| EntryWorker | [`modules/index.md`](modules/index.md) | `backend/src/workers/entryWorker.ts` |
| PositionWorkerV3 | [`modules/execution.md`](modules/execution.md) | `backend/src/workers/positionWorkerV3.ts` |
| SL Guardian V3 | [`modules/execution.md`](modules/execution.md) | `backend/src/execution/slGuardianV3.ts` |
| ExitManagerV3 | [`modules/execution.md`](modules/execution.md) | `backend/src/position/exitManagerV3.ts` |
| ExitThresholdResolver | — | `backend/src/config/exitThresholdResolver.ts` |
| PositionScoreReEvaluator | — | `backend/src/position/positionScoreReEvaluator.ts` |
| PositionStateMachine | — | `backend/src/position/positionStateMachine.ts` |
| ThesisValidator | — | `backend/src/position/thesisValidator.ts` |
| ThesisTracker | — | `backend/src/position/thesisTracker.ts` |
| ScaleOut Logic | — | `backend/src/domains/position/scaleOut.ts` |
| LearningOrchestrator | [`modules/evolution.md`](modules/evolution.md) | `backend/src/domains/learning/index.ts` |
| LearningEngine | [`modules/evolution.md`](modules/evolution.md) | `backend/src/evolution/learningEngine.ts` |
| BootstrapV3 (orchestrator) | [`modules/controller.md`](modules/controller.md) | `backend/src/bootstrapV3.ts` |

### V3 Migrated Components

| Component | V2 (Legacy) | V3 (Current) | Notes |
|-----------|-------------|--------------|-------|
| Scanner | `scannerWorker.ts` | `scannerWorkerV3.ts` | Wired to V3 repos, blacklist filter, time-based scan |
| Position Worker | `positionWorker.ts` | `positionWorkerV3.ts` | Thesis monitoring, profit protection, scale-out escalation |
| SL Guardian | `slGuardian.ts` | `slGuardianV3.ts` | moveToBreakEven, score-driven thresholds via exitThresholdResolver |
| Exit Manager | — | `exitManagerV3.ts` | Scale-out with state=SCALE_OUT, partial close, exit cooldowns |
| Executor | `executor.ts` | `executorV3.ts` | V3 order execution |
| Reconcile | `reconcileWorker.ts` | `reconcileWorkerV3.ts` | V3 reconciliation |
| Trade History | `tradeHistorySync.ts` | `tradeHistorySyncV3.ts` | V3 trade sync |
| Orchestrator | `controller.ts` ✗ | `bootstrapV3.ts` | Central orchestrator, starts all workers |
| Position State Machine | — | `positionStateMachine.ts` | Score-driven state transitions |
| Score Re-Evaluator | — | `positionScoreReEvaluator.ts` | Re-scores open positions each cycle (G4) |

---

## 4. Component Mapping

### Market Analysis

| Component | Source File | Domain |
|-----------|-------------|--------|
| MarketRegimeDetector | `backend/src/market/marketRegimeDetector.ts` | Market Domain (L1) |
| MarketDirectionDetector | `backend/src/market/marketDirection.ts` | Market Domain (L2) |
| MarketRegime (domain) | `backend/src/domains/market/marketRegime.ts` | Market Domain (L1) |
| MarketDirection (domain) | `backend/src/domains/market/marketDirection.ts` | Market Domain (L2) |
| MarketDataProvider | `backend/src/domains/market/marketDataProvider.ts` | Market Domain — shared data fetcher |

### Entry Domain — Extracted Modules (NEW — 2026-08)

> **Refactor:** entryWorker decomposed into focused modules. Mỗi module = 1 responsibility.

| Component | Source File | Purpose |
|-----------|-------------|---------|
| EntryGate | `backend/src/domains/entry/entryGate.ts` | Tier1 + Tier2 evaluation + audit builders |
| Indicators | `backend/src/domains/entry/indicators.ts` | Technical indicators extraction |
| LeadAnalyst | `backend/src/domains/entry/leadAnalyst.ts` | Lead signal evaluation |
| EntryZoneManager | `backend/src/domains/entry/entryZoneManager.ts` | S/R zone recalculation (pure function) |
| CooldownGuard | `backend/src/domains/entry/cooldownGuard.ts` | Pre-entry safety guards (TradFi, TTL, invalidation, zone, chasing) |
| OrderBuilder | `backend/src/domains/entry/orderBuilder.ts` | Order construction |

### Position Domain — Extracted Modules (NEW — 2026-08)

| Component | Source File | Purpose |
|-----------|-------------|---------|
| ExitEvaluator | `backend/src/domains/position/exitEvaluator.ts` | Exit evaluation logic |
| EntryTimingGuard | `backend/src/position/entryTimingGuard.ts` | Exit timing guard (prevents premature exits within 5 min of entry) |
| ScaleInEngine | `backend/src/position/scaleInEngine.ts` | Scale-in position logic |

### Learning Domain — Shared Utils (NEW — 2026-08)

| Component | Source File | Purpose |
|-----------|-------------|---------|
| LearningContextProvider | `backend/src/domains/learning/learningContextProvider.ts` | Shared learning context for entry + position workers |

### Signal Domain — Extracted Utils (NEW — 2026-08)

| Component | Source File | Purpose |
|-----------|-------------|---------|
| GateScoring | `backend/src/domains/signal/gateScoring.ts` | Gate score calculation |
| ScannerUtils | `backend/src/domains/signal/scannerUtils.ts` | Scanner helper functions |

### Execution Domain — Extracted Utils (NEW — 2026-08)

| Component | Source File | Purpose |
|-----------|-------------|---------|
| SlGuardianUtils | `backend/src/execution/slGuardianUtils.ts` | SL guardian helper functions |

### Config — New Modules (NEW — 2026-08)

| Component | Source File | Purpose |
|-----------|-------------|---------|
| GateScoreGate | `backend/src/config/gateScoreGate.ts` | Gate score validation |
| ScaleInConfigLoader | `backend/src/config/scaleInConfigLoader.ts` | Scale-in config loading |

### Defense — Circuit Breakers (NEW — 2026-08)

| Component | Source File | Purpose |
|-----------|-------------|---------|
| SymbolTrendFilter | `backend/src/defense/symbolTrendFilter.ts` | Symbol trend filtering |
| UnifiedCircuitBreaker | `backend/src/defense/unifiedCircuitBreaker.ts` | Unified circuit breaker |

### Workers (V3)

| Component | Source File | Domain |
|-----------|-------------|--------|
| ScannerWorkerV3 | `backend/src/workers/scannerWorkerV3.ts` | Market + Signal + Decision |
| EntryWorker | `backend/src/workers/entryWorker.ts` | Entry Domain |
| PositionWorkerV3 | `backend/src/workers/positionWorkerV3.ts` | Position Domain |
| SL Guardian V3 | `backend/src/execution/slGuardianV3.ts` | Position Domain |
| ExitManagerV3 | `backend/src/position/exitManagerV3.ts` | Position Domain |
| ReconcileWorkerV3 | `backend/src/workers/reconcileWorkerV3.ts` | Reconciliation |
| TradeHistorySyncV3 | `backend/src/workers/tradeHistorySyncV3.ts` | Trade Sync |
| BalanceSnapshotWorker | `backend/src/workers/balanceSnapshotWorker.ts` | Balance |

### Position Management (Score-Driven)

| Component | Source File | Purpose |
|-----------|-------------|---------|
| ExitThresholdResolver | `backend/src/config/exitThresholdResolver.ts` | Score-driven exit thresholds (high/mid/low), emergency override, leverage fallback |
| PositionStateMachine | `backend/src/position/positionStateMachine.ts` | State transitions (gateScore injected, dynamic thresholds) |
| PositionScoreReEvaluator | `backend/src/position/positionScoreReEvaluator.ts` | Re-score open positions mid-flight (G4) |
| ScaleOut | `backend/src/domains/position/scaleOut.ts` | Score-based scale-out close % (30/40/50), notional floor guard |
| Breakeven | `backend/src/domains/position/breakeven.ts` | Score-driven BE lock logic |
| ThesisValidator | `backend/src/position/thesisValidator.ts` | Thesis weakening detection → scale-out trigger |
| ThesisTracker | `backend/src/position/thesisTracker.ts` | Track thesis conditions over position lifetime |
| ExitCooldowns | `backend/src/position/exitCooldowns.ts` | DB-persisted exit cooldowns to prevent loops |
| DrawdownTracker | `backend/src/domains/position/drawdownTracker.ts` | Track drawdown from peak |
| PnlTracker | `backend/src/position/pnlTracker.ts` | Score-driven drawdown threshold |

### Data Filter

| Component | Source File | Purpose |
|-----------|-------------|---------|
| SymbolFilter | `backend/src/dataFilter/symbolFilter.ts` | Volume/funding/ATR/RSI ranking |
| SymbolRiskEngine | `backend/src/dataFilter/symbolRiskEngine.ts` | Dynamic symbol risk (HIGH/MID/LOW/FREEZE) |
| SymbolRiskService | `backend/src/dataFilter/symbolRiskService.ts` | Compute symbol performance, classify → scanner filter |
| TimeBasedScan | `backend/src/dataFilter/timeBasedScan.ts` | Time-based scan frequency |
| SymbolCooldown | `backend/src/dataFilter/symbolCooldown.ts` | Progressive cooldown per symbol |

### Config

| Component | Source File | Purpose |
|-----------|-------------|---------|
| ScoreConfigSchema | `backend/src/config/schemas/scoreConfig.ts` | Zod validation for score-config.json |
| ScoreConfigLoader | `backend/src/config/scoreConfigLoader.ts` | Load + cache score-config.json |
| ExitThresholdResolver | `backend/src/config/exitThresholdResolver.ts` | Score-driven exit thresholds + emergency override |
| EntryConfig | `backend/src/config/entryConfig.ts` | Entry thresholds, min_score, edge_floor |
| EntryThresholdResolver | `backend/src/config/entryThresholdResolver.ts` | Score-driven entry threshold adjustments |
| DynamicLeverage | `backend/src/config/dynamicLeverage.ts` | Score-driven leverage + entry zone multiplier |
| PositionSizer | `backend/src/config/positionSizer.ts` | Score-driven position sizing |
| ProtectiveConfig | `backend/src/config/protectiveConfig.ts` | SL Guardian config |
| DynamicPerformanceAdjuster | `backend/src/config/dynamicPerformanceAdjuster.ts` | Performance tier matching (L9) |
| ConsecutiveLossTracker | `backend/src/config/consecutiveLossTracker.ts` | Symbol cooldown after SL |
| ATRStopLossAdjuster | `backend/src/config/atrStopLossAdjuster.ts` | SL distance by ATR per symbol |

### Edge Engine (Probability-First)

| Component | Source File | Purpose |
|-----------|-------------|---------|
| EdgeCalculator | `backend/src/edge/edgeCalculator.ts` | Pre-entry edge computation |
| EntryCascadeEngine | `backend/src/domains/entry/cascadeEngine.ts` | 5-tier entry cascade |
| PreFlight | `backend/src/safety/preFlight.ts` | Pre-trade safety checks |

### Learning (L7)

| Component | Source File | Purpose |
|-----------|-------------|---------|
| LearningOrchestrator | `backend/src/domains/learning/index.ts` | Entry point for learning domain |
| PatternCounter | `backend/src/domains/learning/patternCounter.ts` | Pattern frequency tracking |
| PatternDefinitions | `backend/src/domains/learning/patterns.ts` | PATTERN_DEFINITIONS constant |
| RuleDistiller | `backend/src/domains/learning/ruleDistiller.ts` | Distill rules from patterns |
| LearningEngine | `backend/src/evolution/learningEngine.ts` | Legacy + skill/insight management |

### Audit

| Component | Source File | Purpose |
|-----------|-------------|---------|
| DecisionAuditCollector | `backend/src/audit/decisionAuditCollector.ts` | Collect audit trail per decision |
| AuditService | `backend/src/audit/auditService.ts` | Audit service management |
| ScoringBridge | `backend/src/audit/scoringBridge.ts` | Bridge between audit and scoring |
| SignalDataExtractor | `backend/src/audit/signalDataExtractor.ts` | Extract signal data per cycle |

---

## 5. Config & Secrets

| File | Purpose |
|------|---------|
| `config/models.yaml` | Model routing, agent profiles |
| `config/secrets.yaml` | API keys (gitignored) |
| `config/score-config.json` | **Unified score config** — signal weights, entry thresholds, decision confidence, dynamic adjustments, exit thresholds, profit protection, symbol filter (blacklist), time filter |
| `config/trading.yaml` | Trading execution settings |

### score-config.json Sections

| Section | Purpose | Used By |
|---------|---------|---------|
| `signal` | Evidence weights (10 evidence: rsi, macd, volume, sr_proximity, pattern, tf_alignment, btc_correlation, volatility_regime, adx_trend_strength, funding_rate_signal), MFR adjustment | Scorer, Signal Domain |
| `entry` | Tier0-3 config, risk limits, edge_floor, max_sl_distance_atr | EntryWorker, Entry Domain |
| `decision` | Alignment, confirmation, confidence, zones, TTL | Decision Domain |
| `dynamicAdjustments.performanceTiers` | Performance-based adjustments (WR, consecLoss, dailyPnl → scoreBoost, sizeMult, levMult) | DynamicPerformanceAdjuster |
| `dynamicAdjustments.emergencyThreshold` | Emergency SL by gate score/leverage | ExitThresholdResolver, SLGuardianV3 |
| `dynamicAdjustments.exitThresholds` | **Score-driven exit matrix** (high/mid/low) — trust-based inversion: HIGH score = wider exits | ExitThresholdResolver |
| `dynamicAdjustments.consecutiveLossCooldown` | Auto-cooldown per symbol after SL events | ConsecutiveLossTracker |
| `dynamicAdjustments.dailyLossGuard` | Daily PnL guard — pause/stop entries at thresholds | EntryWorker |
| `dynamicAdjustments.positionSizing` | Score-driven position sizing | EntryWorker |
| `dynamicAdjustments.entryThresholds` | Score-driven entry threshold adjustments | EntryWorker |
| `dynamicAdjustments.leverage` | Score-driven leverage multiplier | EntryWorker |
| `dynamicAdjustments.entryZone` | Score-driven entry zone width | EntryWorker |
| `dynamicAdjustments.timeBased` | Time-based score boost (VN evening chop) | ScannerWorkerV3 |
| `dynamicAdjustments.positionAgeGuard` | Min minutes before exit actions (score-driven) | PositionWorkerV3 |
| `dynamicAdjustments.symbolCooldown` | Loss streak boost for symbol cooldown | ScannerWorkerV3 |
| `profitProtection` | Peak PnL thresholds for scale-out + breakeven (per score tier) | PositionWorkerV3 |
| `symbolFilter.blacklist` | Symbols excluded from scan + entry | ScannerWorkerV3, EntryWorker |
| `symbolFilter.reviewCooldownDays` | Days before blacklist review | Blacklist review |
| `timeFilter` | Time-based scan intervals (night/morning/afternoon) | ScannerWorkerV3 |
| `exchange` | Exchange-level constraints (min_notional_usd) | Exchange |

### score-config.json v1.1.0 Changelog (2026-07-11)

> **Major rebalance:** Shifted from BTC-dominant macro (27% tf_alignment+btc_correlation) to micro factors (S/R, ADX, patterns, funding). Fixes score inversion where score=10 had 46.7% WR vs score=7 at 80% WR.

| Change | Before | After | Reason |
|--------|--------|-------|--------|
| `signal.minScore` | 8 | 5 | Lower entry barrier |
| MACD weight | 0.08 | 0.18 | Increase momentum signal |
| Volume weight | 0.15 | 0.05 | Reduce volume dominance |
| SR proximity weight | 0.12 | 0.18 | Increase S/R importance |
| Pattern weight | 0.08 | 0.14 | Increase pattern recognition |
| TF alignment weight | 0.15 | 0.03 | Reduce BTC-dominant macro |
| BTC correlation weight | 0.12 | 0.05 | Reduce BTC-dominant macro |
| ADX trend strength weight | 0.08 | 0.12 | Increase trend detection |
| Funding rate weight | 0.02 | 0.05 | Increase funding signal |
| `entry.tier1.min_score` | 50 | 40 | Lower Tier 1 threshold |
| `entry.tier3.edge_floor` | 0.25 | 0.20 | Match MIN_EDGE, allow more entries |
| `entry.tier3.max_sl_distance_atr` (high) | 2.0 | 3.5 | Trust-based inversion: HIGH score → wider SL |
| `entry.tier3.max_sl_distance_atr` (mid) | 2.5 | 3.0 | Trust-based inversion |
| `entry.tier3.max_sl_distance_atr` (low) | 3.5 | 2.5 | Trust-based inversion: LOW score → tighter SL |
| `performanceTiers[*].sizeMultiplier` | 1.2 / 1.1 | 2.4 / 2.2 | Increase position sizing for good tiers |
| `positionSizing.basePct` | 4.0 | 8.0 | Double base position size |
| `positionSizing.maxPctPerPosition` | 10.0 | 20.0 | Double max per position |
| Signal thresholds (oversold) | rsi_max=40, sr=5% | rsi_max=45, sr=8% | More lenient |
| Signal thresholds (overbought) | rsi_min=65, sr=5% | rsi_min=60, sr=8% | More lenient |
| Volume spike ratio | 3.0 | 1.8 | Lower volume requirement |

---

## 6. AI Implementation Workflow — BẮT BUỘC

**AI PHẢI đi qua 5 phases khi implement bất kỳ task nào — không skip:**

```
NHẬN TASK → PRE-CODE → CODE → SELF-VERIFY → REVIEW → COMMIT
```

### Phase 1: PRE-CODE (Đọc → Plan)
1. Đọc task list → xác định Pattern tag
2. Đọc `design-patterns.md` → pattern section tương ứng
3. Đọc docs path từ "Input từ docs" column
4. Đọc `coding-conventions.md` → sections liên quan
5. **Impact Assessment (MỚI)** — `cd backend && graphify query "what depends on <file_to_change>?"` → list affected files
6. Viết implementation plan (bao gồm dependency check từ graphify)

### Phase 2: CODE
1. Write code theo pattern + conventions + spec
2. Write tests (Given/When/Then)
3. `npx tsc --noEmit` → 0 errors

### Phase 3: SELF-VERIFY (BẮT BUỘC — KHÔNG SKIP)
1. **Code quality** — TypeScript strict, naming, structure, error handling
2. **Pattern compliance** — đúng interface, không violate, không reinvent
3. **Business logic alignment** — code vs spec: formula, thresholds, evidence count
4. **Data flow review** — upstream input, downstream output, pipeline flow
5. **Data flow validation (MỚI)** — `cd backend && graphify query "data flow through <pipeline>"` → verify đúng stages
6. **Integration check** — events, API, DB, user_id filter
7. **Circular dependency check (MỚI)** — `cd backend && graphify query "circular dependencies in <domain>"` → refactor nếu có
8. **Output verification summary** (bảng 5 steps ✅/❌)

### Phase 4: REVIEW
1. `git diff` review
2. `npm test` — pass
3. Business logic cross-check lần cuối

### Phase 5: COMMIT
Commit message phải có verification summary.

**Chi tiết đầy đủ:** [`standards/ai-implementation-workflow.md`](standards/ai-implementation-workflow.md)
**Self-verify checklist:** [`standards/post-coding-verification.md`](standards/post-coding-verification.md)

**⚠️ Nếu bất kỳ step Phase 3 nào ❌ → fix → re-verify. KHÔNG commit khi còn fail.**
**⚠️ Code khác spec docs → flag issue, KHÔNG commit.**

---

## 7. Quick Diagnostics

| Triệu chứng | Đọc trước | Sau đó đọc |
|-------------|-----------|------------|
| Scanner timeout / cycle failed | `backend/logs/backend.log` | `backend/src/workers/scannerWorkerV3.ts` |
| Entry không execute | `backend/logs/backend.log` | `backend/src/workers/entryWorker.ts` |
| SL không move đúng | `backend/logs/backend.log` | `backend/src/execution/slGuardianV3.ts` |
| Scale-out lặp vô hạn | `backend/logs/backend.log` | `backend/src/workers/positionWorkerV3.ts` (thesis monitoring + escalation) |
| Profit protection trigger liên tục | `backend/logs/backend.log` | `backend/src/workers/positionWorkerV3.ts` (profit protection section) |
| Exit threshold không đúng | `backend/logs/backend.log` | `backend/src/config/exitThresholdResolver.ts` + `config/score-config.json` (exitThresholds) |
| Memory leak / high RSS | `ps aux \| grep node` | `backend/src/bootstrapV3.ts` |
| Discord không gửi | `backend/logs/backend.log` | `backend/src/observation/discordWebhook.ts` |
| DB corrupt / crash loop | `scripts/stop.sh` → RCA → `scripts/start.sh` | — |
| Reduce-only rejected | `backend/logs/backend.log` | `backend/src/position/exitManagerV3.ts` |

### Known Issues (Post-Phase 3 Deploy)

| Issue | Status | Impact |
|-------|--------|--------|
| Profit protection loop — triggers multiple times on same position before state syncs to SCALE_OUT | **FIXED** (2026-05-24) | High |
| Ghost positions — trades with UNKNOWN symbol and entry_price=0 | **OPEN** | Medium |
| Reduce-only rejected on escalation force-close | **OPEN** | Medium |
| Thesis validator too sensitive | **FIXED** (2026-05-24) | High |
| Blacklist has no unlock mechanism | **RESOLVED** (2026-05-24) → Dynamic Symbol Risk Engine | Low-Medium |

---

## 7.5. Debugging Decision Tree — Khi gặp bug (MỚI)

**Flow chuẩn khi debug:**

```
BUG DETECTED
    ↓
1. Check logs: backend/logs/backend.log
    ↓ Tìm error message
    ↓
2. Nếu rõ root cause → Fix → Test → Done
    ↓
3. Nếu KHÔNG rõ → Dùng graphify trace:
   ├─ cd backend
   ├─ graphify query "what calls <function_with_error>?"
   ├─ graphify query "data flow through <pipeline>"
   └─ Trace từ error ngược lên upstream
    ↓
4. Nếu liên quan config:
   ├─ graphify query "what uses <config_key>?"
   └─ Check config/score-config.json
    ↓
5. Nếu liên quan state machine:
   ├─ graphify query "state transitions for <entity>"
   └─ Check positionStateMachine.ts
```

**Example:**
```
Bug: "SL không move đúng"

1. Check logs → Error: "SL update failed for position XYZ"
2. Không rõ tại sao:
   cd backend
   graphify query "what calls slGuardianV3.ts?"
3. graphify query "data flow through slGuardian pipeline"
4. graphify explain "exitThresholdResolver"
5. → Phát hiện: exitThresholdResolver trả về threshold sai
6. → Check config/score-config.json → exitThresholds section
7. → Fix threshold → Test → Done
```

**graphify commands hữu ích khi debug** (luôn `cd backend` trước):
- `graphify query "what depends on <file>?"` — Impact analysis
- `graphify query "data flow through <pipeline>"` — Trace data flow
- `graphify explain "<module>"` — Understand module responsibilities
- `graphify path "<module_a>" "<module_b>"` — Find connection path

---

## 8. Build & Run

```bash
cd backend && npm install
npx tsc --noEmit              # 0 errors required
npm run compile               # Build to dist/
./scripts/start.sh            # Start system (uses bootstrapV3)
./scripts/stop.sh             # Stop system
```

### V3 Migration Status

| Phase | Status | Branch |
|-------|--------|--------|
| Symbol Blacklist + Time Gating | ✅ Deployed → 🔄 Migrated to Dynamic Risk Engine | feature/v2-revamp |
| Phase 1: Emergency SL Threshold | ✅ Deployed | feature/v2-revamp |
| Phase 2: Profit Protection + Scale-out Escalation | ✅ Deployed | feature/v2-revamp |
| Score-Driven Exits (Trust-Based Inversion) | ✅ Deployed (2026-07-06) | feature/v2-revamp |
| Scale-out escalation fix (state-based) | ✅ Deployed | feature/v2-revamp |
| Profit protection loop fix | ✅ Deployed (2026-05-24) | feature/v2-revamp |
| Decision Audit System | ✅ Deployed (Phase 1-2.7) | feature/v2-revamp |

---

## 9. Doc Sections

| Topic | Index | Content |
|-------|-------|---------|
| **Architecture** | [`architecture/index.md`](architecture/index.md) | DDD domains, scoring (L1-L9), multi-tenant, exchange, security |
| **Scoring System** | [`architecture/scoring-system/`](architecture/scoring-system/) | L1-L9 layers: regime → direction → signal → decision → entry → position → learning → outcome → adaptation |
| **Database Schema** | [`database/index.md`](database/index.md) | 33 tables, columns, relationships, migration plan |
| **Standards** | [`standards/index.md`](standards/index.md) | Tech stack, coding conventions, testing rules |
| Modules | [`modules/index.md`](modules/index.md) | 16 module docs |
| Operations | [`operations/index.md`](operations/index.md) | Monitoring, deployment, incident response |
| Integrations | [`integrations/index.md`](integrations/index.md) | Discord, Telegram |
| Trading knowledge | [`trading/index.md`](trading/index.md) | Generic trading docs |
| Adapters | [`adapters/index.md`](adapters/index.md) | Crypto adapter specs |
| Getting started | [`getting-started/setup.md`](getting-started/setup.md) | Setup, configuration, API keys |
| Plans | [`plans/`](plans/) | Feature plans: [`score-driven-exits.md`](plans/score-driven-exits.md), [`score-config-unification.md`](plans/score-config-unification.md), [`dynamic-system-overview.md`](plans/dynamic-system-overview.md) |
| Case studies | `case-studies/` | Post-mortems, design philosophy |
