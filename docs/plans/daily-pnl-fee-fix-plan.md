# Implementation Plan — Daily PnL Fix + Fee Tracking + Production Readiness

> **Created:** 2026-06-08
> **Trigger:** Jonathan request — report daily PnL sai, cần con số tăng trưởng thật so với balance, đánh giá production readiness
> **Branch:** feature/v2-revamp

---

## Problem Statement

1. **Daily PnL báo cáo sai:** `controller.ts` tính `dailyPnlPct` bằng cách CỘNG DỒN `pnlPct` của từng trade — sai toán học vì mỗi trade có base margin khác nhau. Kết quả: daily PnL percentage vô nghĩa, không phản ánh balance growth thật.
2. **Fee tracking broken:** `binanceAdapter` hardcode `fee: 0`, exit paths không pass `exitFeeUsdt`, `net_pnl_usdt` = `pnl_usdt` (không trừ fee). Docs spec rõ: `net_pnl_usdt = pnl_usdt - total_fees_usdt` nhưng code không follow.
3. **Production readiness:** Chưa có user approval flow, cần đánh giá gaps trước khi go live.

**Evidence (DB thực tế, 120 trades từ deploy):**
- `SUM(pnl_usdt) = $7.79` nhưng `SUM(entry_fee + exit_fee) = $0.13` (nên ~$1.20)
- `net_pnl_usdt = pnl_usdt` cho tất cả trades — fees không được trừ
- Balance hiện tại: 71.056 USDT, không có historical snapshot để tính % tăng trưởng chính xác

---

## Phase 1: Fix Fee Tracking (P0 — CRITICAL)

**Goal:** Fee được ghi nhận đúng từ Binance API → net_pnl_usdt chính xác
**Expected impact:** net_pnl_usdt giảm ~$0.01/trade so với pnl_usdt, PnL report chính xác hơn
**Risk:** MEDIUM — thay đổi nhiều files, cần test kỹ để không break exit flow

### Task 1.1: Write Unit Tests — BinanceAdapter Fee Extraction (RED)

**Prerequisites — Đọc docs liên quan:**
- [x] `docs/database/index.md` — trades table: `entry_fee_usdt`, `exit_fee_usdt`, `total_fees_usdt`, `net_pnl_usdt` definitions (đã đọc — Section 2, lines 284-288)
- [ ] `docs/architecture/exchange/index.md` — Exchange adapter interface, order response format
- [x] `docs/adapters/types.md` — adapter return types (đã đọc — grep + read)
- [ ] `docs/standards/coding-conventions.md` — Section 3: Testing rules (Given/When/Then)

**Test file:** `backend/src/exchange/adapters/__tests__/binanceAdapter.fee.test.ts` (new)

```typescript
describe('BinanceAdapter Fee Extraction', () => {
  it('should extract USDT fee from order fills', () => {
    // Given: Order response with fills[0].commission = "0.0125", commissionAsset = "USDT"
    // When: normalizeOrderResult(response)
    // Then: feeUsdt === 0.0125
  });

  it('should convert BNB fee to USDT using order price', () => {
    // Given: fills[0].commission = "0.001", commissionAsset = "BNB", avgPrice = "60000"
    // When: normalizeOrderResult(response)
    // Then: feeUsdt ≈ 60.0 (0.001 * 60000)
  });

  it('should return 0 fee when no fills available', () => {
    // Given: Order response with no fills array
    // When: normalizeOrderResult(response)
    // Then: feeUsdt === 0
  });
});
```

**Run:** `cd backend && npx jest src/exchange/adapters/__tests__/binanceAdapter.fee.test.ts`
**Expected:** **ALL FAIL** (RED) — code extract fee chưa có.
**Confirm:** 0/3 tests pass → đúng, chuyển sang Task 1.2.

### Task 1.2: Fix BinanceAdapter — Extract Real Fee from Order Response (GREEN)

**Prerequisites — Đọc docs liên quan:**
- [ ] Task 1.1 completion — tests đã viết và confirm fail
- [ ] `backend/src/exchange/adapters/binanceAdapter.ts` — `placeOrder`, `normalizeOrderResult` functions (chưa đọc TS source)
- [ ] `docs/adapters/types.md` — OrderResult interface (đã đọc)

**Files to implement:**
- `backend/src/exchange/adapters/binanceAdapter.ts`

**Implementation:**
```typescript
// Trong hàm normalize order result — thay `fee: 0` bằng:
const fill = data.fills?.[0];
let feeUsdt = 0;
if (fill?.commission) {
  const commission = parseFloat(fill.commission);
  const commissionAsset = fill.commissionAsset;
  if (commissionAsset === 'USDT') {
    feeUsdt = commission;
  } else {
    // Convert BNB/other to USDT using order price
    const price = parseFloat(data.avgPrice || data.price || '0');
    feeUsdt = commission * price;
  }
}
// Return: { ..., feeUsdt }
```

**Run:** `cd backend && npx jest src/exchange/adapters/__tests__/binanceAdapter.fee.test.ts`
**Expected:** **ALL PASS** (GREEN) — 3/3 tests pass.

### Task 1.3: Write Unit Tests — TradeRepository Fee & netPnlUsdt (RED)

**Prerequisites — Đọc docs liên quan:**
- [x] Task 1.1 completion
- [x] `backend/src/db/repositories/tradeRepository.ts` — `create()`, `updateExit()` methods (đã đọc full file)
- [ ] `docs/standards/coding-conventions.md` — Section 3: Testing rules

**Test file:** `backend/src/db/repositories/__tests__/tradeRepository.fee.test.ts` (new)

```typescript
describe('TradeRepository netPnlUsdt Calculation', () => {
  it('should calculate netPnlUsdt = pnlUsdt - entryFee - exitFee - funding', () => {
    // Given: pnlUsdt = 1.50, entryFee = 0.01, exitFee = 0.02, funding = 0.005
    // When: updateExit() with fee fields
    // Then: netPnlUsdt = 1.50 - 0.01 - 0.02 - 0.005 = 1.465
  });

  it('should default netPnlUsdt to pnlUsdt when no fees provided', () => {
    // Given: pnlUsdt = 0.50, no fee fields
    // When: updateExit() without fee fields
    // Then: netPnlUsdt = 0.50
  });

  it('should store entry_fee_usdt from logTradeToDb', () => {
    // Given: create trade with entryFeeUsdt = 0.0125
    // When: query trade by positionId
    // Then: entry_fee_usdt === '0.0125'
  });
});
```

**Run:** `cd backend && npx jest src/db/repositories/__tests__/tradeRepository.fee.test.ts`
**Expected:** **ALL FAIL** (RED) — netPnlUsdt calculation chưa đúng spec.
**Confirm:** 0/3 tests pass → đúng, chuyển sang Task 1.4.

### Task 1.4: Fix tradeRepository.updateExit() + logTradeToDb — netPnlUsdt Default (GREEN)

**Prerequisites — Đọc docs liên quan:**
- [ ] Task 1.3 completion — tests đã viết và confirm fail
- [x] `backend/src/db/repositories/tradeRepository.ts` — `updateExit()` method (đã đọc full file — normal update path + fallback create path)
- [x] `backend/src/execution/executorV3.ts` — `logTradeToDb()` function (đã đọc full TS source — parameter `entryFeeUsdt` đã có)

**Files to implement:**
- `backend/src/db/repositories/tradeRepository.ts`

**Implementation:**
```typescript
// Trong normal update path (line ~200):
.set({
    // ... existing ...
    exitFeeUsdt: data.exitFeeUsdt ?? '0',
    totalFundingUsdt: data.totalFundingUsdt ?? '0',
    totalFeesUsdt: data.totalFeesUsdt ?? '0',
    netPnlUsdt: data.netPnlUsdt ?? String(
      parseFloat(data.pnlUsdt) 
      - parseFloat(data.exitFeeUsdt ?? '0')
      - parseFloat(data.totalFundingUsdt ?? '0')
    ), // FIX: trừ fees từ pnlUsdt
})

// Trong fallback create path (line ~230):
netPnlUsdt: data.netPnlUsdt ?? String(
  parseFloat(data.pnlUsdt) 
  - parseFloat(data.exitFeeUsdt ?? '0')
  - parseFloat(data.totalFundingUsdt ?? '0')
),
```

**Run:** `cd backend && npx jest src/db/repositories/__tests__/tradeRepository.fee.test.ts`
**Expected:** **ALL PASS** (GREEN) — 3/3 tests pass.

### Task 1.5: Fix All Exit Paths — Pass exitFeeUsdt to tradeRepo.updateExit()

**Prerequisites — Đọc docs liên quan:**
- [ ] `backend/src/position/exitManagerV3.ts` — all `tradeRepo.updateExit()` calls (~6 locations) (chưa đọc TS source)
- [ ] `backend/src/workers/positionWorkerV3.ts` — all `tradeRepo.updateExit()` calls (~6 locations) (chưa đọc TS source)
- [ ] `backend/src/execution/slGuardianV3.ts` — all `tradeRepo.updateExit()` calls (~1 location) (chưa đọc TS source)
- [ ] `backend/src/workers/reconcileWorkerV3.ts` — all `tradeRepo.updateExit()` calls (~1 location) (chưa đọc TS source)
- [ ] Task 1.4 completion — tradeRepository đã tính netPnlUsdt đúng

**Files to modify:**
- `backend/src/position/exitManagerV3.ts` — all 6 updateExit calls
- `backend/src/workers/positionWorkerV3.ts` — all 6 updateExit calls
- `backend/src/execution/slGuardianV3.ts` — 1 updateExit call
- `backend/src/workers/reconcileWorkerV3.ts` — 1 updateExit call

**Implementation:**
Mỗi `updateExit()` call cần thêm logic lấy exit fee:
```typescript
// Option A: fetchMyTrades từ Binance sau khi exit
const trades = await this.adapter.fetchMyTrades(symbol, since: positionOpenTime);
const exitFee = trades.reduce((sum, t) => sum + (t.fee?.cost ?? 0), 0);

// Option B: approximate fee nếu API fail
const exitFee = Math.abs(exitPrice * size * 0.0005); // 0.05% taker

// funding: query income_records
const funding = await this.getFundingForPosition(positionId);

await this.tradeRepo.updateExit(positionId, {
    // ... existing fields ...
    exitFeeUsdt: String(exitFee),
    totalFundingUsdt: String(funding),
    totalFeesUsdt: String(entryFee + exitFee + Math.abs(funding)),
    netPnlUsdt: String(pnlUsdt - entryFee - exitFee - Math.abs(funding)),
});
```

**Recommendation:** Option A (accurate), fallback Option B nếu API fail

### Task 1.6: Verify Deploy

```sql
-- SQL verification after deploy
SELECT symbol, pnl_usdt, net_pnl_usdt, entry_fee_usdt, exit_fee_usdt, total_fees_usdt
FROM trades WHERE closed_at >= NOW() - INTERVAL '1 hour'
ORDER BY closed_at DESC LIMIT 10;
-- Expected: entry_fee_usdt > 0, exit_fee_usdt > 0, net_pnl_usdt < pnl_usdt
```

---

## Phase 2: Fix Daily PnL Calculation (P0 — CRITICAL)

**Goal:** Daily PnL dựa trên balance snapshot thay vì cộng dồn % trades
**Expected impact:** Daily PnL percentage phản ánh chính xác balance growth
**Risk:** LOW — thêm logic mới, không sửa existing trade flow

### Task 2.1: Write Unit Tests — Controller Daily PnL (RED)

**Prerequisites — Đọc docs liên quan:**
- [x] `docs/database/index.md` — exchange_balances table definition (đã đọc — Section 4)
- [ ] `docs/operations/daily-pnl-calculation.md` — spec mới đã tạo (cần đọc lại trước khi code)
- [ ] `docs/standards/coding-conventions.md` — Section 3: Testing rules

**Test file:** `backend/src/__tests__/controller.dailyPnl.test.ts` (new)

```typescript
describe('Controller Daily PnL', () => {
  it('should calculate daily PnL as SUM(net_pnl_usdt) / startOfDayBalance * 100', () => {
    // Given: startOfDayBalance = 70.00, trades: +1.50, -0.30, +0.80
    // When: getDailyPnlPct()
    // Then: (2.00 / 70.00) * 100 = 2.857%
  });

  it('should fallback to 0 when startOfDayBalance is null', () => {
    // Given: startOfDayBalance = null
    // When: getDailyPnlPct()
    // Then: returns 0
  });

  it('should reset daily counters at 00:00 VN time (17:00 UTC)', () => {
    // Given: current time = 2026-06-09T00:00:00+07:00
    // When: checkDailyReset()
    // Then: dailyDate changes, dailyTradeCount = 0, dailyPnlSumUsdt = 0
  });

  it('should NOT include recovery trades in daily PnL', () => {
    // Given: recovery trade with exit_reason = 'RECOVERY_UNKNOWN_PNL', pnl_usdt = 0
    // When: updateDailyPnl() called for this trade
    // Then: dailyPnlSumUsdt unchanged
  });
});
```

**Run:** `cd backend && npx jest src/__tests__/controller.dailyPnl.test.ts`
**Expected:** **ALL FAIL** (RED) — daily PnL calculation chưa đúng.
**Confirm:** 0/4 tests pass → đúng, chuyển sang Task 2.2.

### Task 2.2: Fix Controller Daily PnL — Balance-Based Calculation (GREEN)

**Prerequisites — Đọc docs liên quan:**
- [ ] Task 2.1 completion — tests đã viết và confirm fail
- [x] `backend/src/controller.ts` — `dailyPnlPct`, `checkDailyReset()`, `updateDailyPnl()` functions (đã đọc compiled JS — lines 128, 374, 739, 2280, 2466-2468, 2638)
- [ ] `backend/src/controller.ts` — TS source file (chưa đọc, cần đọc trước khi code)
- [x] `docs/operations/daily-pnl-calculation.md` — spec đã tạo

**Files to implement:**
- `backend/src/controller.ts`

**Implementation:**
```typescript
// Replace dailyPnlPct (percentage accumulation) with dailyPnlSumUsdt (USDT accumulation)
private startOfDayBalance: number | null = null;
private dailyPnlSumUsdt: number = 0;

checkDailyReset() {
  const now = new Date();
  // FIX: VN timezone (UTC+7) thay vì UTC
  const vnTime = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const today = vnTime.toISOString().slice(0, 10);
  
  if (today !== this.dailyDate) {
    this.dailyDate = today;
    this.dailyTradeCount = 0;
    this.dailyPnlSumUsdt = 0;  // Reset USDT sum, not %
    
    this.captureStartOfDayBalance();
    
    void this.database.pruneTables().catch(err => logWarn(`[Controller] Daily prune failed: ${err}`));
  }
}

async captureStartOfDayBalance() {
  try {
    const balance = await this.adapter.fetchBalance('USDT');
    this.startOfDayBalance = parseFloat(balance.total);
  } catch (err) {
    logWarn(`[Controller] Failed to capture start-of-day balance: ${err}`);
    this.startOfDayBalance = null;
  }
}

getDailyPnlPct(): number {
  if (this.startOfDayBalance == null || this.startOfDayBalance === 0) {
    return 0;
  }
  return (this.dailyPnlSumUsdt / this.startOfDayBalance) * 100;
}

updateDailyPnl(netPnlUsdt: number, exitReason?: string) {
  // Skip recovery trades with unknown PnL
  if (exitReason?.startsWith('RECOVERY_') && netPnlUsdt === 0) {
    return;
  }
  this.dailyPnlSumUsdt += netPnlUsdt;
  logInfo(`[Controller] Daily PnL: ${this.dailyPnlSumUsdt.toFixed(2)} USDT`);
}
```

**Run:** `cd backend && npx jest src/__tests__/controller.dailyPnl.test.ts`
**Expected:** **ALL PASS** (GREEN) — 4/4 tests pass.

### Task 2.3: Fix Timezone — UTC → Asia/Ho_Chi_Minh

**Prerequisites — Đọc docs liên quan:**
- [ ] Task 2.2 completion
- [ ] `backend/src/workers/` — any other date-based resets (chưa scan TS source)

**Files to implement:**
- `backend/src/controller.ts` — `checkDailyReset()` (đã implement trong Task 2.2)
- `backend/src/utils/helpers.ts` — new helper `getVNDateString()`

**Implementation:**
```typescript
export function getVNDateString(): string {
  return new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
```
Replace all `new Date().toISOString().slice(0, 10)` with `getVNDateString()`.

### Task 2.4: Verify Deploy

```bash
# Log check after deploy — expect VN timezone in reset log
tail -200 backend/logs/backend.log | grep "New day"
# Expected: [Controller] New day 2026-06-09 — reset daily counters
# (Note: date should match VN time, not UTC)
```

---

## Phase 3: Historical Fee Backfill (P1 — IMPORTANT)

**Goal:** Tính lại net_pnl_usdt cho existing trades dựa trên approximate fees
**Expected impact:** Historical PnL reports chính xác hơn
**Risk:** LOW — migration script, read-only DB update

### Task 3.1: Write Migration Script — Approximate Fee Backfill

**Prerequisites — Đọc docs liên quan:**
- [x] `docs/database/index.md` — trades table columns (đã đọc)
- [ ] `backend/src/db/schema/trading.ts` — Drizzle schema for trades table (chưa đọc)

**Implementation:**
```sql
-- Approximate fee: 0.04% taker per side * notional (size * entry_price * leverage)
UPDATE trades SET
  entry_fee_usdt = LEAST(ROUND(size * entry_price * leverage * 0.0004, 4), 0.05),
  exit_fee_usdt = LEAST(ROUND(size * exit_price * leverage * 0.0004, 4), 0.05),
  total_fees_usdt = LEAST(ROUND(size * (entry_price + exit_price) * leverage * 0.0004, 4), 0.10),
  net_pnl_usdt = pnl_usdt - total_fees_usdt
WHERE exit_reason NOT IN ('OPEN', 'MISSING_ON_EXCHANGE')
  AND (entry_fee_usdt = 0 OR exit_fee_usdt = 0)
  AND pnl_usdt != 0;
```

### Task 3.2: Verify Backfill Results

```sql
-- Before vs after
SELECT 
  COUNT(*) as total_trades,
  COUNT(*) FILTER (WHERE entry_fee_usdt > 0) as trades_with_entry_fee,
  COUNT(*) FILTER (WHERE exit_fee_usdt > 0) as trades_with_exit_fee,
  SUM(pnl_usdt) as gross_pnl,
  SUM(net_pnl_usdt) as net_pnl,
  SUM(total_fees_usdt) as total_fees
FROM trades WHERE closed_at >= '2026-06-01';
```

---

## Phase 4: Production Readiness Gaps (P1 — PLANNING)

**Goal:** Đánh giá gaps cần fix trước khi go production với user thật
**Expected impact:** List gaps + priority cho production launch

### Task 4.1: Document Production Readiness Checklist

**Prerequisites — Đọc docs liên quan:**
- [ ] `docs/operations/index.md` — monitoring, deployment, incident response
- [ ] `docs/architecture/multi-tenant/index.md` — multi-user architecture
- [ ] `docs/architecture/security/index.md` — security requirements
- [x] `docs/database/index.md` — balance_snapshots table (đã kiểm tra — table exists, 0 rows)

**Deliverable:** `docs/operations/production-readiness-checklist.md` (đã tạo)

### Task 4.2: Implement Balance Snapshot System

**Prerequisites — Đọc docs liên quan:**
- [x] `docs/database/index.md` — balance_snapshots table definition (đã đọc)
- [ ] `backend/src/controller.ts` — where balance is currently fetched (chưa đọc TS source)
- [x] `docs/operations/balance-snapshot-workflow.md` — spec đã tạo

**Implementation:**
- Record balance snapshot every cycle (currently not happening — table is empty)
- Store in `balance_snapshots` table with `snapshot_type = 'cycle'`
- Use for accurate daily PnL calculation: `(balance_end - balance_start) / balance_start * 100`

---

## Deployment Order

| Step | Phase | Tasks | Risk | Rollback |
|------|-------|-------|------|----------|
| 1 | Phase 1 | 1.1-1.6 | MEDIUM | Revert commit; `entryFeeUsdt` param default '0' vẫn hoạt động an toàn — không break exit flow |
| 2 | Phase 2 | 2.1-2.4 | LOW | Revert commit; fallback `getDailyPnlPct()` returns 0 nếu startOfDayBalance = null |
| 3 | Phase 3 | 3.1-3.2 | LOW | Migration có WHERE clause cụ thể — có thể re-run UPDATE để revert: `SET net_pnl_usdt = pnl_usdt, entry_fee_usdt = 0, exit_fee_usdt = 0` |
| 4 | Phase 4 | 4.1-4.2 | LOW | Planning docs only — no code change. Phase 4.2: balance snapshot INSERT-only, không delete data cũ |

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
- [ ] Fee tracking verified: `SELECT entry_fee_usdt, exit_fee_usdt, net_pnl_usdt FROM trades ORDER BY closed_at DESC LIMIT 10` — fees > 0
- [ ] Daily PnL verified: `/health` endpoint shows correct percentage

---

## Success Criteria

| Metric | Current | Target |
|--------|---------|--------|
| Fee tracking | 3/120 trades have fees | **100% of trades** |
| Entry fee accuracy | Hardcoded 0 | **From Binance API** |
| Exit fee accuracy | Hardcoded 0 | **From Binance API or calculated** |
| net_pnl_usdt | = pnl_usdt (wrong) | **= pnl_usdt - fees - funding** |
| Daily PnL calculation | Sum of trade % (wrong) | **Balance-based %** |
| Daily PnL timezone | UTC midnight | **VN midnight (00:00 +07:00)** |
| Recovery trade PnL | Negative % with $0 pnl | **Flagged separately** |
| Unit tests | 0 for fee/daily PnL | **10+ tests pass** |
| Plan checklist | 0/15 | **15/15 complete** |

---

## Related Docs

| Doc | Purpose |
|-----|---------|
| `docs/operations/daily-pnl-calculation.md` | Spec: cách tính daily PnL đúng |
| `docs/operations/balance-snapshot-workflow.md` | Spec: balance snapshot workflow |
| `docs/operations/production-readiness-checklist.md` | Checklist production readiness |
| `docs/database/index.md` | trades table fee columns, balance_snapshots |
| `docs/plans/plan-template.md` | Template này plan dựa theo |
