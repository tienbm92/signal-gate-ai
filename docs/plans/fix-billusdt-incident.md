# Fix Plan — BILLUSDT Incident: SL Cancel Bug + Reconcile Bypass + Cooldown Gap

> **Root cause:** 3 bugs gây BILLUSDT loss -$5.91 trong 23 min
> - Bug 1: SLGuardian cancel SL đúng (0.09674) → giữ SL sai (0.09487) → loss 3x nặng hơn
> - Bug 2: ReconcileWorker dùng prediction cũ (17h trước) → bypass entry validation
> - Bug 3: Không check exit cooldown → LONG exit → SHORT entry ngay
> **Impact:** Balance giảm 1.26% trong 1 cycle
> **Created:** 2026-05-26
> **Author:** @lisa

---

## Phase 1: SLGuardianV3 — Fix SL cancel logic

**Goal:** Giữ SL TIGHT hơn (ít loss), cancel SL xa hơn (nhiều loss)
**Expected impact:** LONG position giữ SL cao hơn (gần entry hơn), SHORT giữ SL thấp hơn
**Risk:** MEDIUM — thay đổi core SL logic, cần test kỹ

### Task 1.1: Viết unit test (RED)

**Prerequisites — Đọc docs liên quan:**
- [ ] `backend/src/execution/slGuardianV3.ts` — `cancelDuplicateStopOrders()` line ~830-880
- [ ] `backend/src/execution/__tests__/slGuardianV3.test.ts` — tests hiện tại (nếu có)

**Test file:** `backend/src/execution/__tests__/slGuardianV3-sl-duplicate.test.ts` (new)

```typescript
describe('SLGuardianV3 — cancelDuplicateStopOrders', () => {
  describe('LONG position — keep higher SL (tighter, less loss)', () => {
    it('giữ SL @ 0.09674 (cao hơn), cancel SL @ 0.09487 (thấp hơn)', () => {
      // For LONG: higher SL = closer to entry = less loss = better
      // Should keep 0.09674, cancel 0.09487
    });
  });

  describe('SHORT position — keep lower SL (tighter, less loss)', () => {
    it('giữ SL @ 1.05 (thấp hơn), cancel SL @ 1.10 (cao hơn)', () => {
      // For SHORT: lower SL = closer to entry = less loss = better
      // Should keep 1.05, cancel 1.10
    });
  });
});
```

**Run:** `cd backend && npx jest src/execution/__tests__/slGuardianV3-sl-duplicate.test.ts`
**Expected:** FAIL → sang Task 1.2

### Task 1.2: Fix SL cancel logic (GREEN)

**Prerequisites — Đọc docs liên quan:**
- [ ] Task 1.1 completion
- [ ] `backend/src/execution/slGuardianV3.ts` — `cancelDuplicateStopOrders()`

**Files to implement:**
- `backend/src/execution/slGuardianV3.ts` — đảo logic so sánh SL

**Logic hiện tại (SAI):**
```typescript
if (side === 'LONG') {
    bestSL = existingStops.reduce((best, sl) =>
        (sl.stopPrice ?? 0) < (best.stopPrice ?? 0) ? sl : best  // ← Chọn THẤP nhất (SAI!)
    );
} else {
    bestSL = existingStops.reduce((best, sl) =>
        (sl.stopPrice ?? Infinity) > (best.stopPrice ?? Infinity) ? sl : best  // ← Chọn CAO nhất (SAI!)
    );
}
```

**Fix (ĐÚNG):**
```typescript
if (side === 'LONG') {
    // LONG: SL cao hơn = gần entry hơn = ít loss hơn → giữ SL cao nhất
    bestSL = existingStops.reduce((best, sl) =>
        (sl.stopPrice ?? 0) > (best.stopPrice ?? 0) ? sl : best
    );
} else {
    // SHORT: SL thấp hơn = gần entry hơn = ít loss hơn → giữ SL thấp nhất
    bestSL = existingStops.reduce((best, sl) =>
        (sl.stopPrice ?? Infinity) < (best.stopPrice ?? Infinity) ? sl : best
    );
}
```

**Run:** `cd backend && npx jest src/execution/__tests__/slGuardianV3-sl-duplicate.test.ts`
**Expected:** ALL PASS

### Task 1.3: Verify Deploy

```bash
# Log check sau deploy — không còn "Cancelled duplicate SL order [cao hơn]"
grep "Cancelled duplicate SL order" backend/logs/pm2-out.log | tail -5
# Expected: nếu có cancel thì SL bị cancel phải xa entry hơn SL được giữ
```

---

## Phase 2: ReconcileWorkerV3 — Block old prediction reuse

**Goal:** Reconcile không dùng prediction cũ (>1h hoặc đã được sử dụng) để tạo position mới
**Expected impact:** Không còn bypass entry validation qua reconcile
**Risk:** HIGH — thay đổi reconcile logic, có thể ảnh hợp recovery hợp lệ

### Task 2.1: Viết unit test (RED)

**Prerequisites — Đọc docs liên quan:**
- [ ] `backend/src/workers/reconcileWorkerV3.ts` — `hasMatchingPrediction()` line ~633-690
- [ ] `backend/src/workers/__tests__/` — kiểm tra tests hiện tại

**Test file:** `backend/src/workers/__tests__/reconcilePredictionValidation.test.ts` (new)

```typescript
describe('ReconcileWorkerV3 — prediction validation', () => {
  describe('hasMatchingPrediction', () => {
    it('reject prediction > 1h old (previous cycle)', () => {
      // Prediction từ 17h trước → không được dùng
    });

    it('reject prediction đã được sử dụng (status=FILLED/ENTRY_PLACED)', () => {
      // Prediction đã có position → không dùng lại
    });

    it('accept prediction < 5min old (mid-entry grace)', () => {
      // Prediction mới tạo (< 5 min) → cho phép
    });

    it('reject prediction có entry price khác exchange position', () => {
      // Entry price prediction ≠ exchange entry price → reject
    });
  });
});
```

**Run:** `cd backend && npx jest src/workers/__tests__/reconcilePredictionValidation.test.ts`
**Expected:** FAIL → sang Task 2.2

### Task 2.2: Fix prediction validation (GREEN)

**Prerequisites — Đọc docs liên quan:**
- [ ] Task 2.1 completion
- [ ] `backend/src/workers/reconcileWorkerV3.ts` — `hasMatchingPrediction()`

**Files to implement:**
- `backend/src/workers/reconcileWorkerV3.ts` — tighten `hasMatchingPrediction()`

**Fix:**
1. Thu hẹp window từ 24h → **1h** (thay `24 * 60 * 60 * 1000` → `60 * 60 * 1000`)
2. Filter `status = 'PENDING'` (không dùng prediction đã FILLED/ENTRY_PLACED)
3. Grace window 5 min vẫn giữ cho mid-entry protection

```typescript
// TRƯỚC (SAI):
const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
const result = await db.execute(
    `SELECT id, symbol, direction, status, created_at FROM predictions WHERE created_at >= '${cutoff}' AND direction = '${exPos.side}'`,
);

// SAU (ĐÚNG):
const cutoff = new Date(Date.now() - 60 * 60 * 1000).toISOString();
const result = await db.execute(
    `SELECT id, symbol, direction, status, created_at FROM predictions WHERE created_at >= '${cutoff}' AND direction = '${exPos.side}' AND status = 'PENDING'`,
);
```

**Run:** `cd backend && npx jest src/workers/__tests__/reconcilePredictionValidation.test.ts`
**Expected:** ALL PASS

### Task 2.3: Verify Deploy

```sql
-- Check: reconcile không tạo position từ prediction cũ
SELECT p.id, p.direction, p.status, p.created_at, age(p.created_at)
FROM predictions p
WHERE p.direction IN ('LONG', 'SHORT')
AND p.status = 'PENDING'
AND p.created_at < NOW() - INTERVAL '1 hour'
ORDER BY p.created_at DESC
LIMIT 10;
-- Expected: không có prediction PENDING cũ hơn 1h
```

---

## Phase 3: Exit Cooldown Enforcement

**Goal:** Reconcile check exit cooldown trước khi tạo position mới
**Expected impact:** Không thể vào lệnh mới (bất kỳ direction nào) ngay sau exit
**Risk:** MEDIUM

### Task 3.1: Viết unit test (RED)

**Prerequisites — Đọc docs liên quan:**
- [ ] `backend/src/workers/reconcileWorkerV3.ts` — `handleMissingInDB()` line ~692+
- [ ] `backend/src/position/exitCooldowns.ts` — `isOnExitCooldown()`
- [ ] `backend/src/config/score-config.json` — exitThresholds section

**Test file:** `backend/src/workers/__tests__/reconcileCooldownCheck.test.ts` (new)

```typescript
describe('ReconcileWorkerV3 — exit cooldown check', () => {
  it('block position creation if symbol on exit cooldown', () => {
    // Symbol vừa exit 30s trước → reconcile không được tạo position mới
  });

  it('allow position creation after cooldown expired', () => {
    // Symbol exit 2h trước → cooldown hết → cho phép
  });
});
```

**Run:** `cd backend && npx jest src/workers/__tests__/reconcileCooldownCheck.test.ts`
**Expected:** FAIL → sang Task 3.2

### Task 3.2: Add cooldown check to reconcile (GREEN)

**Prerequisites — Đọc docs liên quan:**
- [ ] Task 3.1 completion
- [ ] `backend/src/workers/reconcileWorkerV3.ts` — `handleMissingInDB()`
- [ ] `backend/src/position/exitCooldowns.ts` — `isOnExitCooldown()`

**Files to implement:**
- `backend/src/workers/reconcileWorkerV3.ts` — thêm cooldown check trong `handleMissingInDB()`

```typescript
import { isOnExitCooldown } from '../position/exitCooldowns';

// Trong handleMissingInDB(), trước khi create position:
if (isOnExitCooldown(normalizedSymbol)) {
    logWarn(`[ReconcileWorkerV3] ${exPos.symbol}: On exit cooldown — skipping recovery`);
    return; // Skip recovery — exit cooldown block
}
```

**Run:** `cd backend && npx jest src/workers/__tests__/reconcileCooldownCheck.test.ts`
**Expected:** ALL PASS

### Task 3.3: Verify Deploy

```bash
# Log check: reconcile bị block bởi cooldown
grep "On exit cooldown" backend/logs/pm2-out.log | tail -3
# Expected: xuất hiện khi symbol vừa exit và reconcile cố tạo position
```

---

## Plan-Level Checklist

**Code Quality:**
- [ ] TypeScript strict: naming conventions, error handling, no `any`
- [ ] No duplicate logic — reuse existing utilities
- [ ] Thread safety: no race conditions in async flows

**Tests:**
- [ ] Unit tests written (RED → GREEN) cho cả 3 phases
- [ ] All tests pass: X/X
- [ ] Edge cases covered: empty, undefined, boundary values

**Build:**
- [ ] TypeScript compile: `npx tsc --noEmit` → 0 errors
- [ ] Full build: `npm run compile` → 0 errors

**Code Review:**
- [ ] `@code-reviewer` agent review complete
- [ ] No config regressions (Zod schema validates)
- [ ] Rollback plan documented

**Deploy Verification:**
- [ ] Backend restart clean
- [ ] Health check: `curl localhost:3101/health` → OK
- [ ] Log check: expected patterns present, no unexpected errors
- [ ] SQL verification: queries return expected results

---

## Deployment Order

| Step | Phase | Tasks | Risk | Rollback |
|------|-------|-------|------|----------|
| 1 | Phase 1 | 1.1-1.3 | MEDIUM | Revert slGuardianV3.ts |
| 2 | Phase 3 | 3.1-3.3 | MEDIUM | Revert reconcileWorkerV3.ts |
| 3 | Phase 2 | 2.1-2.3 | HIGH | Revert reconcileWorkerV3.ts |

---

## Success Criteria

| Metric | Current | Target |
|--------|---------|--------|
| SL cancel logic | Cancel SL đúng, giữ SL sai | Giữ SL tight, cancel SL xa |
| Reconcile prediction window | 24h | **1h** |
| Reconcile prediction status | ALL | **PENDING only** |
| Exit cooldown on reconcile | ❌ Không check | **Check + block** |
| Unit tests | 0 | **X/X pass** |
| Plan checklist | 0/X | **X/X complete** |

---

## Related Docs

| Doc | Purpose |
|-----|---------|
| `docs/architecture/workflows/reconciliation.md` | Reconcile spec |
| `backend/src/execution/slGuardianV3.ts` | SL guardian logic |
| `backend/src/workers/reconcileWorkerV3.ts` | Reconcile worker |
| `backend/src/position/exitCooldowns.ts` | Exit cooldown system |
| `backend/config/score-config.json` → exitThresholds | Cooldown config |
