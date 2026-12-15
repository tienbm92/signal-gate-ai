# Bootstrap Module Documentation (V3)

> **File**: `backend/src/bootstrapV3.ts` (was `controller.ts` in V2)
> **Purpose**: Central orchestration — khởi tạo modules, 3 Workers, V3 exit pipeline

## ⚠️ IMPORTANT: V3 Migration

> **`backend/src/controller.ts` no longer exists.** It has been replaced by `backend/src/bootstrapV3.ts`.
> **V2WorkerManager does not exist in V3.** Worker lifecycle is managed natively by the V3 bootstrap.
> Any code or documentation referencing `controller.ts` or `V2WorkerManager` is OUTDATED.

## Overview

BootstrapV3 là trung tâm khởi tạo và điều phối toàn bộ hệ thống: 3 Workers (Scanner, Entry, Position) + V3 exit pipeline (ExitThresholdResolver, ExitManagerV3, PositionScoreReEvaluator, SLGuardianV3) + cross-cutting modules (Learning Engine, Discord, Safety, Execution).

## Worker Intervals (Config-Driven)

> **All worker intervals are now config-driven** from `config/score-config.json → timeFilter`. No hardcoded intervals.

| Worker | Interval Source | Purpose |
|--------|----------------|---------|
| ScannerWorkerV3 | `timeFilter.scanIntervalSec` | Scan market → Gate (rule-based) → Lead (glm-5) → predictions |
| EntryWorker | `timeFilter.entryIntervalSec` | Pending predictions → 5-Tier Hybrid Gate (rule-based) → entry |
| PositionWorkerV3 | `timeFilter.positionIntervalSec` | PnL monitoring, score re-evaluation, V3 exit pipeline |

## Initialization Flow

```
BootstrapV3.init()
  ├─ initDb()
  ├─ loadAllConfigs()
  ├─ createProviderFactory() — Kilo ACP singleton
  ├─ createToolsRegistry()
  ├─ initAgents:
  │   ├─ GateAgent (AI scoring — không dùng trong pipeline hiện tại)
  │   └─ LeadAnalyst (evaluatePositions only — startup reconciliation)
  ├─ initV3ExitPipeline:
  │   ├─ exitThresholdResolver (score → dynamic thresholds)
  │   ├─ exitManagerV3 (central exit orchestration + dedup + scale-out %)
  │   ├─ positionScoreReEvaluator (mid-position score adjustment)
  │   └─ slGuardianV3 (MTF Chandelier, trailing, emergency)
  ├─ createWorkers:
  │   ├─ ScannerWorkerV3 (config, extensionPath)
  │   ├─ EntryWorker (database, adapter, executor)
  │   └─ PositionWorkerV3 (database, adapter, exitManagerV3, exitThresholdResolver, positionScoreReEvaluator)
  ├─ injectDependencies:
  │   ├─ scannerWorkerV3.setControllerProxy(this)
  │   ├─ scannerWorkerV3.setProviderFactory(this.providerFactory)
  │   ├─ scannerWorkerV3.setDiscordWebhook(this.discord)
  │   ├─ scannerWorkerV3.setRegimeDetector(this.regimeDetector)
  │   ├─ scannerWorkerV3.setLearningEngine(this.learningEngine)
  │   ├─ entryWorker.setLeadAnalyst(this.leadAnalyst)
  │   ├─ entryWorker.setRegimeDetector(this.regimeDetector)
  │   └─ positionWorkerV3.setProviderFactory(this.providerFactory)
  └─ startAllWorkers() → Native interval scheduling via config-driven timeFilter
```

## Worker Scheduling (V3 — No V2WorkerManager)

> **V2WorkerManager does not exist in V3.** Workers are started natively:

```typescript
// BootstrapV3 starts workers with config-driven intervals:
startAllWorkers() {
  this.startInterval('scanner', this.scannerWorkerV3.runCycle, timeFilter.scanIntervalSec);
  this.startInterval('entry', this.entryWorker.runCycle, timeFilter.entryIntervalSec);
  this.startInterval('position', this.positionWorkerV3.runCycle, timeFilter.positionIntervalSec);
}
```

### Scheduler Details

Mỗi worker dùng `WorkerScheduler` với:
- **Config-Driven Intervals**: All intervals from `score-config.json → timeFilter`
- **Overlap Protection**: Skip nếu cycle trước chưa xong
- **Watchdog Timer**: Auto-recover khi stuck (Scanner: 45min threshold)
- **Circuit Breaker**: Stop sau 3-10 consecutive failures (tùy worker)
- **Jitter**: ±5s random delay giữa cycles

## Key Modules

| Module | Role |
|--------|------|
| **SLGuardianV3** | Breakeven (PnL>1%), trailing stop (MTF Chandelier), emergency close (score-driven) |
| **ExitManagerV3** | Central exit orchestration, 5-min exit lock dedup, score-driven scale-out close % |
| **ExitThresholdResolver** | Maps gate score → dynamic exit thresholds (from score-config.json) |
| **PositionScoreReEvaluator** | Mid-position score re-evaluation, dynamic threshold adjustment |
| **Learning Engine** | Post-mortem closed trades, distill lessons, skill injection |
| **Market Regime Detector** | MFR — 7 evidence, noisy-OR, dynamic threshold |
| **Market Direction Detector** | Direction bias — 5 evidence, P(bull)/P(bear) |
| **Pending Order Monitor** | Limit order tracking, filled/expired callbacks |
| **PreFlight Check** | Safety guardrails trước khi execute |
| **Order Executor** | Place orders via Binance API |
| **Trade Reconciler** | Sync closed trades, update PnL |
| **Discord Webhook** | Alerts, AI conversation logs |
| **Balance Monitor** | Balance tracking |

## Architecture Note

- **Gate Agent**: Vẫn tồn tại trong codebase nhưng KHÔNG dùng trong pipeline hiện tại (Gate là rule-based)
- **Lead Analyst**: Chỉ `evaluatePositions()` được dùng (startup reconciliation). `analyzeAndChallenge()` là dead code.
- **EntryWorker**: Rule-based hoàn toàn từ 2026-04-16. `setLeadAnalyst()` vẫn inject nhưng Tier 3 không gọi AI.
- **V2WorkerManager**: Does NOT exist in V3. Replaced by native interval scheduling in bootstrapV3.ts.
- **controller.ts**: Does NOT exist in V3. Replaced by bootstrapV3.ts.

## Scale-Out Close % (Trust-Based Inversion)

> Deployed 2026-07-06. exitManagerV3 implements trust-based inversion:
> - Score 7-10: close 30% (high trust — let it run)
> - Score 5-6.9: close 40%
> - Score <5: close 50% (low trust — lock in profit)

## Related Files

- `backend/src/bootstrapV3.ts` — V3 Bootstrap implementation (was controller.ts)
- `backend/src/workers/scheduler.ts` — WorkerScheduler (no V2WorkerManager)
- `backend/src/workers/scannerWorkerV3.ts` — Scanner V3 implementation
- `backend/src/workers/entryWorker.ts` — Entry implementation
- `backend/src/workers/positionWorkerV3.ts` — Position V3 implementation
- `backend/src/execution/slGuardianV3.ts` — SL Guardian V3 (score-driven)
- `backend/src/execution/exitManagerV3.ts` — Exit Manager V3 (central exit + scale-out %)
- `backend/src/config/exitThresholdResolver.ts` — Score → threshold resolver
- `backend/src/position/positionScoreReEvaluator.ts` — Score re-evaluation
