# Modules — Signal Gate AI

> Reference docs cho codebase hiện tại (`backend/src/`). Mỗi folder = 1 concern.

---

## Navigation

| Cần sửa / hiểu gì? | Doc | Code files |
|---------------------|-----|-----------|
| **Workers** — Scanner, Entry, Position | — | `backend/src/workers/scannerWorkerV3.ts`, `entryWorker.ts`, `positionWorkerV3.ts` |
| **Market** — MFR + Market Direction | — | `backend/src/market/marketRegimeDetector.ts`, `marketDirection.ts` |
| **SL Guardian** — Breakeven, trailing, emergency (V3) | — | `backend/src/execution/slGuardianV3.ts` |
| **Exit Manager V3** — Central exit + dedup + score-driven close % | — | `backend/src/execution/exitManagerV3.ts` |
| **Exit Threshold Resolver** — Score → dynamic thresholds | — | `backend/src/config/exitThresholdResolver.ts` |
| **Position Score Re-Evaluator** — Mid-position score adjustment | — | `backend/src/position/positionScoreReEvaluator.ts` |
| **Edge Calculator** — Probability-first scoring | — | `backend/src/edge/edgeCalculator.ts` |
| **Learning Engine** — Post-mortem, distillation | [evolution.md](evolution.md) | `backend/src/evolution/learningEngine.ts` |
| **Scanner/DataFilter** — Indicators, triggers, filtering | [scanner.md](scanner.md), [dataFilter.md](dataFilter.md) | `backend/src/dataFilter/` |
| **DataLayer** — Cache, global/symbol context, news | [data-layer.md](data-layer.md) | `backend/src/dataLayer/` |
| **Execution** — Orders, SL/TP, reconciliation, exits | [execution.md](execution.md) | `backend/src/execution/` |
| **Safety** — Pre-flight, budget, rate limits | [safety.md](safety.md) | `backend/src/safety/` |
| **Observation** — Logging, Discord webhooks | [observation.md](observation.md) | `backend/src/observation/` |
| **Database** — SQLite, repositories | [db.md](db.md) | `backend/src/db/` |
| **Memory** — Agent memory, skills, sessions | [memory.md](memory.md) | `backend/src/memory/` |
| **Config** — YAML loader, trade modes, threshold resolver | [config.md](config.md) | `backend/src/config/` |
| **Scheduler** — Worker loops, circuit breaker | [scheduler.md](scheduler.md) | `backend/src/workers/scheduler.ts` |
| **Tools** — AI agent function calling | [tools.md](tools.md) | `backend/src/tools/` |
| **Adapters** — Exchange abstraction | `../adapters/index.md` | `backend/src/adapters/` |
| **Types** — TypeScript interfaces | [types.md](types.md) | `backend/src/types/` |
| **Utils** — Helpers, parsers, Zod schemas | [utils.md](utils.md) | `backend/src/utils/` |
| **Bootstrap** — V3 bootstrap, orchestration | [controller.md](controller.md) | `backend/src/bootstrapV3.ts` |
| **Capital** — Capital management | [capital.md](capital.md) | `backend/src/` |
| **Data Flow** — Pipeline data flow between modules | [data-flow.md](data-flow.md) | `backend/src/` |

---

## Module Dependency Graph

```
bootstrapV3.ts ──→ init (providers, database, config)
    │
    ▼
bootstrapV3.ts ────────────────────────────────────────
    │           │          │         │        │        │
    ▼           ▼          ▼         ▼        ▼        ▼
  workers/   market/     edge/  execution/ evolution/  observation/
  (3 V3)    (MFR+Dir)   (edge) (guardian) (learning) (logger+discord)
    │           │          │         │        │
    ├───────────┴──────────┴─────────┴────────┤
    │                                          │
  dataFilter/    dataLayer/    safety/    config/
  (indicators)   (cache+ctx)   (pre-flight) (resolver)
    │              │             │            │
    │              │             │       exitThresholdResolver
    │              │             │       (score→dynamic thresholds)
    │              │             │
    └──────────────┴─────────────┴────────────────────┘
                              │
                          adapters/       db/       memory/
                          (Binance)     (SQLite)   (skills)

V3 Position Pipeline:
  positionWorkerV3.ts
    ├─ positionScoreReEvaluator (re-evaluate score mid-position)
    ├─ exitThresholdResolver (score → exit thresholds)
    └─ exitManagerV3 (central exit orchestration + scale-out close %)
         └─ slGuardianV3 (MTF Chandelier, trailing, emergency)
```

> **Rule**: `bootstrapV3.ts` là file DUY NHẤT import cross-module.

---

## Cross-Module Contracts

| Producer | Consumer | Contract |
|----------|----------|----------|
| ScannerWorkerV3 | Bootstrap | `MarketBrief`, predictions |
| MarketRegimeDetector | ScannerWorkerV3 | `MarketRiskResult` → thresholdAdjustment |
| MarketDirectionDetector | ScannerWorkerV3 | `DirectionResult` → netDirection |
| EntryWorker | Bootstrap | Order result (filled/rejected) |
| SLGuardianV3 | PositionWorkerV3 | SL updates, emergency close |
| ExitManagerV3 | PositionWorkerV3 | Exit orchestration, scale-out close % |
| ExitThresholdResolver | ExitManagerV3 | Score → dynamic thresholds |
| PositionScoreReEvaluator | PositionWorkerV3 | Mid-position score adjustment |
| LearningEngine | ScannerWorkerV3 | `formatForPrompt()` → Gate skill injection |
| EdgeCalculator | EntryWorker | Edge score → entry decision |
| Database | All | Repositories, schema |

---

## Quick Diagnostic

| Triệu chứng | Nguyên nhân có thể | Đọc trước | Sau đó đọc |
|-------------|-------------------|-----------|------------|
| Scanner timeout / cycle failed | Network, LLM timeout | `backend/logs/backend.log` | `workers/scannerWorkerV3.ts` |
| Entry không execute | Gate fail, edge score thấp | `workers/entryWorker.ts` → `runHybridGate()` | `edge/edgeCalculator.ts` |
| SL không move đúng | Guardian logic, config | `execution/slGuardianV3.ts` | `config/exitThresholdResolver.ts` |
| Scale-out sai % | ExitManagerV3 logic | `execution/exitManagerV3.ts` | `config/score-config.json` |
| Exit thresholds sai | Resolver misconfiguration | `config/exitThresholdResolver.ts` | `config/score-config.json` |
| LLM timeout (Lead) | Provider健康问题 | `observation/discordWebhook.ts` logs | `core/providers/kiloAcpProvider.ts` |
| Memory leak / high RSS | Kilo session không cleanup | `ps aux | grep node` | `bootstrapV3.ts` → memory monitoring |
| Discord không gửi | Webhook URL expired | `observation/discordWebhook.ts` | `config/secrets.yaml` |
