# Phase 1b — Score System Overhaul + SL Protection

> Created: 2026-05-17
> Context: 48h investigation — 99 trades, 35.4% WR, -$4.33 net
> Root cause: Evidence weights không phân biệt trade tốt/tệ, SL cut quá sớm cho score 59

---

## Data Summary (2026-05-15 to 2026-05-17, 48h)

| Metric | Value |
|--------|-------|
| Total trades (48h) | 99 |
| Winrate | **35.4%** (giảm từ 44.5%) |
| Net PnL | **-$4.33** (đang mất tiền) |
| Avg net/trade | -$0.04 |
| Worst trade | -$1.06 (UBUSDT LONG, -20.4% PnL) |
| Best trade | +$0.51 |

### Score vs Performance — Nghịch lý

| Gate Score | Trades | WR | Net PnL | Avg PnL% | Emergency exits |
|------------|--------|-----|---------|----------|-----------------|
| 36 | 1 | 100% | +$0.18 | — | 0 |
| 46 | 6 | **50%** | +$0.48 | — | 0 |
| 56 | 2 | 50% | +$0.01 | — | 0 |
| **59** | **21** | **19%** | **-$1.96** | -4.7% | **6** |
| 61 | 7 | 28.6% | -$0.30 | — | 0 |
| 78 | 10 | 30% | -$0.40 | — | 0 |
| 82 | 11 | 45.5% | -$0.15 | — | 0 |
| NULL | 41 | 39% | -$2.19 | — | 0 |

**Key finding:** Score 59 — 36% trades nhưng WR tệ nhất (19%), 100% emergency exits. Score <50反而 tốt hơn (50-100% WR).

### Exit Reason Breakdown

| Exit Reason | Trades | WR | Total Net | Avg Duration |
|-------------|--------|-----|-----------|-------------|
| EXTERNAL | 25 | 32% | -$2.41 | 9min |
| DRAWDOWN (all) | 29 | varies | varies | varies |
| EMERGENCY_SL_GUARD | 6 | **0%** | -$2.22 | 9min |
| STALE_GHOST_CLOSED | 9 | 33% | +$0.03 | 17min |

### Duration vs Win Rate

| Duration | Trades | WR | Net |
|----------|--------|-----|-----|
| 0-3min | 13 | 15.4% | -$1.38 |
| 3-10min | 20 | 40.0% | -$1.98 |
| 10-30min | 60 | 38.3% | -$1.05 |
| 30min+ | 6 | 33.3% | +$0.08 |

### SL Distance Analysis

- **Min SL:** 2.29% (ZECUSDT SHORT)
- **Median SL:** ~3.5%
- **Max SL:** ~4.35%
- **Most common:** 2.9% - 3.6%
- SL ~3-4% × 4-5x leverage = 12-20% PnL swing — normal price wobble triggers emergency

---

## Root Cause Analysis

### Score System

**Vấn đề:** Evidence weights hiện tại KHÔNG phân biệt trade tốt vs tệ.

| Evidence | Current Weight | Problem |
|----------|---------------|---------|
| RSI | 0.20 | Threshold cố định (30/70) — crypto range khác equity, false signals nhiều |
| MACD | 0.20 | Absolute values (0.5, 0.1) không scale theo price — unreliable cho low-price symbols |
| Volume | 0.15 | Chỉ đo ratio, không xét context (dump vs breakout) |
| SR Proximity | 0.15 | OK nhưng thiếu volatility adjustment |
| Pattern | 0.15 | Binary detection — không measure quality |
| TF Alignment | 0.15 | Count-based — không xét strength |

**Missing evidence (critical gaps):**
1. **BTC correlation** — Altcoin direction phụ thuộc BTC 80%. Không có = mù 1 mắt
2. **Volatility regime** — ATR % so với trung bình 20 ngày. Vol cao = risk cao
3. **Trend strength (ADX)** — Entry cùng trend mạnh > counter-trend
4. **Funding rate signal** — Funding dương cao = longs overleveraged, potential reversal

**Score 59 clustering:** 21/23 trades ở score 50-59 có EXACT score = 59.00. Entry worker có thể đang clamping hoặc filtering scores ở boundary.

### SL Protection

**Vấn đề:** Emergency SL cut quá sớm cho score 59.

- Score 59: emergency threshold -6% — QUÁ TIGHT cho leverage 4-5x
- 5min grace period không đủ — nhiều trades cần 10-15min để stabilize
- SL distance ~3-4% × 4-5x leverage = 12-20% PnL swing
- Normal price wobble là trigger → 6 emergency exits, tất cả 0% WR

---

## Plan

### Part A: Score System Overhaul

#### A-1: Thêm 4 evidence mới

| # | Evidence | Proposed Weight | Trigger | Rationale |
|---|----------|----------------|---------|-----------|
| 7 | **BTC Correlation** | 0.15 | BTC direction aligns với entry direction | Altcoin 80% phụ thuộc BTC — strongest single predictor |
| 8 | **Volatility Regime** | 0.10 | ATR(14)/Price so với avg 20-day ATR% | High vol = high risk, score cần adjust |
| 9 | **ADX Trend Strength** | 0.10 | ADX(14) > 25 = strong trend | Entry cùng trend mạnh > counter-trend |
| 10 | **Funding Rate Signal** | 0.05 | Funding rate > 0.1% = overleveraged | Funding cao = potential reversal |

#### A-2: Điều chỉnh weights existing evidence

| Evidence | Current | New | Change |
|----------|---------|-----|--------|
| RSI | 0.20 | 0.15 | ↓ Giảm — false signals nhiều |
| MACD | 0.20 | 0.10 | ↓ Giảm mạnh — unreliable cho low-price |
| Volume | 0.15 | 0.20 | ↑ Tăng — correlation cao nhất với win |
| SR Proximity | 0.15 | 0.15 | ↔ Giữ — OK |
| Pattern | 0.15 | 0.10 | ↓ Giảm — detection quality inconsistent |
| TF Alignment | 0.15 | 0.20 | ↑ Tăng — multi-TF agreement strongest signal |

**New total:** 0.15 + 0.10 + 0.20 + 0.15 + 0.10 + 0.20 = 0.90
**New evidence:** 0.15 + 0.10 + 0.10 + 0.05 = 0.40
**Grand total:** 1.30 → Need to normalize

**Final normalized weights (all evidence):**

| Evidence | Raw | Normalized |
|----------|-----|-----------|
| RSI | 0.15 | 0.12 |
| MACD | 0.10 | 0.08 |
| Volume | 0.20 | 0.15 |
| SR Proximity | 0.15 | 0.12 |
| Pattern | 0.10 | 0.08 |
| TF Alignment | 0.20 | 0.15 |
| BTC Correlation | 0.15 | 0.12 |
| Volatility Regime | 0.10 | 0.08 |
| ADX Trend Strength | 0.10 | 0.08 |
| Funding Rate Signal | 0.05 | 0.04 |
| **Total** | **1.30** | **1.00** |

#### A-3: Update score-config.json

Update evidence array với 10 evidence types, weights mới.

#### A-4: Implement evidence functions

- `btcCorrelationEvidence()` — compare BTC 4h direction vs entry direction
- `volatilityRegimeEvidence()` — ATR% vs 20-day avg ATR%
- `adxTrendStrengthEvidence()` — ADX(14) value
- `fundingRateEvidence()` — current funding rate

#### A-5: Update evidenceRegistry

Register 4 new evidence types trong `scoringEngine.ts`.

#### A-6: Gate score distribution fix

Investigate tại sao score cluster ở 59.00. Có thể:
- Entry worker filtering/clamping
- ThresholdAgent issue
- Decision confidence calculation

---

### Part B: SL Protection Improvements

#### B-1: Emergency threshold nới lỏng cho score 59

| Score Range | Current | New | Rationale |
|-------------|---------|-----|-----------|
| 75+ | -12% | -12% | Giữ — high confidence |
| 60-74 | -8% | -8% | Giữ |
| **40-59** | **-6%** | **-8%** | Nới — 6% quá tight cho 4-5x leverage |
| <40 | -4% | -6% | Nới nhẹ — vẫn cut nhanh nhưng không brutal |

**Implementation:** Update `score-config.json` → `dynamicAdjustments.emergencyThreshold.byGateScore`

#### B-2: SL distance — ATR-based per symbol

**Current:** Fixed ~3-4% cho mọi symbol
**Target:** `SL = ATR(14) × multiplier` per symbol
- Symbol volatile (meme coins) → SL 5-7%
- Symbol stable (BTC, ETH) → SL 2-3%
- **Multiplier config:** `slGuardian.atrMultiplier` (default 2.5 từ chandelier)

**Implementation:** 
- Sử dụng `calculateSlDistanceFromAtr()` đã có trong `helpers.ts`
- Update `slGuardianV3.ts` để dùng ATR-based SL thay vì fixed distance
- Fallback: nếu ATR không available → dùng fixed 3.5%

#### B-3: Grace period tăng từ 5min → 10min

- Current: 5min grace period trước emergency close
- Target: 10min — data shows nhiều trade cần 10-15min để stabilize
- Configurable qua `score-config.json` → `dynamicAdjustments.positionAgeGuard.minMinutes`

#### B-4: Breakeven trigger linh hoạt theo score

| Score Range | PnL Threshold | Time Threshold |
|-------------|--------------|----------------|
| 75+ | 1.5% | 15min |
| 60-74 | 2.0% | 20min |
| 40-59 | 3.0% | 25min |
| <40 | 4.0% | 30min |

**Implementation:** Update `calculateBreakeven()` trong `breakeven.ts` hoặc `slGuardianV3.ts`

#### B-5: Score tracking fix

- 41% trades có NULL `gate_score_at_entry` — data gap
- Fix: đảm bảo gate score được lưu vào trade record khi entry
- Update `entryWorker.ts` hoặc `positionWorkerV3.ts` để lưu gate score

---

## Task List — Part A (Score System)

Mỗi task yêu cầu AI đọc docs trước khi implement.

### Task A-1: Implement 4 evidence functions

**📚 Đọc trước:**
1. `docs/architecture/scoring-system/layer3-signal-quality.md` — scoring spec
2. `docs/architecture/domains/signal.md` — Signal domain spec
3. `backend/src/domains/signal/evidence/index.ts` — pattern evidence functions
4. `docs/standards/coding-conventions.md` — coding conventions

**✅ Làm:**
- Tạo `btcCorrelationEvidence()` — fetch BTC 4h change, compare với entry direction
- Tạo `volatilityRegimeEvidence()` — ATR(14)/price vs 20-day avg ATR%
- Tạo `adxTrendStrengthEvidence()` — ADX(14) value, threshold > 25
- Tạo `fundingRateEvidence()` — current funding rate, threshold > 0.1%
- Viết tests Given/When/Then cho từng function

### Task A-2: Update scoringEngine evidenceRegistry

**📚 Đọc trước:**
1. `backend/src/domains/signal/scoringEngine.ts` — evidenceRegistry pattern
2. `docs/architecture/scoring-system/layer3-signal-quality.md` — scoring formula
3. `docs/plans/score-config-unification.md` — evidence array format

**✅ Làm:**
- Register 4 new evidence types trong `evidenceRegistry`
- Test: verify registry lookup cho cả 10 evidence types

### Task A-3: Update score-config.json evidence array

**📚 Đọc trước:**
1. `config/score-config.json` — current config
2. `docs/plans/score-config-unification.md` — evidence array format
3. `docs/architecture/domains/signal.md` — signal config spec

**✅ Làm:**
- Update evidence array với 10 evidence types
- Set normalized weights theo plan
- Validate weights sum = 1.0

### Task A-4: Update presets.ts evidence array

**📚 Đọc trước:**
1. `backend/src/config/presets.ts` — current presets
2. `config/score-config.json` — base evidence config
3. Task A-3 — evidence array format mới

**✅ Làm:**
- Convert 3 presets (conservative/balanced/aggressive) sang 10-evidence format
- Presets chỉ chứa overrides từ base config

### Task A-5: Investigate score 59 clustering

**📚 Đọc trước:**
1. `backend/src/workers/entryWorker.ts` — entry filtering logic
2. `backend/src/agents/thresholdAgent.ts` — threshold calculation
3. `backend/src/domains/decision/` — decision confidence calculation
4. `docs/architecture/workflows/entry-flow.md` — entry workflow

**✅ Làm:**
- Trace tại sao score cluster ở exact 59.00
- Fix nếu có bug clamping/filtering
- Add logging cho score distribution

### Task A-6: Compile + verify Part A

**📚 Đọc trước:**
1. `docs/standards/ai-implementation-workflow.md` — verification steps
2. `docs/standards/post-coding-verification.md` — self-verify checklist

**✅ Làm:**
- `npx tsc --noEmit` → 0 errors
- `npm test` → pass
- Verification summary (5 steps)

---

## Task List — Part B (SL Protection)

### Task B-1: Update emergency thresholds

**📚 Đọc trước:**
1. `docs/architecture/domains/position.md` — Position domain spec
2. `backend/src/execution/slGuardianV3.ts` — `getEmergencyThreshold()` method
3. `config/score-config.json` — `dynamicAdjustments.emergencyThreshold`

**✅ Làm:**
- Update `byGateScore` trong `score-config.json`: 40-59 → -8%, <40 → -6%
- Verify SLGuardian đọc từ config (nếu chưa → migrate từ hardcode)

### Task B-2: ATR-based SL distance

**📚 Đọc trước:**
1. `backend/src/execution/slGuardianV3.ts` — SL placement logic
2. `backend/src/utils/helpers.ts` — `calculateSlDistanceFromAtr()` helper
3. `docs/architecture/domains/position.md` — SL Guardian spec
4. `docs/architecture/position/index.md` — position management detail

**✅ Làm:**
- Replace fixed SL distance với `calculateSlDistanceFromAtr()`
- Fallback: nếu ATR không available → fixed 3.5%
- Add logging cho SL distance per symbol

### Task B-3: Increase grace period 5min → 10min

**📚 Đọc trước:**
1. `config/score-config.json` — `dynamicAdjustments.positionAgeGuard.minMinutes`
2. `backend/src/execution/slGuardianV3.ts` — grace period check

**✅ Làm:**
- Update `minMinutes` từ 5 → 10 trong `score-config.json`
- Verify SLGuardian respects config

### Task B-4: Flexible breakeven trigger theo score

**📚 Đọc trước:**
1. `backend/src/domains/position/breakeven.ts` — `calculateBreakeven()` function
2. `backend/src/execution/slGuardianV3.ts` — `checkBreakeven()` method
3. `docs/architecture/domains/position.md` — breakeven spec

**✅ Làm:**
- Update `calculateBreakeven()` để nhận gate score parameter
- Adjust PnL/time thresholds theo score range (B-4 table)
- Fallback: nếu không có score → dùng default 5% + 30min

### Task B-5: Fix NULL gate score tracking

**📚 Đọc trước:**
1. `backend/src/workers/entryWorker.ts` — entry execution
2. `backend/src/workers/positionWorkerV3.ts` — position creation
3. `backend/src/db/repositories/tradeRepository.ts` — trade insert logic
4. `docs/database/index.md` — trades table schema

**✅ Làm:**
- Trace tại sao 41% trades có NULL `gate_score_at_entry`
- Fix: đảm bảo gate score được lưu khi entry
- Verify: tất cả trades mới có non-NULL gate score

### Task B-6: Compile + verify Part B

**📚 Đọc trước:**
1. `docs/standards/ai-implementation-workflow.md` — verification steps

**✅ Làm:**
- `npx tsc --noEmit` → 0 errors
- `npm test` → pass
- Verification summary

---

## Global Rules — Áp dụng cho TẤT CẢ tasks

⚠️ **AI KHÔNG được code ngay.** Phải đi qua workflow:

```
ĐỌC DOCS → PLAN → CODE → SELF-VERIFY → REVIEW → COMMIT
```

**Workflow chi tiết:** [`docs/standards/ai-implementation-workflow.md`](../standards/ai-implementation-workflow.md)
**Coding conventions:** [`docs/standards/coding-conventions.md`](../standards/coding-conventions.md)
**Self-verify checklist:** [`docs/standards/post-coding-verification.md`](../standards/post-coding-verification.md)

---

## Execution Log

| Date | Task | Status | Notes |
|------|------|--------|-------|
| 2026-05-17 | 48h data investigation | ✅ Done | 99 trades, 35.4% WR, -$4.33 net |
| 2026-05-17 | Root cause analysis | ✅ Done | Score 59 worst performer, SL too tight |
| 2026-05-17 | Plan creation | ✅ Done | This file |
| 2026-05-17 | A-1: 4 evidence functions | ✅ Done | btcCorrelation, volatilityRegime, adxTrendStrength, fundingRate |
| 2026-05-17 | A-2: evidenceRegistry 6→10 | ✅ Done | scoringEngine.ts updated |
| 2026-05-17 | A-3: score-config.json | ✅ Done | 10 evidence, emergency threshold, grace period |
| 2026-05-17 | A-4: presets.ts | ✅ Done | All 3 presets updated to 10-evidence format |
| 2026-05-17 | A-5: Investigate score 59 | ❌ Pending | Need to trace calculateGateScore → decision confidence flow |
| 2026-05-17 | B-1: Emergency threshold | ✅ Done | 40-59: -6%→-8%, <40: -4%→-6% |
| 2026-05-17 | B-2: ATR-based SL fallback | ⚠️ Partial | entryWorker fallback done, SL Guardian trailing already uses ATR |
| 2026-05-17 | B-3: Grace period 5→10min | ✅ Done | score-config.json updated |
| 2026-05-17 | B-4: Breakeven theo score | ✅ Done | 4 tiers in breakeven.ts, slGuardianV3 passes gateScore |
| 2026-05-17 | B-5: NULL gate score fix | ✅ Done | Schema + migration + scanner + entryWorker flow |
| 2026-05-17 | R-1: scoringEngine → scanner | ❌ Pending | MAJOR CHANGE — replace hardcoded calculateGateScore |
| 2026-05-17 | R-2: Evidence data pipeline | ❌ Pending | Need to fetch BTC/ATR/funding data per symbol |
| 2026-05-17 | TypeScript compile | ✅ Clean | 0 errors |
| 2026-05-17 | DB migration | ✅ Done | gate_score column added to predictions |
| 2026-05-17 | Bug fix: leverage boost ceiling | ✅ Done | executorV3 boost capped at safety.maxLeverage, not exchangeMaxLeverage |

---

## Files Reference

### Files cần TẠO MỚI (4 evidence functions)
- `backend/src/domains/signal/evidence/btcCorrelation.ts`
- `backend/src/domains/signal/evidence/volatilityRegime.ts`
- `backend/src/domains/signal/evidence/adxTrendStrength.ts`
- `backend/src/domains/signal/evidence/fundingRateSignal.ts`

### Files cần SỬA
- `backend/src/domains/signal/evidence/index.ts` — export mới + evidenceRegistry
- `backend/src/domains/signal/scoringEngine.ts` — register new evidence
- `config/score-config.json` — evidence array + dynamic adjustments
- `backend/src/config/presets.ts` — evidence weights mới
- `backend/src/execution/slGuardianV3.ts` — SL distance + grace period + breakeven
- `backend/src/domains/position/breakeven.ts` — score-based thresholds

### Files cần UPDATE tests
- `backend/src/domains/signal/__tests__/scoringEngine.test.ts`
- `backend/src/domains/signal/__tests__/evidence.test.ts`

---

## Risks

1. **10 evidence → scoring complexity** — More evidence = more data sources to maintain
2. **BTC correlation dependency** — Cần fetch BTC data cho mỗi symbol scoring cycle
3. **ATR calculation cost** — ATR per symbol per cycle → performance impact
4. **Backward compat** — Old evidence config format → cần migration
5. **Running system** — Backend đang chạy, cần restart sau deploy

## Estimated Time: ~12h

| Phase | Time |
|-------|------|
| Part A (evidence overhaul) | ~7h |
| Part B (SL protection) | ~5h |
