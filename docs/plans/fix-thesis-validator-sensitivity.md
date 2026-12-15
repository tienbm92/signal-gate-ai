# Fix Thesis Validator — Overly Sensitive Scale-Out Triggers

> **Created:** 2026-05-24
> **Author:** @lisa
> **Status:** DRAFT — Pending Jonathan confirmation
> **Investigation data:** 25 trades post-deploy P0+P1+P3 (20:38→23:10), 80% scale-out rate

---

## Problem Statement

Sau khi deploy P0+P1+P3, WR tăng từ 12.5% → 56%, nhưng **~80% positions bị scale-out** dù thesis vẫn đúng.
Root cause: ThesisValidator thresholds quá nhạy — gần như MỌI position trigger ít nhất 1 weakening signal.

**Data:** 25 trades, 18 scale-out/escalation exits, chỉ 2 drawdown exits, 1 MISSING_ON_EXCHANGE.
Symbols bị ảnh hưởng: GENIUSUSDT, HYPEUSDT, ZECUSDT, ONDOUSDT, WLDUSDT, TONUSDT, NEARUSDT, INUSDT.

---

## Root Cause Analysis

### 3 Checks đang trigger quá dễ:

| Check | Current threshold | Why too sensitive |
|-------|-------------------|-------------------|
| **Volume decline** | ratio < 0.3 (30% avg) | Crypto volume biến động mạnh, < 30% là bình thường — trigger trên hầu hết mọi position |
| **Momentum loss** | MACD histogram < 0 | Histogram flip positive↔negative rất thường xuyên trong 1h candles |
| **RSI divergence** | SHORT: RSI < 70, LONG: RSI > 30 | Với overbought SHORT entry, RSI giảm từ 75→68 là bình thường — thesis vẫn đúng |

**Flow:** ANY single trigger → scale-out → nếu vẫn weak → escalate → force close
→ Positions bị cắt sớm dù thesis vẫn đúng, PnL đang tốt.

---

## Solution: 3 Layers

### Layer A: Tune thresholds (config change)

| Parameter | Current | New | Rationale |
|-----------|---------|-----|-----------|
| `volumeDeclineThreshold` | 0.3 | **0.15** | Volume phải giảm SÂU (< 15% avg) mới trigger |
| `momentumLossThreshold` | 0 | **-0.001** | Histogram phải âm RÕ mới trigger |
| `rsiDivergenceThreshold` | 70 | **50** | SHORT: RSI phải về midpoint mới trigger (70→50) |
| `drawdownFromPeakThreshold` | 0.3% | **1.5%** | Drawdown phải > 1.5% từ peak mới trigger |

### Layer B: Multi-condition guard (logic change)

```typescript
// Hiện tại: ANY trigger → scale-out
// Mới: cần ≥2 triggers cùng lúc mới scale-out
const triggerCount = [weakening.rsiDivergence, weakening.volumeDecline, weakening.momentumLoss]
    .filter(Boolean).length;
if (triggerCount >= 2) {
    // Thesis thực sự yếu → scale-out
}
```

### Layer C: Entry grace period (logic change)

```typescript
// Không check thesis trong 5 phút đầu sau entry
const positionAge = Date.now() - new Date(thesis.createdAt).getTime();
if (positionAge < 5 * 60 * 1000) {
    return emptyStatus; // Grace period — tránh false trigger khi position mới vào
}
```

---

## Expected Impact

| Metric | Current | Target |
|--------|---------|--------|
| Scale-out rate | ~80% positions | < 30% |
| Avg PnL per trade | +$0.05 (bị cắt sớm) | +$0.30+ |
| Win Rate | 56% | 60%+ |

---

## Phase A: Tune Thesis Validator Thresholds

**Goal:** Tune 4 thresholds để giảm false-positive triggers.
**Risk:** LOW — config-only change, rollback dễ
**Files:** `backend/src/position/thesisValidator.ts`

### Task A.1: Write Unit Tests (RED)

**Prerequisites — Đọc docs liên quan:**
- [ ] `backend/src/position/thesisValidator.ts` — DEFAULT_THESIS_VALIDATOR_CONFIG, checkThesisValidity
- [ ] `backend/src/position/thesisTracker.ts` — ThesisStatus interface
- [ ] `backend/src/position/__tests__/` — existing tests (nếu có)

**Test file:** `backend/src/position/__tests__/thesisValidator.test.ts` (extend or new)

```typescript
describe('ThesisValidator — Threshold Tuning', () => {
  it('should NOT trigger volume decline when ratio = 0.20 (above 0.15 threshold)', () => {
    // Given: volumeRatio = 0.20, new threshold = 0.15
    // When: checkThesisValidity called
    // Then: weakening.volumeDecline = false
  });

  it('should NOT trigger momentum loss when histogram = -0.0005 (above -0.001 threshold)', () => {
    // Given: MACD histogram = -0.0005, new threshold = -0.001
    // Then: weakening.momentumLoss = false
  });

  it('should NOT trigger RSI divergence when SHORT thesis RSI = 55 (above 50 threshold)', () => {
    // Given: SHORT thesis, RSI = 55, new threshold = 50
    // Then: weakening.rsiDivergence = false
  });

  it('should NOT trigger drawdown when drawdownFromPeak = 1.0% (below 1.5% threshold)', () => {
    // Given: peakPnl=5%, currentPnl=4%, drawdown=1.0%
    // Then: drawdown.fromPeak = 1.0 < 1.5 → no trigger
  });

  it('should trigger volume decline ONLY when ratio < 0.15', () => {
    // Given: volumeRatio = 0.14
    // Then: weakening.volumeDecline = true
  });

  it('should NOT trigger drawdown when peakPnl < 0 (no peak to measure from)', () => {
    // Given: peakPnl = -1.0%, currentPnl = -2.0%
    // Then: drawdown.fromPeak = 0 (no positive peak)
  });
});
```

**Run:** `cd backend && npx jest src/position/__tests__/thesisValidator.test.ts`
**Expected:** **ALL FAIL** (RED) — code chưa có.

### Task A.2: Write Implementation Code (GREEN)

**Prerequisites — Đọc docs liên quan:**
- [ ] Task A.1 completion — tests đã viết và confirm fail
- [ ] `backend/src/position/thesisValidator.ts` — DEFAULT_THESIS_VALIDATOR_CONFIG

**Change:**
```typescript
export const DEFAULT_THESIS_VALIDATOR_CONFIG: ThesisValidatorConfig = {
    rsiDivergenceThreshold: 50,        // was 70 — only trigger when RSI crosses midpoint
    volumeDeclineThreshold: 0.15,      // was 0.3 — volume must drop deeply
    momentumLossThreshold: -0.001,     // was 0 — histogram must be clearly negative
    priceBreakThreshold: 0.005,        // unchanged
    drawdownFromPeakThreshold: 1.5,    // was 0.3 — need 1.5% drawdown from peak
};
```

**Run:** `cd backend && npx jest src/position/__tests__/thesisValidator.test.ts`
**Expected:** **ALL PASS** (GREEN)
**Run:** `npx tsc --noEmit` → 0 errors

### Task A.3: Verify Deploy

```bash
# After deploy, check thesis validator triggers
grep "ThesisValidator\|weakening\|scale-out" backend/logs/backend.log | tail -10
# Expected: Fewer weakening triggers, scale-out rate < 30%
```

---

## Phase B: Multi-Condition Guard

**Goal:** Require ≥2 weakening signals simultaneously before scale-out.
**Risk:** MEDIUM — logic change, cần test kỹ
**Files:** `backend/src/workers/positionWorkerV3.ts`, `backend/src/position/thesisValidator.ts`

### Task B.1: Write Unit Tests (RED)

**Prerequisites — Đọc docs liên quan:**
- [ ] `backend/src/workers/positionWorkerV3.ts` — thesis validation + scale-out flow (line ~650-690)
- [ ] `backend/src/position/thesisValidator.ts` — ThesisStatus interface, checkThesisValidity return structure
- [ ] `backend/src/position/__tests__/` — existing position worker tests

**Test file:** `backend/src/workers/__tests__/multiConditionGuard.test.ts` (new)

```typescript
describe('Multi-Condition Scale-Out Guard', () => {
  it('should NOT scale-out when only 1 weakening trigger', () => {
    // Given: volumeDecline=true, rsiDivergence=false, momentumLoss=false
    // When: thesis validation called
    // Then: shouldScaleOut = false
  });

  it('should scale-out when 2+ weakening triggers', () => {
    // Given: volumeDecline=true, momentumLoss=true, rsiDivergence=false
    // Then: shouldScaleOut = true
  });

  it('should scale-out when all 3 weakening triggers', () => {
    // Given: all true
    // Then: shouldScaleOut = true
  });

  it('should NOT scale-out when 0 triggers', () => {
    // Given: all false
    // Then: shouldScaleOut = false
  });
});
```

**Run:** `cd backend && npx jest src/workers/__tests__/multiConditionGuard.test.ts`
**Expected:** **ALL FAIL** (RED)

### Task B.2: Write Implementation Code (GREEN)

**Prerequisites — Đọc docs liên quan:**
- [ ] Task B.1 completion — tests đã viết và confirm fail
- [ ] `backend/src/workers/positionWorkerV3.ts` — line ~652-690 (thesis validation + scale-out logic)
- [ ] `backend/src/position/thesisValidator.ts` — ThesisStatus.weakening interface

**Change:** In `positionWorkerV3.ts`, modify scale-out trigger logic:

```typescript
// Current: ANY trigger → scale-out
// New: require ≥2 triggers simultaneously
const triggers = [
    thesisStatus.weakening.rsiDivergence,
    thesisStatus.weakening.volumeDecline,
    thesisStatus.weakening.momentumLoss,
];
const activeTriggers = triggers.filter(Boolean).length;

if (activeTriggers >= 2) {
    // Thesis thực sự yếu — proceed with scale-out
    const detailReason = [
        thesisStatus.weakening.rsiDivergence ? 'RSI divergence' : '',
        thesisStatus.weakening.volumeDecline ? 'Volume decline' : '',
        thesisStatus.weakening.momentumLoss ? 'Momentum loss' : '',
    ].filter(Boolean).join(', ');
    
    // ... existing scale-out logic
    logInfo(`[ScaleOutGuard] ${position.symbol}: ${activeTriggers}/3 triggers → scale-out (${detailReason})`);
} else {
    // Thesis vẫn ổn — chỉ log warning
    logInfo(`[ScaleOutGuard] ${position.symbol}: ${activeTriggers}/3 triggers — skipping scale-out`);
}
```

**Run:** `cd backend && npx jest src/workers/__tests__/multiConditionGuard.test.ts`
**Expected:** **ALL PASS** (GREEN)
**Run:** `npx tsc --noEmit` → 0 errors

### Task B.3: Verify Deploy

```bash
# After deploy, check scale-out guard logs
grep "ScaleOutGuard" backend/logs/backend.log | tail -10
# Expected: "X/3 triggers — skipping scale-out" for single-trigger cases
```

---

## Phase C: Entry Grace Period

**Goal:** Skip thesis validation for first 5 minutes after entry.
**Risk:** LOW — time-based guard, simple logic
**Files:** `backend/src/workers/positionWorkerV3.ts`

### Task C.1: Write Unit Tests (RED)

**Prerequisites — Đọc docs liên quan:**
- [ ] `backend/src/workers/positionWorkerV3.ts` — thesis validation call point (line ~650)
- [ ] `backend/src/position/thesisTracker.ts` — thesis.createdAt field

**Test file:** `backend/src/workers/__tests__/entryGracePeriod.test.ts` (new)

```typescript
describe('Entry Grace Period', () => {
  it('should NOT validate thesis within 5 minutes of entry', () => {
    // Given: thesis.createdAt = 2 minutes ago
    // When: thesis validation check runs
    // Then: validation skipped, empty status returned
  });

  it('should validate thesis after 5 minutes grace period', () => {
    // Given: thesis.createdAt = 6 minutes ago
    // Then: normal thesis validation runs
  });

  it('should validate thesis at exactly 5 minutes', () => {
    // Given: thesis.createdAt = 5 minutes ago
    // Then: validation runs (grace period expired)
  });
});
```

**Run:** `cd backend && npx jest src/workers/__tests__/entryGracePeriod.test.ts`
**Expected:** **ALL FAIL** (RED)

### Task C.2: Write Implementation Code (GREEN)

**Prerequisites — Đọc docs liên quan:**
- [ ] Task C.1 completion — tests đã viết và confirm fail
- [ ] `backend/src/workers/positionWorkerV3.ts` — line ~650 (thesis validation call)
- [ ] `backend/src/position/thesisTracker.ts` — thesis.createdAt timestamp

**Change:** Add grace period check before thesis validation:

```typescript
// P4-C: Entry grace period — skip thesis validation for first 5 minutes
const GRACE_PERIOD_MS = 5 * 60 * 1000;
const positionAge = Date.now() - new Date(thesis.createdAt).getTime();
if (positionAge < GRACE_PERIOD_MS) {
    logInfo(`[ThesisValidator] ${position.symbol}: Entry grace period (${Math.round(positionAge/60000)}min < 5min) — skipping validation`);
    continue; // Skip to next position
}
```

**Run:** `cd backend && npx jest src/workers/__tests__/entryGracePeriod.test.ts`
**Expected:** **ALL PASS** (GREEN)
**Run:** `npx tsc --noEmit` → 0 errors

---

## Plan-Level Checklist

**Code Quality:**
- [ ] TypeScript strict: naming conventions, error handling, no `any`
- [ ] No duplicate logic — reuse existing utilities
- [ ] Thread safety: no race conditions in async flows

**Tests:**
- [ ] Unit tests written (RED → GREEN) — Phase A: 6 tests, Phase B: 4 tests, Phase C: 3 tests
- [ ] All tests pass: 13/13
- [ ] Edge cases covered: no peak, negative peak, grace boundary, exactly-2 triggers

**Build:**
- [ ] TypeScript compile: `npx tsc --noEmit` → 0 errors
- [ ] Full build: `npm run compile` → 0 errors

**Code Review:**
- [ ] `@code-reviewer` agent review complete
- [ ] No config regressions (existing behavior unchanged for valid scale-outs)
- [ ] Rollback plan documented

**Deploy Verification:**
- [ ] Backend restart clean
- [ ] Health check: `curl localhost:3101/health` → OK
- [ ] Log check: fewer weakening triggers, scale-out rate < 30%
- [ ] SQL verification: fewer scale-out exits in trades table

---

## Deployment Order

| Step | Phase | Risk | Rollback |
|------|-------|------|----------|
| 1 | Phase A: Threshold tuning | LOW | Revert config values |
| 2 | Phase C: Grace period | LOW | Remove grace check |
| 3 | Phase B: Multi-condition guard | MEDIUM | Revert to single-trigger logic |

**Deploy window:** Night time (low volume) — market đang sleepy

---

## Success Criteria

| Metric | Current | Target |
|--------|---------|--------|
| Scale-out rate | ~80% | < 30% |
| Avg PnL per trade | +$0.05 | +$0.30+ |
| Win Rate | 56% | 60%+ |
| Unit tests | 0 | **13/13 pass** |
| Plan checklist | 0/16 | **16/16 complete** |

---

## Related Docs

| Doc | Purpose |
|-----|---------|
| `backend/src/position/thesisValidator.ts` | Thesis validation logic + thresholds |
| `backend/src/workers/positionWorkerV3.ts` | Scale-out trigger + escalation flow |
| `backend/src/position/thesisTracker.ts` | Thesis data structure |
| `docs/index.md` §6 | Known Issues — Thesis validator sensitivity |
| `docs/index.md` §10 | Phase 3 Design Discussion Notes |
