# Phase 5: Signal Domain (L3 Gate) + Entry Domain (L5 Cascade)

## Mục tiêu
Implement L3 Signal Quality (Weighted Sum gate scoring) và L5 Entry Confirmation (5-Tier cascade).

## Tài liệu BẮT BUỘC đọc trước
- `docs/index.md` — Docs index, AI Routing Guide, System Vision, Component Mapping, Build & Run

## Phụ thuộc
- Phase 1 (types), Phase 2 (config schemas), Phase 4 (Market Domain — cần MFR adjustment)

## Docs tham chiếu
- `docs/architecture/domains/signal.md` — L3 Gate scoring
- `docs/architecture/domains/entry.md` — L5 5-Tier cascade
- `docs/architecture/scoring-system/layer3.md` — L3 detail
- `docs/architecture/scoring-system/layer5.md` — L5 detail

## Tasks

### L3 — Signal Domain (Gate Scoring)

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 1 | Evidence detectors (6) | Pipeline | — | `backend/src/domains/signal/evidence/` | 6 evidence functions: rsiSignal, macdCrossover, volumeSurge, srProximity, patternDetection, timeframeAlignment | `docs/architecture/scoring-system/layer3.md` (evidence table, triggers) |
| 2 | Weighted Sum calculator | Pipeline | — | `backend/src/domains/signal/scorer.ts` | Score = Σ(w_i × evidence_i) → 0-10 | `docs/architecture/scoring-system/layer3.md` (formula) |
| 3 | Signal type classifier | Pipeline | — | `backend/src/domains/signal/signalClassifier.ts` | Score + evidence → OVERSOLD/OVERBOUGHT/VOLUME_SPIKE/BREAKOUT/NONE | `docs/architecture/domains/signal.md` (signal type classification) |
| 4 | MFR adjustment | Pipeline | — | `backend/src/domains/signal/mfrAdjustment.ts` | Apply MFR label adjustment: LOW +0, MODERATE -0.5, ELEVATED -1.0, HIGH -2.0 | `docs/architecture/domains/signal.md` (MFR adjustment rules) |
| 5 | Gate orchestrator | Pipeline | — | `backend/src/domains/signal/index.ts` | Pipeline: evidence → weighted sum → classify → MFR adjust → GateResult | `docs/architecture/domains/signal.md` (Combined Output) |

### L5 — Entry Domain (5-Tier Cascade)

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 6 | Tier 0: Market trend filter | Cascade/Fail-Fast | — | `backend/src/domains/entry/tier0MarketFilter.ts` | Fear&Greed < 15 → FAIL (extreme fear), BTC 4h < -5% → FAIL (crash), MFR == HIGH → FAIL (risky market) → tất cả PASS → tiếp tục cascade | `docs/architecture/domains/entry.md` (Tier 0) |
| 7 | Tier 0.5: Learning context | Cascade/Fail-Fast | — | `backend/src/domains/entry/tier05Learning.ts` | Check distilled rules — no "avoid" rule matches current setup | `docs/architecture/domains/entry.md` (Tier 0.5) |
| 8 | Tier 1: Technical entry | Cascade/Fail-Fast | — | `backend/src/domains/entry/tier1Technical.ts` | Score >= 35, S/R <= 15%, RSI LONG>=50/SHORT<=50, Volume >= 1.0x | `docs/architecture/domains/entry.md` (Tier 1) |
| 9 | Tier 2: Risk filter | Cascade/Fail-Fast | — | `backend/src/domains/entry/tier2Risk.ts` | Min volume $1M, ATR >= 1%, < max positions | `docs/architecture/domains/entry.md` (Tier 2) |
| 10 | Tier 3: Thesis validation | Cascade/Fail-Fast | — | `backend/src/domains/entry/tier3Thesis.ts` | Prediction TTL not expired, price in entry zone, direction still valid | `docs/architecture/domains/entry.md` (Tier 3) |
| 11 | Entry orchestrator | Cascade/Fail-Fast | — | `backend/src/domains/entry/index.ts` | Cascade: T0 → T0.5 → T1 → T2 → T3 → OrderReady or Skip | `docs/architecture/domains/entry.md` (5-Tier cascade flow) |

### Integration

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 12 | Wire L3 + L5 vào pipeline | Pipeline | — | `backend/src/workers/scannerWorker.ts` | Market → Signal → Decision → Entry chain | `docs/architecture/domains/index.md` (dependency graph) |

### Quality Control

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|------|----------|---------------|
| 13 | **Quality Check: Gate scoring** | — | `backend/src/domains/signal/__tests__/` | Test 6 evidence → score 0-10, signal classification, MFR adjustment values | `docs/architecture/scoring-system/layer3.md` (formula, evidence) |
| 14 | **Quality Check: Entry cascade** | — | `backend/src/domains/entry/__tests__/` | Test mỗi tier độc lập (PASS/FAIL boundary), cascade integration (early exit khi tier fail) | `docs/architecture/scoring-system/layer5.md` (tier criteria) |
| 15 | **Quality Check: Compile** | — | `npx tsc --noEmit` → 0 errors | — |
