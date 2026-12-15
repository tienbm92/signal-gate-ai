# Fix 6 Critical Issues — Post-Deploy Investigation

> **Created:** 2026-05-24
> **Author:** @lisa
> **Status:** In Progress
> **Context:** WR 12.5% sau 3h deploy Dynamic Risk Engine — 6 issues found

---

## Problem Statement

Sau deploy Dynamic Risk Engine (14:38), 32 trades trong 3h với WR 12.5%, PnL -$10.52.
Root cause: Entry threshold quá thấp (25), SL Guardian failed, RecoveryMode retry loop, cooldown quá ngắn, drawdown exit delayed, entry zone buffer quá rộng.

---

## Checklist Rules — 2 Loại

### Loại 1: Per-Task Prerequisites — "Đọc docs liên quan"

**MỖI task PHẢI có section này.** Không được code khi chưa đọc.

```markdown
### Task N.X: [Task Name]

**Prerequisites — Đọc docs liên quan:**
- [ ] `docs/plans/[research].md` — Section X (topic)
- [ ] `backend/src/[path].ts` — function/class cần sửa
- [ ] `backend/src/config/[file].json` — config section (nếu có)
- [ ] `backend/src/__tests__/[existing].test.ts` — tests hiện tại (nếu extend)
```

Tick `[x]` sau khi đọc xong. Không code khi còn `[ ]`.

### Loại 2: Plan-Level Checklist — Verification (1 checklist cho CẢ plan)

**Đặt ở cuối plan, sau TẤT CẢ phases.** Tick sau khi hoàn tất từng mục.

```markdown
## Plan-Level Checklist

**Code Quality:**
- [ ] TypeScript strict: naming conventions, error handling, no `any`
- [ ] No duplicate logic — reuse existing utilities
- [ ] Thread safety: no race conditions in async flows

**Tests:**
- [ ] Unit tests written (RED → GREEN)
- [ ] All tests pass: X/X
- [ ] Edge cases covered: empty, undefined, boundary values
- [ ] Integration tests (if applicable)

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
- [ ] SQL verification (if DB changes): queries return expected results
```

---

## Phase P0: Fix Hybrid Gate Threshold (CRITICAL)

**Goal:** Tăng entry threshold để stop low-quality entries (score 25-36 đang PASS).
**Expected impact:** WR tăng từ 12.5% → 35%+
**Risk:** LOW — config change, rollback dễ

### Task P0.1: Increase weightedEntryThreshold (35 → 50)

**Prerequisites — Đọc docs liên quan:**
- [ ] `backend/src/config/entryConfig.ts` — weightedEntryThreshold config
- [ ] `backend/src/workers/entryWorker.ts` — runTier1CodeFilter (line 508-560)
- [ ] `backend/src/config/entryThresholdResolver.ts` — score-driven adjustments

**Change:**
```typescript
// entryConfig.ts line 41
weightedEntryThreshold: 50,  // was 35 (giảm từ 45 → 35)
```

**Impact analysis:**
- AGTUSDT score=36 → 36 < 50 → FAIL ✅ (stop re-entry)
- Score 50+ mới PASS — cần ít nhất 2 strong signals

### Task P0.2: Add ThresholdAgent result as floor for Tier1

**Prerequisites — Đọc docs liên quan:**
- [ ] `backend/src/agents/thresholdAgent.ts` — calculateThreshold logic
- [ ] `backend/src/workers/entryWorker.ts` — runTier1CodeFilter, calculateDynamicThreshold
- [ ] `backend/src/config/entryConfig.ts` — EntryConfig interface

**Problem:** ThresholdAgent tính ra threshold=45 (sideways) nhưng Hybrid Gate KHÔNG dùng — chỉ log ra console.

**Change:** In `runTier1CodeFilter`, use ThresholdAgent result as a minimum floor:

```typescript
// After computing requiredScore via adjustments:
const thresholdAgentResult = await this.calculateThresholdAgentThreshold(prediction);
if (thresholdAgentResult && thresholdAgentResult.threshold > requiredScore) {
  requiredScore = thresholdAgentResult.threshold;
  logInfo(`[Tier1] ${prediction.symbol}: ThresholdAgent floor ${thresholdAgentResult.threshold} > calculated ${requiredScore - thresholdResult.adjustment} → using ${requiredScore}`);
}
```

### Task P0.3: Verify Deploy

```bash
# After deploy, check that low-score predictions are rejected
grep "Tier1.*FAIL\|AGTUSDT.*Hybrid Gate" backend/logs/backend.log | tail -5
# Expected: AGTUSDT score=36 → FAIL
```

---

## Phase P1: Fix Exit Cooldown Duration (HIGH)

**Goal:** Tăng cooldown từ 15min → 60min, add loss-streak entry block.
**Expected impact:** AGTUSDT giảm từ 11 trades → 3-4 trades trong 3h
**Risk:** LOW — cooldown change, rollback dễ

### Task P1.1: Increase Cooldown Durations

**Prerequisites — Đọc docs liên quan:**
- [ ] `backend/src/position/exitCooldowns.ts` — cooldown constants
- [ ] `backend/src/workers/entryWorker.ts` — isOnExitCooldown usage
- [ ] `backend/src/db/repositories/cooldownRepository.ts` — DB persistence

**Change:**
```typescript
// exitCooldowns.ts
const DEFAULT_COOLDOWN_MS = 60 * 60 * 1000;     // was 15 minutes → 60 minutes
const SL_EXIT_COOLDOWN_MS = 60 * 60 * 1000;     // was 30 minutes → 60 minutes
const EMERGENCY_SL_COOLDOWN_MS = 120 * 60 * 1000; // was 60 minutes → 120 minutes
```

**Add new cooldown type for loss streaks:**
```typescript
const LOSS_STREAK_COOLDOWN_MS = 120 * 60 * 1000; // 2 hours
```

### Task P1.2: Loss Streak Entry Block

**Prerequisites — Đọc docs liên quan:**
- [ ] `backend/src/dataFilter/symbolCooldown.ts` — SymbolCooldownRegistry
- [ ] `backend/src/workers/entryWorker.ts` — cooldownRegistry.getMinScoreAdjustment
- [ ] `backend/src/workers/scannerWorkerV3.ts` — scanner cooldown check

**Change:** Add entry block (not just score boost) after ≥3 losses in 2h:

```typescript
// In symbolCooldown.ts
isInLossStreakBlock(symbol: string): boolean {
  const record = this.records.get(symbol);
  if (!record) return false;
  // Block entry if ≥3 losses in last 2 hours
  return record.lossStreak >= 3 && record.lastLossAge < 2 * 60 * 60 * 1000;
}
```

Apply in `entryWorker.ts` before triggerEntry:
```typescript
if (this.cooldownRegistry?.isInLossStreakBlock(prediction.symbol)) {
  logInfo(`[EntryWorker] ${prediction.symbol}: Loss streak block (≥3 losses in 2h) — skipping`);
  return;
}
```

### Task P1.3: Verify Deploy

```bash
# After deploy, check cooldown durations
grep "cooldown.*until\|Loss streak block" backend/logs/backend.log | tail -5
# Expected: cooldown until timestamps ~60min in future
```

---

## Phase P2: Fix SL Guardian Naked Position (CRITICAL)

**Goal:** Detect và auto-replace SL order khi missing trên exchange.
**Expected impact:** Zero naked positions
**Risk:** MEDIUM — thêm order placement logic, cần test kỹ

### Task P2.1: Add Periodic SL Verification

**Prerequisites — Đọc docs liên quan:**
- [ ] `backend/src/execution/slGuardianV3.ts` — checkStopLosses, NAKED POSITION detection
- [ ] `backend/src/position/exitManagerV3.ts` — SL order placement
- [ ] `backend/src/workers/positionWorkerV3.ts` — position cycle, SL check trigger
- [ ] `backend/src/adapters/types.ts` — ExchangeAdapter SL order methods

**Change:** Add SL verification cycle in PositionWorkerV3:

```typescript
// Every position cycle, verify SL exists on exchange
private async verifyStopLossOnExchange(position: PositionData): Promise<void> {
  const hasSL = await this.adapter.checkStopLossOrder(position.symbol, position.side);
  if (!hasSL && position.state !== 'CLOSED') {
    logWarn(`[PositionWorker] SL MISSING on exchange: ${position.symbol} — recreating...`);
    await this.slGuardian.recreateStopLoss(position);
  }
}
```

### Task P2.2: Auto-Replace Missing SL Order

**Prerequisites — Đọc docs liên quan:**
- [ ] `backend/src/execution/slGuardianV3.ts` — placeStopLoss method
- [ ] `backend/src/position/exitManagerV3.ts` — SL order creation flow
- [ ] `backend/src/adapters/types.ts` — ExchangeAdapter createStopLoss method

**Change:** In `slGuardianV3.ts`, add `recreateStopLoss` method:

```typescript
async recreateStopLoss(position: PositionData): Promise<boolean> {
  try {
    const slPrice = position.stopLoss ?? position.entry * (position.side === 'LONG' ? 0.95 : 1.05);
    await this.adapter.createStopLossOrder(position.symbol, position.side, slPrice, position.size);
    logInfo(`[SLGuardianV3] SL recreated for ${position.symbol} @ ${slPrice}`);
    return true;
  } catch (err) {
    logError(`[SLGuardianV3] Failed to recreate SL for ${position.symbol}`, err);
    return false;
  }
}
```

### Task P2.3: Write Unit Tests (RED)

**Prerequisites — Đọc docs liên quan:**
- [ ] `backend/src/execution/__tests__/slGuardian.test.ts` — existing SL tests
- [ ] `backend/src/position/__tests__/` — existing position tests

**Test file:** `backend/src/execution/__tests__/slVerification.test.ts`

```typescript
describe('SL Verification', () => {
  it('should detect missing SL on exchange', () => {
    // Given: position with SL in DB, no SL on exchange
    // When: verifyStopLossOnExchange called
    // Then: recreateStopLoss called
  });

  it('should NOT recreate SL for closed position', () => {
    // Given: position state = CLOSED
    // When: verifyStopLossOnExchange called
    // Then: recreateStopLoss NOT called
  });
});
```

### Task P2.4: Verify Deploy

```bash
# After deploy, check for SL recreation events
grep "SL MISSING\|SL recreated" backend/logs/backend.log | tail -5
# Expected: No NAKED POSITION warnings, SL recreated when needed
```

---

## Phase P3: Fix RecoveryMode Retry Loop (HIGH)

**Goal:** Stop retry loop when ReduceOnly rejected. Check position status first.
**Expected impact:** Reduce loss from -12.58% → -8% max
**Risk:** MEDIUM — exit logic change

### Task P3.1: Check Position Status Before Retry

**Prerequisites — Đọc docs liên quan:**
- [ ] `backend/src/position/exitManagerV3.ts` — RecoveryMode logic
- [ ] `backend/src/execution/slGuardianV3.ts` — reduceOnly error handling
- [ ] `backend/src/adapters/types.ts` — ExchangeAdapter getPosition method

**Change:** Before retry, check if position still exists on exchange:

```typescript
// In RecoveryMode retry loop
async function retryEmergencyClose(position: PositionData, maxRetries: number = 3): Promise<boolean> {
  for (let i = 0; i < maxRetries; i++) {
    // Check if position still exists on exchange
    const exchangePosition = await adapter.getPosition(position.symbol);
    if (!exchangePosition || exchangePosition.size === 0) {
      logInfo(`[RecoveryMode] ${position.symbol}: Position already closed on exchange — marking DB CLOSED`);
      await positionRepo.markClosed(position.id, 'ALREADY_CLOSED_ON_EXCHANGE');
      return true;
    }
    
    // ... retry close logic
    
    await sleep(Math.pow(2, i) * 5000); // Exponential backoff: 5s, 10s, 20s
  }
  return false;
}
```

### Task P3.2: Add Max Retry with Backoff

**Prerequisites — Đọc docs liên quan:**
- [ ] `backend/src/position/exitManagerV3.ts` — current retry logic (if any)
- [ ] `backend/src/execution/slGuardianV3.ts` — error handling patterns

**Change:** Add max 3 retries with exponential backoff. After 3 failures, mark as emergency and alert.

### Task P3.3: Verify Deploy

```bash
# After deploy, check for retry loop patterns
grep "RecoveryMode.*retry\|ALREADY_CLOSED_ON_EXCHANGE" backend/logs/backend.log | tail -5
# Expected: No more than 3 retries per position
```

---

## Phase P4: Fix Drawdown Exit Delay (MEDIUM)

**Goal:** Exit immediately when DD > 2x threshold, bypass age guard.
**Expected impact:** Reduce avg loss from -7.36% → -4% max
**Risk:** LOW — threshold change

### Task P4.1: Add High DD Ratio Bypass

**Prerequisites — Đọc docs liên quan:**
- [ ] `backend/src/position/exitManagerV3.ts` — executeDrawdownExit
- [ ] `backend/src/config/protectiveConfig.ts` — drawdown config
- [ ] `backend/src/workers/positionWorkerV3.ts` — drawdown trigger logic

**Change:** If DD > 2x threshold, bypass positionAgeGuard:

```typescript
// In executeDrawdownExit
const ddRatio = drawdownPct / threshold;
if (ddRatio > 2.0) {
  logWarn(`[ExitManagerV3] ${symbol}: DD ratio ${ddRatio.toFixed(1)}x > 2.0 — bypassing age guard, exit immediately`);
  return this.forceClose(position, 'CRITICAL_DRAWDOWN');
}
```

### Task P4.2: Verify Deploy

```bash
# After deploy, check for DD ratio bypass
grep "DD ratio.*bypassing\|CRITICAL_DRAWDOWN" backend/logs/backend.log | tail -5
# Expected: Exits triggered earlier for high DD ratios
```

---

## Phase P5: Configurable Entry Zone Buffer (LOW)

**Goal:** Tighten entry zone buffer from 0.5% → 0.2% in sideways market.
**Expected impact:** Fewer false entries, better entry timing
**Risk:** LOW — config change

### Task P5.1: Make Buffer Configurable

**Prerequisites — Đọc docs liên quan:**
- [ ] `backend/src/config/score-config.json` — entry section
- [ ] `backend/src/workers/entryWorker.ts` — entry zone check logic

**Change:** Add configurable buffer in score-config.json:

```json
"entry": {
  "tier3": {
    "entry_zone_tolerance_pct": 0.2,
    "_comment": "Tightened from 0.5% → 0.2% for sideways market entries"
  }
}
```

### Task P5.2: Verify Deploy

```bash
# After deploy, check entry zone behavior
grep "Price NEAR entry zone\|Price IN entry zone" backend/logs/backend.log | tail -5
# Expected: Fewer NEAR entries, more IN entries
```

---

## Deployment Order

| Step | Phase | Risk | Rollback |
|------|-------|------|----------|
| 1 | P0: Hybrid Gate threshold | LOW | Revert config |
| 2 | P1: Exit cooldown | LOW | Revert config |
| 3 | P5: Entry zone buffer | LOW | Revert config |
| 4 | P4: Drawdown exit bypass | MEDIUM | Revert code |
| 5 | P3: RecoveryMode retry fix | MEDIUM | Revert code |
| 6 | P2: SL verification | MEDIUM | Revert code |

**Deploy window:** Ngay — market đang sideways, volume thấp

---

## Success Criteria

| Metric | Current | Target |
|--------|---------|--------|
| Win Rate | 12.5% | 35%+ |
| Trades/hour | 10 | 3-4 |
| Max loss per trade | -12.58% | -5% |
| Naked positions | 1 | 0 |
| Plan checklist | 0/26 | **26/26 complete** |

---

## Plan-Level Checklist

**Code Quality:**
- [ ] TypeScript strict: naming conventions, error handling, no `any`
- [ ] No duplicate logic — reuse existing utilities
- [ ] Thread safety: no race conditions in async flows

**Tests:**
- [ ] Unit tests written (RED → GREEN)
- [ ] All tests pass: [X]/[X]
- [ ] Edge cases covered: empty, undefined, boundary values
- [ ] Integration tests (if applicable)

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
- [ ] SQL verification (if DB changes): queries return expected results

---

## Related Docs

| Doc | Purpose |
|-----|---------|
| `docs/plans/wr-improvement-phase3-research.md` | Original research data |
| `backend/src/config/entryConfig.ts` | Entry threshold config |
| `backend/src/position/exitCooldowns.ts` | Cooldown durations |
| `backend/src/execution/slGuardianV3.ts` | SL Guardian logic |
| `backend/src/position/exitManagerV3.ts` | RecoveryMode + drawdown exit |
| `backend/src/dataFilter/symbolCooldown.ts` | Symbol cooldown registry |
