# Phase 3: Deterministic Scoring (L4 Decision + L7 Learning)

## Mục tiêu
Thay thế LLM Lead Analyst bằng Decision Tree (L4). Thay thế LLM Learning Engine bằng Pattern Counting (L7).

## Tài liệu BẮT BUỘC đọc trước
- `docs/index.md` — Docs index, AI Routing Guide, System Vision, Component Mapping, Build & Run

## Phụ thuộc
- Phase 1 (types), Phase 2 (config schemas)

## Docs tham chiếu
- `docs/architecture/domains/decision.md` — L4 Decision Tree spec
- `docs/architecture/domains/learning.md` — L7 Pattern Counting spec
- `docs/architecture/scoring-system/layer4.md` — L4 detail
- `docs/architecture/scoring-system/layer7.md` — L7 detail

## Tasks

### L4 — Direction Decision Tree

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 1 | Signal Alignment Checker | Pipeline | — | `backend/src/domains/decision/signalAlignment.ts` | Signal type + net direction → LONG/SHORT/WEAK/CONFLICT | `docs/architecture/domains/decision.md` (Signal alignment table) |
| 2 | Confirmation Counter | Cascade/Fail-Fast | — | `backend/src/domains/decision/confirmationCounter.ts` | Volume, MTF, S/R → 0-3 confirms | `docs/architecture/domains/decision.md` (ConfirmationCounter) |
| 3 | Prediction Builder | Pipeline | — | `backend/src/domains/decision/predictionBuilder.ts` | Confidence calculation, entry zone, invalidation, target price, TTL | `docs/architecture/domains/decision.md` (PredictionBuilder) |
| 4 | Regime Risk Gate stub | — | — | `backend/src/domains/decision/types.ts` | Define `IRegimeRiskGate` interface với signature `(mfrLabel, signalStrength) → SKIP/PROCEED`. Implementation thực tế nằm ở Phase 4 Market Domain | `docs/architecture/scoring-system/layer4.md` (Evidence 2) |
| 5 | Decision Orchestrator | Pipeline | — | `backend/src/domains/decision/index.ts` | Pipeline: alignment → regimeRiskGate (gọi qua interface stub, Phase 4 inject real impl) → confirmation → build prediction | `docs/architecture/scoring-system/layer4.md` (data flow) |

### L7 — Learning (Pattern Counting)

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 6 | Pattern definitions | — | — | `backend/src/domains/learning/patterns.ts` | 7 pattern definitions (regime_mismatch, quick_loss, strong_entry, ...) | `docs/architecture/domains/learning.md` (Pattern definitions table) |
| 7 | Pattern Counter | Pipeline | — | `backend/src/domains/learning/patternCounter.ts` | Count occurrences, wins, losses per pattern from closed trades | `docs/architecture/domains/learning.md` (PatternCounter) |
| 8 | Rule Distiller | Pipeline | — | `backend/src/domains/learning/ruleDistiller.ts` | 3 distillation rules: avoid (winRate<0.3), prioritize (winRate>0.7), warning (avgPnl<-1.5) | `docs/architecture/domains/learning.md` (RuleDistiller) |
| 9 | Learning Orchestrator | Pipeline | — | `backend/src/domains/learning/index.ts` | Pipeline: count patterns → distill rules → output ActivePatterns + DistilledRules | `docs/architecture/scoring-system/layer7.md` |

### Integration

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 10 | Wire L4 vào scannerWorker | — | `backend/src/workers/scannerWorker.ts` | Thay `batchLeadAnalyze()` → gọi Decision Orchestrator (giữ LLM cũ làm fallback) | `docs/architecture/domains/decision.md` (Decision Domain output) |
| 11 | Wire L7 vào positionWorker | Observer | `backend/src/workers/positionWorker.ts` | Sau trade close → gọi Learning Orchestrator | `docs/architecture/domains/learning.md` (Learning Domain input) |

### Quality Control

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|------|----------|---------------|
| 12 | **Quality Check: Decision Tree logic** | — | `backend/src/domains/decision/__tests__/` | Test từng sub-component: alignment đúng direction, confidence calculation đúng, regimeRiskGate gọi từ Market Domain | `docs/architecture/scoring-system/layer4.md` (formulas, tables) |
| 13 | **Quality Check: Learning logic** | — | `backend/src/domains/learning/__tests__/` | Test pattern counting: đúng 7 patterns, distillation rules đúng thresholds, output format đúng | `docs/architecture/scoring-system/layer7.md` |
| 14 | **Quality Check: Compile** | — | — | `npx tsc --noEmit` → 0 errors | — |
