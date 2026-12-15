# Winrate Improvement Phase 3 — Implementation Plan

> **Created:** 2026-05-22
> **Author:** @lisa
> **Status:** DRAFT — Pending approval
> **Research doc:** `docs/plans/wr-improvement-phase3-research.md`

---

## Problem Statement

Win rate 39.5% trong 31h post-deploy (114 trades, avg PnL +0.52%). Root cause từ research:

1. **Entry system không phân biệt winners/losers** — leverage (4.3-4.5) và gate score (8.46-8.56) giống nhau cho cả 3 classes (STRONG/WEAK/DEAD)
2. **63% losing trades đạt profit trước** (peak +4.63% → exit -4.12%) — exit system không protect profit
3. **5 symbols consume 70% losses** (BSB, PLAY, EDEN, CGPT, UBU) với WR < 25%
4. **Night trading WR 17.6%** vs Morning 57.1%

---

## ⚠️ RULE: Mỗi Phase BẮT ĐẦU bằng việc đọc docs liên quan

Không code khi chưa đọc và hiểu spec. Check off `[ ]` → `[x]` sau khi đọc.

---

## TDD Flow — Áp dụng cho MỖI Phase

Mỗi Phase tuân theo **RED → GREEN → REFACTOR**:

```
Step N.X: Viết unit tests → RED (test fail vì code chưa có)
Step N.Y: Viết implementation code → GREEN (test pass)
Step N.Z: Code Review → REFACTOR (nếu cần)
Step N.W: Run tests lần cuối → confirm pass
```

---

## Phase 0: Symbol Blacklist + Time Gating

**Goal:** Loại bỏ symbols tệ nhất, giảm scan frequency giờ xấu.
**Expected impact:** +15-20% WR, giảm 50% bad trades.
**Risk:** LOW — config-only change, rollback bằng remove symbols.

### Prerequisites — Đọc docs

- [ ] `docs/plans/wr-improvement-phase3-research.md` — Section 1.2 (symbol performance), 1.3 (time-of-day)
- [ ] `docs/plans/dynamic-system-overview.md` — Scanner architecture
- [ ] `backend/src/dataFilter/scanner.ts` — SymbolFilter class, `getEligibleSymbols()` method
- [ ] `backend/src/workers/scannerWorkerV3.ts` — scan cycle, interval config
- [ ] `backend/src/config/my-settings.yaml` — current symbol filter config
- [ ] `backend/src/config/score-config.json` — config structure, Zod schema

### Task 0.1: Write Unit Tests (RED)

**Prerequisites — Đọc docs trước khi viết test:**
- [ ] `docs/plans/wr-improvement-phase3-research.md` — Section 1.2 (blacklist criteria), 1.3 (time intervals)
- [ ] `docs/plans/plan-template.md` — Test task structure

**Test file:** `backend/src/dataFilter/__tests__/symbolFilter.test.ts` (new)

```typescript
describe('Symbol Blacklist', () => {
  it('should filter out blacklisted symbols from scan list', () => {
    // Given: scanner có 10 symbols, trong đó có BSBUSDT, PLAYUSDT
    // When: getEligibleSymbols() gọi với blacklist config
    // Then: kết quả KHÔNG có BSBUSDT, PLAYUSDT
  });

  it('should log filtered symbols count', () => {
    // Then: log contains "Blacklist filtered N symbols"
  });

  it('should not filter symbols not in blacklist', () => {
    // Given: LITUSDT, ALTUSDT không có trong blacklist
    // Then: vẫn xuất hiện trong scan list
  });

  it('should handle empty blacklist gracefully', () => {
    // Given: blacklist = []
    // Then: all symbols pass through
  });
});

describe('Time-based Scan Frequency', () => {
  it('should use 30min interval during night hours (21h-6h VN)', () => {
    // Given: current time = 23:00 VN
    // Then: scanIntervalMs = 1800000
  });

  it('should use 10min interval during morning hours (6h-14h VN)', () => {
    // Given: current time = 08:00 VN
    // Then: scanIntervalMs = 600000
  });

  it('should use 15min interval during afternoon hours (14h-21h VN)', () => {
    // Given: current time = 16:00 VN
    // Then: scanIntervalMs = 900000
  });
});

describe('EntryWorker Blacklist Check', () => {
  it('should skip entry for blacklisted symbol', () => {
    // Given: BSBUSDT in blacklist, prediction for BSBUSDT pending
    // When: EntryWorker checks before triggerEntry
    // Then: entry skipped, log shows "blacklisted"
  });
});
```

**Run:** `cd backend && npx vitest run src/dataFilter/__tests__/symbolFilter.test.ts`
**Expected:** **ALL FAIL** (RED) — code chưa có.
**Confirm:** 0/N tests pass → đúng, chuyển sang Task 0.2.

### Task 0.2: Write Implementation Code (GREEN)

**Prerequisites — Đọc docs trước khi code:**
- [ ] Task 0.1 completion — tests đã viết và confirm fail
- [ ] `backend/src/config/score-config.json` — cấu trúc hiện tại, JSON path để thêm section mới
- [ ] `backend/src/config/scoreConfigLoader.ts` — cách config được load + cache, Zod schema validation
- [ ] `backend/src/dataFilter/scanner.ts` — SymbolFilter class, `getEligibleSymbols()` method
- [ ] `backend/src/workers/scannerWorkerV3.ts` — scan cycle loop, `scanIntervalMs` config
- [ ] `backend/src/workers/entryWorker.ts` — `triggerEntry()` method

**Files to implement:**
- `backend/src/config/score-config.json` — thêm `symbolFilter.blacklist` + `timeFilter`
- `backend/src/dataFilter/scanner.ts` — filter blacklist symbols
- `backend/src/workers/scannerWorkerV3.ts` — time-based scan interval
- `backend/src/workers/entryWorker.ts` — blacklist check trước entry

**Implementation details:**
```json
// score-config.json
{
  "symbolFilter": {
    "blacklist": ["BSBUSDT", "PLAYUSDT", "EDENUSDT", "CGPTUSDT", "UBUSDT"],
    "whitelist": {
      "morning": ["LITUSDT", "ALTUSDT", "SKYAIUSDT", "ESPORTSUSDT", "LABUSDT"]
    }
  },
  "timeFilter": {
    "night":    { "hours": [21,22,23,0,1,2,3,4,5], "scanIntervalMs": 1800000 },
    "morning":  { "hours": [6,7,8,9,10,11,12,13],   "scanIntervalMs": 600000 },
    "afternoon":{ "hours": [14,15,16,17,18,19,20],  "scanIntervalMs": 900000 }
  }
}
```

**Run:** `cd backend && npx vitest run src/dataFilter/__tests__/symbolFilter.test.ts`
**Expected:** **ALL PASS** (GREEN) — N/N tests pass.

### Task 0.3: Code Review — Phase 0 (REFACTOR)

**Reviewer:** `@code-reviewer` agent hoặc manual review
**Scope:** All Phase 0 files changed

**Checklist:**
- [ ] Config changes valid (JSON syntax, Zod schema validation)
- [ ] Scanner filter không bỏ sót symbols quan trọng (whitelist đủ)
- [ ] Time zone handling đúng (VN timezone, UTC+7)
- [ ] EntryWorker blacklist check là defense-in-depth, không duplicate logic
- [ ] Unit tests cover: trigger + no-trigger + edge cases (empty blacklist)
- [ ] TypeScript compile sạch: `npm run compile` → no errors
- [ ] Rollback plan documented (remove from config → restart)

### Task 0.4: Final Verification

```sql
-- After deploy, verify no new positions from blacklisted symbols
SELECT symbol, COUNT(*) FROM positions 
WHERE created_at::timestamptz >= NOW() - INTERVAL '1 hour'
  AND symbol IN ('BSBUSDT', 'PLAYUSDT', 'EDENUSDT', 'CGPTUSDT', 'UBUSDT');
-- Expected: 0 rows
```

---

## Phase 1: Emergency SL Threshold Adjustment

**Goal:** Tăng emergency SL từ -4/-6/-8% → -8/-12/-15%, cho trade breathing room.
**Expected impact:** Giảm 26 emergency exits → ~10, save ~150% PnL.
**Risk:** LOW — config-only change, rollback bằng revert values.

### Prerequisites — Đọc docs

- [ ] `docs/plans/wr-improvement-phase3-research.md` — Section 1.6 (exit damage), 2.1 (core problem)
- [ ] `docs/plans/score-driven-exits.md` — Current exit threshold design, Phase 1 config
- [ ] `backend/src/config/exitThresholdResolver.ts` — `getExitThresholds()`, tier logic, defaults
- [ ] `backend/src/config/score-config.json` — `dynamicAdjustments.exitThresholds` section
- [ ] `backend/src/execution/slGuardianV3.ts` — `getEmergencyThreshold()`, emergency SL logic
- [ ] `backend/src/position/exitManagerV3.ts` — `executeDrawdownExit()`, emergency override
- [ ] `backend/src/config/scoreConfigLoader.ts` — config loading + caching

### Task 1.1: Write Unit Tests (RED)

**Prerequisites — Đọc docs trước khi viết test:**
- [ ] `docs/plans/wr-improvement-phase3-research.md` — Section 1.6 (exit damage analysis)
- [ ] `docs/plans/score-driven-exits.md` — Exit Threshold Matrix table
- [ ] Task 1.1 completion — tests sẽ fail vì config chưa update

**Test file:** `backend/src/config/__tests__/exitThresholdResolver.test.ts` (extend existing)

```typescript
describe('Emergency SL Thresholds — Phase 3 values', () => {
  it('should return -15% emergency SL for high score (score >= 7)', () => {
    const thresholds = getExitThresholds(8);
    expect(thresholds.emergencySlPct).toBe(-15);
  });

  it('should return -12% emergency SL for mid score (score 5-6.9)', () => {
    const thresholds = getExitThresholds(6);
    expect(thresholds.emergencySlPct).toBe(-12);
  });

  it('should return -8% emergency SL for low score (score < 5)', () => {
    const thresholds = getExitThresholds(3);
    expect(thresholds.emergencySlPct).toBe(-8);
  });

  it('should return mid tier when gateScore is undefined', () => {
    const thresholds = getExitThresholds(undefined);
    expect(thresholds.emergencySlPct).toBe(-12);
  });

  it('emergency override should trigger at PnL <= -22.5% for high tier (1.5x)', () => {
    expect(shouldEmergencyOverride(-23, 9, 10)).toBe(true);
  });

  it('emergency override should NOT trigger at PnL = -14% for high tier', () => {
    expect(shouldEmergencyOverride(-14, 9, 10)).toBe(false);
  });
});
```

**Run:** `cd backend && npx vitest run src/config/__tests__/exitThresholdResolver.test.ts`
**Expected:** **ALL FAIL** (RED) — config values chưa thay đổi.
**Confirm:** tests fail → đúng, chuyển sang Task 1.2.

### Task 1.2: Write Implementation Code (GREEN)

**Prerequisites — Đọc docs trước khi code:**
- [ ] Task 1.1 completion — tests đã viết và confirm fail
- [ ] `backend/src/config/score-config.json` — `dynamicAdjustments.exitThresholds` section hiện tại
- [ ] `backend/src/config/exitThresholdResolver.ts` — `loadTiers()` function, cách đọc config
- [ ] `backend/src/position/exitManagerV3.ts` — `executeDrawdownExit()`, `shouldEmergencyOverride()`
- [ ] `backend/src/execution/slGuardianV3.ts` — `getEmergencyThreshold()`
- [ ] `backend/src/config/scoreConfigLoader.ts` — hot-reload mechanism

**Files to implement:**
- `backend/src/config/score-config.json` — update exitThresholds values
- No code changes needed if resolver correctly reads from config

```json
// score-config.json — current → new
"exitThresholds": {
  "high": { "emergencySlPct": -15, "drawdownExitPct": 10 },   // was -8, 8
  "mid":  { "emergencySlPct": -12, "drawdownExitPct": 8 },    // was -6, 5
  "low":  { "emergencySlPct": -8,  "drawdownExitPct": 5 }     // was -4, 3
}
```

**Run:** `cd backend && npx vitest run src/config/__tests__/exitThresholdResolver.test.ts`
**Expected:** **ALL PASS** (GREEN) — 6/6 tests pass.

### Task 1.3: Code Review — Phase 1 (REFACTOR)

**Reviewer:** `@code-reviewer` agent hoặc manual review
**Scope:** All Phase 1 files changed

**Checklist:**
- [ ] Config change (score-config.json) có valid JSON, Zod schema pass
- [ ] Emergency SL values (-15/-12/-8%) không quá loose (risk: big losses on dead trades)
- [ ] Emergency override (-20% hard limit) vẫn hoạt động
- [ ] Unit tests cover all 3 tiers + undefined case + emergency override
- [ ] TypeScript compile sạch: `npm run compile` → no errors
- [ ] Rollback plan documented (revert to -8/-6/-4%)

### Task 1.4: Final Verification

```bash
# Check logs after deploy for new threshold values
grep "emergencySlPct\|Emergency SL" backend/logs/backend.log | tail -5
# Expected: thresholds showing -15, -12, -8
```

---

## Phase 2: Profit Protection — Scale Out at Peak

**Goal:** Khi position đạt peak >= 10%, auto scale out 50% + move SL to breakeven.
**Expected impact:** Convert 43 "was profitable → turned loss" thành wins. WR tăng từ 39% → 50%+.
**Risk:** MEDIUM — code change, cần test kỹ trên testnet.

### Prerequisites — Đọc docs

- [ ] `docs/plans/wr-improvement-phase3-research.md` — Section 1.5 (loss analysis), 2.2 (the pattern)
- [ ] `docs/plans/score-driven-exits.md` — Scale Out trigger design, threshold matrix
- [ ] `backend/docs/enhanced-exit-system-plan.md` — Exit prioritization chain, Enhancement 5 (partial TP)
- [ ] `backend/src/workers/positionWorkerV3.ts` — thesis monitoring loop, `evaluatePositionStates()`
- [ ] `backend/src/position/exitManagerV3.ts` — `executeScaleOut()`, `executeDrawdownExit()`, partial close logic
- [ ] `backend/src/execution/slGuardianV3.ts` — `moveStopLoss()`, breakeven logic
- [ ] `backend/src/position/pnlTracker.ts` — `updatePnL()`, peak tracking (đã fix drawdown bug)

### Task 2.1: Write Unit Tests (RED)

**Prerequisites — Đọc docs trước khi viết test:**
- [ ] `docs/plans/wr-improvement-phase3-research.md` — Section 1.5 (loss analysis: 63% profitable→loss)
- [ ] `backend/docs/enhanced-exit-system-plan.md` — Enhancement 5 (partial TP)
- [ ] `backend/src/workers/positionWorkerV3.ts` — thesis monitoring loop
- [ ] `backend/src/position/exitManagerV3.ts` — `executeScaleOut()` method signature
- [ ] `backend/src/execution/slGuardianV3.ts` — existing breakeven logic

**Test file 1:** `backend/src/workers/__tests__/profitProtection.test.ts` (new)

```typescript
describe('Profit Protection', () => {
  it('should trigger scale out when peak PnL >= 10%', () => {
    // Given: position with peakPnl = 12%, profitProtected = false
    // When: evaluatePositionStates() called
    // Then: executeScaleOut called with 50% ratio
    // Then: moveToBreakEven called
    // Then: profitProtected set to true
  });

  it('should NOT trigger scale out when peak PnL < 10%', () => {
    // Given: position with peakPnl = 8%, profitProtected = false
    // Then: no scale out triggered
  });

  it('should NOT double-trigger (profitProtected flag)', () => {
    // Given: position with peakPnl = 15%, profitProtected = true
    // Then: no second scale out
  });

  it('should use score-driven thresholds (high=10%, mid=15%, low=8%)', () => {
    // Given: 3 positions with scores 9, 6, 3 and peak = 11%
    // Then: high (9) triggers ✓, mid (6) does NOT ✗, low (3) triggers ✓
  });
});
```

**Test file 2:** `backend/src/execution/__tests__/slGuardian-breakeven.test.ts` (new)

```typescript
describe('SLGuardian moveToBreakEven', () => {
  it('should move SL to entry price for LONG position', () => {
    // Given: LONG, entry=100, SL=95
    // When: moveToBreakEven called
    // Then: new SL = 100
  });

  it('should move SL to entry price for SHORT position', () => {
    // Given: SHORT, entry=100, SL=105
    // When: moveToBreakEven called
    // Then: new SL = 100
  });

  it('should cancel existing SL orders before placing new one', () => {
    // Given: 2 existing SL orders
    // When: moveToBreakEven called
    // Then: old cancelled, 1 new at breakeven
  });

  it('should handle missing position gracefully', () => {
    // Given: positionId not found
    // Then: returns early, no error
  });
});
```

**Test file 3:** `backend/src/config/__tests__/profitProtectionThresholds.test.ts` (new)

```typescript
describe('Profit Protection Thresholds', () => {
  it('should return peakThreshold=10, scaleOutRatio=0.5 for high score', () => {
    const thresholds = getProfitProtectionThresholds(9);
    expect(thresholds.peakThreshold).toBe(10);
    expect(thresholds.scaleOutRatio).toBe(0.5);
  });

  it('should return peakThreshold=15, scaleOutRatio=0.3 for mid score', () => {
    const thresholds = getProfitProtectionThresholds(6);
    expect(thresholds.peakThreshold).toBe(15);
    expect(thresholds.scaleOutRatio).toBe(0.3);
  });

  it('should return peakThreshold=8, scaleOutRatio=0.7 for low score', () => {
    const thresholds = getProfitProtectionThresholds(3);
    expect(thresholds.peakThreshold).toBe(8);
    expect(thresholds.scaleOutRatio).toBe(0.7);
  });
});
```

**Run:** `cd backend && npx vitest run src/workers/__tests__/profitProtection.test.ts src/execution/__tests__/slGuardian-breakeven.test.ts src/config/__tests__/profitProtectionThresholds.test.ts`
**Expected:** **ALL FAIL** (RED) — code chưa có.
**Confirm:** 0/N tests pass → đúng, chuyển sang Task 2.2.

### Task 2.2: Write Implementation Code (GREEN)

**Prerequisites — Đọc docs trước khi code:**
- [ ] Task 2.1 completion — tests đã viết và confirm fail
- [ ] `backend/src/workers/positionWorkerV3.ts` — thesis monitoring loop (line ~1650-1750)
- [ ] `backend/src/position/exitManagerV3.ts` — `executeScaleOut()` method signature
- [ ] `backend/src/execution/slGuardianV3.ts` — `placeStopLoss()`, `cancelStopOrders()`
- [ ] `backend/src/db/repositories/positionRepository.ts` — `getById()` method
- [ ] `backend/src/db/schema/trading.ts` — position schema
- [ ] `backend/src/db/migrations/` — migration conventions
- [ ] `backend/src/config/exitThresholdResolver.ts` — pattern: `getExitThresholds(gateScore)`
- [ ] `backend/src/config/score-config.json` — thêm section `profitProtection`

**Files to implement:**
- `backend/src/workers/positionWorkerV3.ts` — profit protection logic trong thesis monitoring loop
- `backend/src/execution/slGuardianV3.ts` — `moveToBreakEven()` method
- `backend/src/db/migrations/01X-add-profit-protected.sql` — migration
- `backend/src/config/score-config.json` — `profitProtection` section

```typescript
// PositionWorkerV3.ts — trong thesis monitoring loop
if (newPeakPnl >= 10.0 && !position.profitProtected) {
  logInfo(`[ProfitProtection] ${position.symbol}: Peak ${newPeakPnl.toFixed(2)}% >= 10% — locking 50%`);
  await this.exitManager.executeScaleOut(position.id, position.symbol, thesis, 'Profit protection');
  await this.slGuardian.moveToBreakEven(position.id, position.symbol);
  position.profitProtected = true;
}
```

```json
// score-config.json
"profitProtection": {
  "high": { "peakThreshold": 10, "scaleOutRatio": 0.5 },
  "mid":  { "peakThreshold": 15, "scaleOutRatio": 0.3 },
  "low":  { "peakThreshold": 8,  "scaleOutRatio": 0.7 }
}
```

**Run:** `cd backend && npx vitest run src/workers/__tests__/profitProtection.test.ts src/execution/__tests__/slGuardian-breakeven.test.ts src/config/__tests__/profitProtectionThresholds.test.ts`
**Expected:** **ALL PASS** (GREEN) — 11/11 tests pass.

### Task 2.3: Code Review — Phase 2 (REFACTOR)

**Reviewer:** `@code-reviewer` agent hoặc manual review
**Scope:** All Phase 2 files changed

**Checklist:**
- [ ] Profit protection logic không conflict với existing thesis monitoring
- [ ] `moveToBreakEven` cancel old SL trước khi place mới (no duplicate orders)
- [ ] `profitProtected` flag persistent (migration added, not just in-memory)
- [ ] Score-driven thresholds correctly applied (high/mid/low)
- [ ] Partial close (50%) supported in `executeScaleOut`
- [ ] No race condition: profit protection → scale out → PnL update order
- [ ] Unit tests cover: trigger + no-trigger + double-trigger + score tiers + LONG/SHORT + missing pos
- [ ] TypeScript compile sạch: `npm run compile` → no errors
- [ ] Rollback plan documented

### Task 2.4: Final Verification

```sql
-- After deploy: verify profit protection
SELECT COUNT(*) FROM positions WHERE profit_protected = TRUE;
-- Should increase as positions reach peak >= 10%

SELECT 
  COUNT(*) as total,
  ROUND(100.0 * COUNT(CASE WHEN unrealized_pnl_pct > 0 THEN 1 END) / COUNT(*), 1) as wr
FROM positions WHERE profit_protected = TRUE AND state = 'CLOSED';
-- Expected: WR > 80%
```

---

## Phase 3: Integration Tests + Batch Run

**Goal:** Run TẤT CẢ tests từ Phase 0-2 cùng lúc, verify không có regression.

### Task 3.1: Run All Tests — Batch

```bash
cd backend && npx vitest run \
  src/dataFilter/__tests__/symbolFilter.test.ts \
  src/config/__tests__/exitThresholdResolver.test.ts \
  src/workers/__tests__/profitProtection.test.ts \
  src/execution/__tests__/slGuardian-breakeven.test.ts \
  src/config/__tests__/profitProtectionThresholds.test.ts
```

**Expected:** **17/17 tests pass**
**If fail:** Fix code → re-run → repeat until all pass

### Task 3.2: TypeScript Compile Check

```bash
cd backend && npm run compile
```

**Expected:** 0 errors

### Task 3.3: Final Code Review — Full Plan

**Reviewer:** `@code-reviewer` agent hoặc manual review
**Scope:** ALL files changed across Phase 0, 1, 2

**Checklist:**
- [ ] All config changes valid (JSON syntax, Zod schema)
- [ ] All logic correct (edge cases: empty, undefined, boundary)
- [ ] All unit tests pass (17/17)
- [ ] TypeScript compile sạch: `npm run compile` → no errors
- [ ] No duplicate order creation (SL Guardian, Scale Out)
- [ ] `profitProtected` flag persistent (migration)
- [ ] Score-driven thresholds applied in all 3 tiers
- [ ] No race conditions (profit protection → scale out → PnL update)
- [ ] Rollback plan documented for each phase
- [ ] Log messages sufficient for production debugging

---

## Deployment Order

| Step | Phase | Tasks | Flow | Risk | Rollback |
|------|-------|-------|------|------|----------|
| 1 | P0 | 0.1-0.4 | Tests → Code → Review | LOW | Remove blacklist symbols |
| 2 | P1 | 1.1-1.4 | Tests → Code → Review | LOW | Revert threshold values |
| 3 | P2 | 2.1-2.4 | Tests → Code → Review | MEDIUM | Remove profit protection code |
| 4 | P3 | 3.1-3.3 | Batch run + final review | LOW | Fix tests, re-run |

**Deploy window:** Off-peak hours (14h-18h VN) — tránh night trading khi WR thấp.

---

## Success Criteria

| Metric | Current | Target |
|--------|---------|--------|
| Win Rate | 39.5% | **50-55%** |
| Avg PnL | +0.52% | **+2-3%** |
| Emergency SL exits | 26, -254% damage | **<10, < -80% damage** |
| "Profitable → loss" trades | 43 (63% of losses) | **<15** |
| Unit tests | 0 | **17/17 pass** |
| Code reviews | 0 | **3/3 phases reviewed** |

---

## Related Docs

| Doc | Purpose |
|-----|---------|
| `docs/plans/wr-improvement-phase3-research.md` | Data analysis, root cause findings |
| `docs/plans/score-driven-exits.md` | Current exit system design |
| `docs/plans/winrate-improvement-phase2.md` | Previous fixes (breakeven SL, drawdown thresholds) |
| `backend/docs/enhanced-exit-system-plan.md` | Exit system architecture, Enhancement 5 (partial TP) |
| `docs/architecture/scoring-system/layer6-position-management.md` | Position management architecture |
| `docs/plans/plan-template.md` | Reusable plan template
