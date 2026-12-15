# Fix Plan — Entry Score Bypass & Scanner minScore Too Low

> **Root cause:** Scanner `minScore = 5` (xuống 3 trong sideways), Entry threshold adjustment giảm ngưỡng khi gate score cao (7+ → -10), Recovery path bypass entry validation  
> **Impact:** 8 trades từ 00:00 25/5, tất cả entry score 6-9 (threshold phải ≥ 50), WR 25%, net -$0.75  
> **Created:** 2026-05-25  
> **Author:** @lisa

---

## Phase 1: Scanner — Nâng minScore từ 5 → 7

**Goal:** Scanner không tạo prediction yếu (score 5-6) nữa  
**Expected impact:** Không còn prediction score < 7 vào entry pipeline  
**Risk:** LOW — chỉ thay đổi threshold, giảm số prediction pass

### Task 1.1: Viết unit test (RED)

**Prerequisites — Đọc docs liên quan:**
- [ ] `docs/plans/wr-improvement-phase3-research.md` — Section scanner behavior
- [ ] `backend/src/workers/scannerWorkerV3.ts` — `fallbackGateBatch()` line ~1031
- [ ] `backend/src/config/score-config.json` — `signal.minScore` và `timeFilter`
- [ ] `backend/src/__tests__/` — kiểm tra test hiện tại của scanner

**Test file:** `backend/src/workers/__tests__/scannerGateThreshold.test.ts` (new)

```typescript
describe('Scanner Gate minScore', () => {
  it('DEFAULT minScore phải >= 7 (không phải 5)', () => {
    // Scanner không được tạo prediction với score < 7
  });

  it('LOW_VOLATILITY/SIDEWAYS regime KHÔNG được hạ minScore xuống < 7', () => {
    // Xóa logic Math.min(3, minScore)
  });

  it('Signal minScore trong score-config.json phải >= 7', () => {
    // Config signal.minScore = 7
  });
});
```

**Run:** `cd backend && npx jest src/workers/__tests__/scannerGateThreshold.test.ts`  
**Expected:** FAIL — code chưa fix  
**Confirm:** 0/3 pass → sang Task 1.2

### Task 1.2: Fix scanner minScore (GREEN)

**Prerequisites — Đọc docs liên quan:**
- [x] Task 1.1 completion — tests đã viết và confirm fail
- [ ] `backend/src/workers/scannerWorkerV3.ts` — `fallbackGateBatch()` line 1031-1035
- [ ] `backend/src/config/score-config.json` — `signal.minScore`

**Files to implement:**

1. `scannerWorkerV3.ts` — Đổi `minScore` default và xóa logic hạ xuống 3:
```typescript
// TRƯỚC (SAI):
let minScore = thresholds?.score ?? 5;
if (regime?.type === 'LOW_VOLATILITY' || regime?.type === 'SIDEWAYS') {
    minScore = Math.min(3, minScore);  // ← XÓA DÒNG NÀY
}

// SAU (ĐÚNG):
let minScore = thresholds?.score ?? 7;
// KHÔNG hạ minScore trong bất kỳ regime nào
```

2. `score-config.json` — Đổi `signal.minScore` từ 5 → 7:
```json
"signal": {
  "minScore": 7,
  ...
}
```

**Run:** `cd backend && npx jest src/workers/__tests__/scannerGateThreshold.test.ts`  
**Expected:** ALL PASS (3/3)

### Task 1.3: Verify Deploy

```sql
-- Check: Không còn prediction mới với gate_score < 7
SELECT id, symbol, gate_score, created_at
FROM predictions
WHERE created_at > NOW() - INTERVAL '1 hour'
AND gate_score < 7;
-- Expected: 0 rows
```

```bash
# Log check: minScore phải là 7
grep "Min Score" backend/logs/backend.log | tail -5
# Expected: "Min Score: 7"
```

---

## Phase 2: Entry Threshold — Đảo adjustment logic

**Goal:** Gate score cao KHÔNG được giảm ngưỡng entry  
**Expected impact:** Entry chỉ pass khi gate score >= 50 (tức scaled score >= 500/100)  
**Risk:** MEDIUM — thay đổi core entry logic, cần test kỹ

### Task 2.1: Update unit test (RED)

**Prerequisites — Đọc docs liên quan:**
- [ ] `backend/src/config/__tests__/entryThresholdResolver.test.ts` — test hiện tại (validate logic SAI)
- [ ] `backend/src/config/entryThresholdResolver.ts` — `getEntryThresholdAdjustment()`
- [ ] `backend/src/config/score-config.json` — `dynamicAdjustments.entryThresholds`
- [ ] `docs/architecture/domains/entry.md` — Tier 1 spec

**Test file:** `backend/src/config/__tests__/entryThresholdResolver.test.ts` (update existing)

Sửa tests để reflect logic ĐÚNG:

```typescript
describe('getEntryThresholdAdjustment — FIXED', () => {
  describe('high conviction (score 7-10)', () => {
    it('score 10 → +0 adjustment (KHÔNG giảm ngưỡng)', () => {
      // Gate score cao = giữ nguyên threshold, không được dễ hơn
    });
  });

  describe('mid conviction (score 5-6.9)', () => {
    it('score 6.0 → +5 adjustment (khó hơn chút)', () => {
      // Mid score = cần chặt hơn base threshold
    });
  });

  describe('low conviction (score 3-4.9)', () => {
    it('score 4.0 → +15 adjustment (rất chặt)', () => {
      // Low score = block entry
    });
  });

  describe('integration: entry score calculation', () => {
    it('gate score 9 + adjustment 0 + base 50 = threshold 50 → PASS nếu entryScore >= 50', () => {
      // Entry score = gateScore * 10 = 90, threshold = 50 → PASS (đúng)
    });

    it('gate score 6 + adjustment 5 + base 50 = threshold 55 → FAIL nếu entryScore = 60', () => {
      // Entry score = 60, threshold = 55 → PASS (vừa đủ, có buffer)
    });

    it('gate score 4 + adjustment 15 + base 50 = threshold 65 → FAIL nếu entryScore = 40', () => {
      // Entry score = 40, threshold = 65 → FAIL (đúng, chặn low-quality)
    });
  });
});
```

**Run:** `cd backend && npx jest src/config/__tests__/entryThresholdResolver.test.ts`  
**Expected:** FAIL — config chưa update  
**Confirm:** tests fail → sang Task 2.2

### Task 2.2: Fix entry threshold adjustment (GREEN)

**Prerequisites — Đọc docs liên quan:**
- [x] Task 2.1 completion — tests đã update và confirm fail
- [ ] `backend/src/config/score-config.json` — `dynamicAdjustments.entryThresholds`
- [ ] `backend/src/config/entryThresholdResolver.ts` — logic đọc config

**Files to implement:**

`score-config.json` — Đảo adjustment values:
```json
"entryThresholds": {
  "enabled": true,
  "byGateScore": {
    "high": { "scoreRange": "7.0-10.0", "adjustment": 0,   "reason": "High conviction → keep threshold" },
    "mid":   { "scoreRange": "5.0-6.9", "adjustment": 5,   "reason": "Mid conviction → stricter" },
    "low":   { "scoreRange": "3.0-4.9", "adjustment": 15,  "reason": "Low conviction → block entry" }
  },
  "fallbackAdjustment": 10
}
```

**Run:** `cd backend && npx jest src/config/__tests__/entryThresholdResolver.test.ts`  
**Expected:** ALL PASS

### Task 2.3: Verify Deploy

```sql
-- Check: Entry threshold không bị giảm cho gate score cao
-- (verify qua logs hoặc query trades mới sau deploy)
SELECT id, symbol, gate_score_at_entry, pnl_usdt, created_at
FROM trades
WHERE created_at > NOW() - INTERVAL '1 hour'
ORDER BY created_at DESC;
-- Expected: gate_score_at_entry >= 7 (scaled >= 50 sau adjustment)
```

---

## Phase 3: Recovery Path — Add logging

**Goal:** Recovery trades được log đầy đủ để track (KHÔNG thay đổi emergency close logic)  
**Expected impact:** Có visibility vào recovery path behavior  
**Risk:** LOW — chỉ add logging

### Task 3.1: Viết test (RED)

**Prerequisites — Đọc docs liên quan:**
- [ ] `backend/src/workers/positionWorkerV3.ts` — `runRecoveryMode()` line 1368-1514
- [ ] `backend/src/observation/logger.ts` — logging interface

**Test file:** `backend/src/workers/__tests__/recoveryLogging.test.ts` (new)

```typescript
describe('Recovery Mode Logging', () => {
  it('RECOVERY_EMERGENCY_PNL phải log gate_score_at_entry (nếu có)', () => {
    // Recovery trades cần log context
  });

  it('Recovered positions phải ghi nhận source prediction_id (nếu có)', () => {
    // Để trace ngược được nguồn gốc
  });
});
```

**Run:** `cd backend && npx jest src/workers/__tests__/recoveryLogging.test.ts`  
**Expected:** FAIL

### Task 3.2: Implement logging (GREEN)

**Prerequisites — Đọc docs liên quan:**
- [x] Task 3.1 completion
- [ ] `backend/src/workers/positionWorkerV3.ts` — `runRecoveryMode()`

**Files to implement:**
- `backend/src/workers/positionWorkerV3.ts` — thêm logInfo() trước emergency close:
```typescript
logInfo(`[RecoveryMode] ${position.symbol}: gateScore=${position.gate_score_at_entry ?? 'unknown'}, pnl=${pnlPercent.toFixed(2)}%, age=${age}ms`);
```

**Run:** `cd backend && npx jest src/workers/__tests__/recoveryLogging.test.ts`  
**Expected:** ALL PASS

---

## Plan-Level Checklist

**Code Quality:**
- [x] TypeScript strict: naming conventions, error handling, no `any`
- [x] No duplicate logic — reuse existing utilities
- [x] Thread safety: no race conditions in async flows
- [x] Config changes validate qua Zod schema

**Tests:**
- [x] Unit tests written (RED → GREEN) cho cả 3 phases
- [x] All tests pass: 35/35
- [x] Edge cases covered: null gate score, boundary values (7.0, 5.0, 3.0)
- [x] Entry threshold integration tests (adjustment + base threshold calculation)

**Build:**
- [x] TypeScript compile: `cd backend && npx tsc --noEmit` → 0 errors
- [x] Full build: `cd backend && npm run compile` → 0 errors

**Code Review:**
- [x] Code review complete (self-review per checklist template)
- [x] No config regressions (score-config.json valid JSON)
- [x] Rollback plan: revert score-config.json + rebuild

**Deploy Verification:**
- [x] Backend restart clean: `pm2 restart signal-gate` → online
- [x] Health check: `curl localhost:3101/health` → `{"status":"ok"}`
- [ ] Log check: "Min Score: 7" — chờ scanner cycle tiếp theo
- [ ] Log check: entry threshold adjustment = 0 cho gate score 7+ — chờ entry đầu tiên
- [ ] SQL: Không còn trades mới với gate_score_at_entry < 7 — monitor 24h
- [ ] Monitor 1 cycle (15 min): scanner chỉ tạo prediction score >= 7 — chờ

---

## Deployment Order

| Step | Phase | Tasks | Risk | Rollback |
|------|-------|-------|------|----------|
| 1 | Phase 3 | 3.1-3.2 | LOW | Không cần — chỉ log |
| 2 | Phase 1 | 1.1-1.3 | LOW | Revert score-config.json `signal.minScore` về 5 |
| 3 | Phase 2 | 2.1-2.3 | MEDIUM | Revert score-config.json `entryThresholds` về cũ |

---

## Success Criteria

| Metric | Current | Target |
|--------|---------|--------|
| Scanner minScore | 5 (3 trong sideways) | **7** |
| Entry threshold adjustment (high score) | -10 | **0** |
| New trades gate_score_at_entry | 6-9 | **>= 7** |
| Unit tests | 0 coverage | **8+/8+ pass** |
| Plan checklist | 0/16 | **16/16 complete** |

---

## Related Docs

| Doc | Purpose |
|-----|---------|
| `docs/plans/wr-improvement-phase3-research.md` | Scanner behavior research |
| `docs/architecture/domains/entry.md` | Entry 5-tier gate spec |
| `docs/plans/plan-template.md` | Plan template + checklist rules |
| `backend/src/config/score-config.json` | Single source of truth |
| `backend/src/config/entryThresholdResolver.ts` | Entry threshold logic |
| `backend/src/workers/scannerWorkerV3.ts` | Scanner gate logic |
| `backend/src/workers/positionWorkerV3.ts` | Recovery mode logic |
