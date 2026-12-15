# Learning System — Master Context

> **Last updated:** 2026-04-29
> **Status:** Design phase — Evidence Weight Manager chưa implement
> **Related plan:** `plans/protective-sl-implementation.md` (trailing stop, done), `plans/directional-probability.md` (noisy-OR, done)

---

## 1. Problem Statement

### Current Learning Pipeline (Cũ — Không Hiệu Quả)

```
Trade close → LLM Post-Mortem → text lesson → inject vào Lead AI prompt
→ Lead AI đọc text → tùy AI có follow hay không → KHÔNG guarantee
→ Lesson xong rồi quên → thua pattern tương tự → vòng lặp vô tận
```

**Thực tế từ 143 trades:** Win rate 18.2%, AI luôn ra SIDEWAYS/SKIP khi market không clear → không có value.

### Target — Reactive Circuit Breaker

```
Trade close → Pattern extraction → ĐIỀU CHỈNH MFR evidence weights
→ Gate filter TỰ ĐỘNG chặt hơn cho pattern tương tự
→ Không cần AI đọc/hiểu lesson — weight adjustment là DETERMINISTIC
→ Decay dần về baseline nếu market ổn định trở lại
```

---

## 2. Current Architecture — Những Gì Cần Biết

### 2.1 MFR (Market Forward Risk) — `marketRegimeDetector.ts`

7 evidence items, kết hợp bằng noisy-OR:

| ID | Evidence | Weight (hardcoded) | P(risk) khi true | Source |
|----|----------|-------------------|------------------|--------|
| E1 | Regime SIDEWAYS | 0.15 | 0.40 | Regime type + marketBias |
| E2 | ATR Velocity | 0.20 | 0.55 | OHLCV 50 candles |
| E3 | ADX Momentum | 0.15 | 0.50 | OHLCV 50 candles |
| E4 | Price Acceleration | 0.15 | 0.45 | OHLCV 50 candles |
| E5 | Fear & Greed | 0.15 | 0.60 | External API |
| E6 | Funding Rate | 0.10 | 0.50 | Binance API |
| E7 | BTC Dominance (correlation) | 0.10 | 0.35 | OHLCV correlation |

**Noisy-OR formula:** `P(total) = 1 - Π(1 - w_i × P_i)`

**Output:** `totalRisk` (0-1) → `thresholdAdjustment` (-1, 0, +1, +2) → Gate filter điều chỉnh minScore

**Call site:** `scannerWorker.ts:857` — `calculateMarketRisk(candles, marketContext, fearGreed, marketBias)`

**File:** `backend/src/market/marketRegimeDetector.ts`

### 2.2 Learning Engine — `learningEngine.ts`

- **Current:** LLM-based post-mortem → text lesson → `formatForLeadAI()` → inject prompt
- **Rolling buffers:** `recentLosses` (max 5), `recentWins` (max 5)
- **LLM methods:** `runPostMortem()`, `runLightPostMortem()`, `runWinPatternExtract()`
- **Distillation:** `distillLessons()` → `DistilledRule` objects → stored in DB
- **LLM Provider:** `this.llmProvider` — dùng evolution model từ config
- **Call site:** `scannerWorker.ts:1330-1331` — `formatForLeadAI()` inject vào batch prompt

### 2.3 Lead AI Integration Points

| File | Method | Role |
|------|--------|------|
| `controller.ts:996` | `leadAnalyst.evaluatePositions()` | Position management (position eval) |
| `controller.ts:1308` | `leadAnalyst.analyze()` | Entry signal generation |
| `entryWorker.ts:653` | `leadAnalyst.analyze()` | Tier3 entry confirm (fallback) |
| `scannerWorker.ts:1331` | `learningEngine.formatForLeadAI()` | Learning context injection |

### 2.4 Scanner Worker Flow

```
scannerWorker.runCycle()
  → buildMarketContext()
  → buildBatchPrompt()
     → [Market Context] + [Direction] + [LEARNING] + [Symbol Data]
     → learningStr = learningEngine.formatForLeadAI()  ← Line 1330-1331
  → batchGate() → MFR calculation → threshold adjustment
  → batchLead() → Lead AI vote
  → entryWorker → Tier3 confirm
```

---

## 3. Design: Evidence Weight Manager

### 3.1 Core Concept

Thay vì LLM text → AI đọc → tùy AI apply, learning sẽ:

1. Extract pattern từ trade thua (setupType + side + regime)
2. Map pattern → evidence IDs liên quan
3. Tăng weight của evidence đó trong MFR
4. MFR total risk cao hơn → Gate reject nhiều hơn
5. Decay dần mỗi cycle → weights về baseline

### 3.2 Pattern → Evidence Mapping

| Loss Pattern | Evidence Adjusted | Weight Delta Base |
|-------------|------------------|-------------------|
| `counter_trend` | E1 (Regime SIDEWAYS), E3 (ADX Momentum) | +0.10 |
| `breakout` (false) | E2 (ATR Velocity) | +0.10 |
| `trend_follow` (reversal loss) | E3 (ADX Momentum), E4 (Price Accel) | +0.08 |
| High volatility context | E2 (ATR Velocity), E5 (Fear & Greed) | +0.08 |
| Extreme funding loss | E6 (Funding Rate) | +0.05 |
| High BTC correlation loss | E7 (BTC Dominance) | +0.05 |
| Generic (unknown pattern) | ALL × 0.02 | +0.02 each |

### 3.3 Adjustment Parameters

```
DECAY_RATE = 0.02          // Giảm 2% mỗi scanner cycle
MAX_DELTA_PER_EVIDENCE = 0.25  // Cap: không tăng quá +25%
MIN_WEIGHT = 0.05          // Floor: không giảm dưới 5%
HALF_LIFE ≈ 35 cycles       // ~3 giờ để decay về baseline
```

### 3.4 Severity Multiplier

| PnL Range | Severity | Effect |
|-----------|----------|--------|
| < -5% | 1.0 | Max delta |
| -5% → -3% | 0.8 | High delta |
| -3% → -1.5% | 0.5 | Medium delta |
| -1.5% → -0.5% | 0.3 | Low delta |
| > -0.5% | 0.1 | Minimal |

### 3.5 Stacking Behavior

- Cùng pattern thua 2 lần → adjustments CỘNG DỒN
- Cap: max delta per evidence = 0.25 (từ base 0.15 → max 0.40)
- Decay áp dụng cho mỗi adjustment riêng biệt
- Nếu adjustment < 0.005 → bị loại bỏ

### 3.6 Reset Conditions

- Market regime change mạnh (SIDEWAYS → STRONG_TREND) → reset tất cả
- Manual trigger qua API/command
- Evidence weight đã decay về baseline tự động

---

## 4. Scope Implementation — Chia Làm 2 Phase

### Phase 1: Remove Lead AI khỏi Entry Pipeline

**Files cần sửa:**
| File | Change |
|------|--------|
| `controller.ts` | Remove `leadAnalyst` init, `leadAnalyst.analyze()`, `entryWorker.setLeadAnalyst()` |
| `entryWorker.ts` | Remove `callLeadAnalystWithTimeout()`, `quickLeadAnalystFallback()`, `leadAnalyst` field |
| `scannerWorker.ts` | Remove learning injection (`formatForLeadAI()`) |
| `learningEngine.ts` | Remove `formatForLeadAI()`, `formatForPrompt()` — giữ LLM post-mortem cho Phase 2 |
| `leadAnalyst.ts` | KEEP cho position evaluation (`evaluatePositions()`) — chỉ remove khỏi entry pipeline |
| `batchPromptBuilder.ts` | Remove learning context injection nếu có |

**Lưu ý:** `leadAnalyst.evaluatePositions()` cho position management VẪN GIỮ — chỉ remove entry-related calls.

### Phase 2: Evidence Weight Manager — Reactive Learning

**New file:**
- `backend/src/evolution/evidenceWeightManager.ts`

**Files cần sửa:**
| File | Change |
|------|--------|
| `marketRegimeDetector.ts` | Add `customWeights` param to `calculateMarketRisk()` |
| `scannerWorker.ts` | Inject EvidenceWeightManager, call `onLoss()`, pass weights to MFR |
| `learningEngine.ts` | Hook `onLoss()` vào `analyzeClosedTrade()` |
| `controller.ts` | Init EvidenceWeightManager, inject vào scannerWorker + learningEngine |
| `config/protectiveConfig.ts` | Optional: move base weights vào config file |

---

## 5. Key Files Reference

| Path | Purpose | Lines |
|------|---------|-------|
| `backend/src/market/marketRegimeDetector.ts` | MFR calculation, 7 evidence, hardcoded weights | 692 |
| `backend/src/evolution/learningEngine.ts` | Learning engine, LLM post-mortem, pattern extraction | 913 |
| `backend/src/agents/leadAnalyst.ts` | Lead AI agent — analyze + evaluate positions | 510 |
| `backend/src/workers/scannerWorker.ts` | Scanner cycle, batch prompt, learning injection | ~1900 |
| `backend/src/workers/entryWorker.ts` | Entry execution, Tier3 Lead AI fallback | ~900 |
| `backend/src/controller.ts` | Bootstrap, Lead AI init, position eval call | ~1400 |
| `backend/src/config/protectiveConfig.ts` | Protective SL config (reference for weight config pattern) | 96 |

---

## 6. Open Decisions

1. **Base weights location:** Hardcoded trong `marketRegimeDetector.ts` hay chuyển vào `protectiveConfig.ts`?
2. **Learning engine LLM calls:** Giữ LLM post-mortem (để lấy actionableRule text) hay replace bằng deterministic pattern extract?
3. **Position evaluation:** Có replace `leadAnalyst.evaluatePositions()` bằng rule-based logic không?
4. **DB storage cho adjusted weights:** Có cần lưu weight adjustments vào DB để survive restart?
5. **EntryWorker Tier3 fallback:** Khi remove Lead AI, Tier3 dùng gì để confirm entry? → Dùng consensus của specialists + Gate score.
