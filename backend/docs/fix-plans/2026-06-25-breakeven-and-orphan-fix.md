# Fix Plan: Breakeven SL Not Set & Orphan Orders

**Ngày:** 2026-06-25  
**Tác giả:** @sg-monitor (SOC Cycle phát hiện)  
**Severity:** 🔴 CRITICAL — chiếm 61% tổng lỗ hôm nay (-1.42/2.35 USDT)

---

## 📊 Problem Statement

Hôm nay (2026-06-25) hệ thống có **15 trades**, win rate chỉ **20%**, net PnL **-2.35 USDT**.

### Exit Reason Breakdown

| Exit Reason | Trades | PnL | % Lỗ |
|---|---|---|---|
| EMERGENCY_SL_GUARD | 3 | -1.24 | 53% |
| STOP_LOSS | 3 | -0.79 | 34% |
| DRAWDOWN_EXIT | 2 | -0.41 | 17% |
| MISSING_ON_EXCHANGE | 1 | -0.18 | 8% |
| **Thắng** | 3 | +0.27 | — |

### Affected Positions

**EMERGENCY_SL_GUARD (chiếm 53% tổng lỗ):**
- SLXUSDT SHORT: -0.37 USDT (opened 07:18, closed 07:18 — 0 phút)
- IDUSDT SHORT: -0.61 USDT (opened 09:04, closed 09:04 — 0 phút)
- SYNUSDT LONG: -0.26 USDT (opened 15:13, closed 15:13 — 0 phút)

**MISSING_ON_EXCHANGE:**
- BASUSDT SHORT: -0.18 USDT (opened 16:07, closed 16:07 — 0 phút)

---

## 🔍 Root Cause Analysis

### Bug 1: Breakeven SL Not Set → EMERGENCY_SL_GUARD

**Triệu chứng:**
- Positions có profit (PnL > 0) nhưng `breakeven_set = false`
- Khi giá quay đầu, SLGuardian phát hiện PnL < emergency threshold → force close ở lỗ
- Không có breakeven SL → không có safety net → lỗ lớn hơn cần thiết

**Nguyên nhân:**

1. **`positionWorkerV3.ts` line 2096:**
   - Profit protection logic gọi `moveToBreakEven()` nhưng có thể fail silently
   - Không có error handling cho trường hợp `moveToBreakEven()` throw exception
   - Không log warning khi `breakevenSet` vẫn false sau khi profit protection chạy

2. **`slGuardianV3.ts` line 1510:**
   - `checkBreakeven()` skip nếu `position.breakevenSet = true`
   - Nhưng nếu `moveToBreakEven()` fail → `breakevenSet` vẫn false → breakeven logic không chạy lại
   - Không có retry mechanism hoặc fallback

3. **`breakeven.ts` line 40-45:**
   - `calculateBreakeven()` return `{ shouldMove: false }` nếu PnL < threshold hoặc time < threshold
   - Nhưng threshold có thể quá cao (2.0% PnL, 10 phút) → positions có profit 1.5% không được breakeven
   - Score-based thresholds chưa được apply đúng cách

**Evidence:**
```sql
SELECT symbol, side, unrealized_pnl_pct, breakeven_set, created_at, updated_at
FROM positions
WHERE state = 'CLOSED'
  AND exit_reason = 'EMERGENCY_SL_GUARD'
  AND created_at::date = '2026-06-25'::date;
```

Expected: `breakeven_set = false` cho tất cả 3 positions.

### Bug 2: MISSING_ON_EXCHANGE — Orphan Orders

**Triệu chứng:**
- Positions trong DB nhưng không có trên exchange
- ReconcileWorker force close với giá xấu → lỗ

**Nguyên nhân:**

1. **`reconcileWorkerV3.ts` line 101+:**
   - `runCycle()` fetch positions từ DB và exchange
   - Nếu position trong DB nhưng không có trên exchange → `forceClosed++`
   - Force close dùng `adapter.closePosition()` → có thể fail nếu position đã close trên exchange nhưng DB chưa update

2. **Entry flow race condition:**
   - `entryWorker.ts` tạo position trong DB
   - Exchange order fail hoặc delay → position không có trên exchange
   - ReconcileWorker phát hiện → force close với giá xấu

**Evidence:**
```sql
SELECT symbol, side, size, entry_price, created_at
FROM positions
WHERE state = 'CLOSED'
  AND exit_reason = 'MISSING_ON_EXCHANGE'
  AND created_at::date = '2026-06-25'::date;
```

Expected: Position có `created_at` rất gần `closed_at` (< 1 phút).

---

## ✅ Fix Tasks

### Task 1: Fix Breakeven SL Logic

**File:** `backend/src/workers/positionWorkerV3.ts`

**Changes:**

1. **Line 2096 — Profit protection loop:**
   ```typescript
   // BEFORE:
   await this.slGuardian.moveToBreakEven(position.symbol, position.side, ...);
   
   // AFTER:
   try {
     const beResult = await this.slGuardian.moveToBreakEven(position.symbol, position.side, ...);
     if (!beResult.success) {
       logWarn(`[ProfitProtection] ${position.symbol}: moveToBreakEven failed — ${beResult.error}`);
       // Fallback: check nếu PnL > 1% và chưa có breakeven → force set breakeven
       if (position.unrealized_pnl_pct > 1.0 && !position.breakeven_set) {
         logWarn(`[ProfitProtection] ${position.symbol}: PnL > 1% but breakeven failed — setting fallback SL at entry`);
         await this.slGuardian.setEmergencyBreakeven(position.symbol, position.side, position.entry_price);
       }
     }
   } catch (error) {
     logError(`[ProfitProtection] ${position.symbol}: moveToBreakEven threw exception`, error);
   }
   ```

2. **Add `setEmergencyBreakeven()` method:**
   ```typescript
   // In slGuardianV3.ts
   async setEmergencyBreakeven(symbol: string, side: 'LONG' | 'SHORT', entryPrice: number): Promise<{ success: boolean; error?: string }> {
     const beSl = side === 'LONG' 
       ? entryPrice * (1 - 0.001) // 0.1% buffer
       : entryPrice * (1 + 0.001);
     
     try {
       const order = await this.adapter.placeStopLoss(symbol, side === 'LONG' ? 'SELL' : 'BUY', 0, beSl);
       if (order.success) {
         await this.positionRepo.update(symbol, side, { breakeven_set: true, stop_loss: beSl });
         logInfo(`[SLGuardianV3] ${symbol}: Emergency breakeven set at ${beSl}`);
         return { success: true };
       }
       return { success: false, error: 'Order failed' };
     } catch (error) {
       return { success: false, error: error.message };
     }
   }
   ```

3. **Lower breakeven threshold:**
   ```typescript
   // In breakeven.ts line 20-30
   function getBreakevenThresholdsByScore(gateScore: number | undefined): { minPnl: number; minTime: number } {
     if (gateScore === undefined || gateScore <= 0) {
       return { minPnl: 1.0, minTime: 5 }; // LOWER: was 2.0/10
     }
     if (gateScore >= 75) {
       return { minPnl: 0.8, minTime: 5 }; // LOWER: was 1.5/10
     }
     if (gateScore >= 60) {
       return { minPnl: 1.0, minTime: 5 }; // LOWER: was 1.5/10
     }
     if (gateScore >= 40) {
       return { minPnl: 1.2, minTime: 5 }; // LOWER: was 2.0/10
     }
     return { minPnl: 1.5, minTime: 5 }; // LOWER: was 2.0/10
   }
   ```

**Unit Tests:**

**File:** `backend/src/domains/position/__tests__/breakeven-phase3.test.ts`

```typescript
describe('Breakeven Phase 3 — Lower thresholds + fallback', () => {
  test('shouldMove = true when PnL > 1.0% and time > 5min (no gateScore)', () => {
    const result = calculateBreakeven({
      pnlPct: 1.2,
      timeInPositionMin: 6,
      entryPrice: 100,
      currentSl: 95,
      feePct: 0.1,
      side: 'LONG',
    });
    expect(result.shouldMove).toBe(true);
    expect(result.newSl).toBeCloseTo(100 * (1 - 0.001), 4);
  });

  test('shouldMove = true when PnL > 0.8% and gateScore >= 75', () => {
    const result = calculateBreakeven({
      pnlPct: 0.9,
      timeInPositionMin: 6,
      entryPrice: 100,
      currentSl: 95,
      feePct: 0.1,
      side: 'LONG',
      gateScore: 80,
    });
    expect(result.shouldMove).toBe(true);
  });

  test('shouldMove = false when PnL < 1.0% (no gateScore)', () => {
    const result = calculateBreakeven({
      pnlPct: 0.5,
      timeInPositionMin: 10,
      entryPrice: 100,
      currentSl: 95,
      feePct: 0.1,
      side: 'LONG',
    });
    expect(result.shouldMove).toBe(false);
  });

  test('setEmergencyBreakeven should place SL at entry ± 0.1%', async () => {
    const slGuardian = new SLGuardianV3(mockAdapter, mockRepo, mockTradeRepo);
    const result = await slGuardian.setEmergencyBreakeven('BTCUSDT', 'LONG', 100);
    expect(result.success).toBe(true);
    expect(mockAdapter.placeStopLoss).toHaveBeenCalledWith('BTCUSDT', 'SELL', 0, 99.9);
  });
});
```

**Coverage command:**
```bash
cd backend
npx jest --coverage src/domains/position/__tests__/breakeven-phase3.test.ts
# Expected: 100% coverage for calculateBreakeven() và setEmergencyBreakeven()
```

---

### Task 2: Fix Orphan Order Detection

**File:** `backend/src/workers/reconcileWorkerV3.ts`

**Changes:**

1. **Line 101+ — Add grace period trước force close:**
   ```typescript
   // BEFORE:
   if (!exchangePosition) {
     logWarn(`[ReconcileWorkerV3] ${symbol} ${side}: MISSING_ON_EXCHANGE — force closing`);
     await this.forceClosePosition(position, 'MISSING_ON_EXCHANGE');
     summary.forceClosed++;
   }
   
   // AFTER:
   if (!exchangePosition) {
     const ageMinutes = (Date.now() - new Date(position.created_at).getTime()) / 60000;
     
     // Grace period: 2 phút cho entry flow hoàn tất
     if (ageMinutes < 2) {
       logInfo(`[ReconcileWorkerV3] ${symbol} ${side}: MISSING_ON_EXCHANGE but age ${ageMinutes.toFixed(1)}min < 2min — skipping`);
       continue;
     }
     
     logWarn(`[ReconcileWorkerV3] ${symbol} ${side}: MISSING_ON_EXCHANGE (age ${ageMinutes.toFixed(1)}min) — force closing`);
     await this.forceClosePosition(position, 'MISSING_ON_EXCHANGE');
     summary.forceClosed++;
   }
   ```

2. **Add retry logic cho entry flow:**
   ```typescript
   // In entryWorker.ts
   async function createPosition(params: EntryParams): Promise<Position> {
     // Step 1: Place order on exchange
     const order = await adapter.placeOrder(params);
     
     // Step 2: Verify order filled
     let retries = 0;
     while (retries < 3) {
       const orderStatus = await adapter.getOrderStatus(order.id);
       if (orderStatus.status === 'FILLED') {
         break;
       }
       if (orderStatus.status === 'FAILED') {
         throw new Error('Order failed on exchange');
       }
       retries++;
       await sleep(1000);
     }
     
     if (retries >= 3) {
       throw new Error('Order not filled after 3 retries');
     }
     
     // Step 3: Create position in DB only after order confirmed
     const position = await positionRepo.create({
       ...params,
       exchange_order_id: order.id,
     });
     
     return position;
   }
   ```

**Unit Tests:**

**File:** `backend/src/workers/__tests__/reconcileWorkerV3-grace-period.test.ts`

```typescript
describe('ReconcileWorkerV3 — Grace period for MISSING_ON_EXCHANGE', () => {
  test('should skip force close if position age < 2min', async () => {
    const worker = new ReconcileWorkerV3(mockRepos, mockAdapter);
    const recentPosition = { ...mockPosition, created_at: new Date(Date.now() - 60000).toISOString() };
    
    const summary = await worker.runCycle([recentPosition], []);
    
    expect(summary.forceClosed).toBe(0);
  });

  test('should force close if position age >= 2min', async () => {
    const worker = new ReconcileWorkerV3(mockRepos, mockAdapter);
    const oldPosition = { ...mockPosition, created_at: new Date(Date.now() - 180000).toISOString() };
    
    const summary = await worker.runCycle([oldPosition], []);
    
    expect(summary.forceClosed).toBe(1);
  });
});
```

**Coverage command:**
```bash
cd backend
npx jest --coverage src/workers/__tests__/reconcileWorkerV3-grace-period.test.ts
# Expected: 100% coverage cho grace period logic
```

---

### Task 3: Add Monitoring Alerts

**File:** `backend/src/execution/slGuardianV3.ts`

**Changes:**

1. **Log warning khi breakeven fail:**
   ```typescript
   // In moveToBreakEven()
   if (!order.success) {
     logWarn(`[SLGuardianV3] ${symbol}: moveToBreakEven failed — order rejected`, { error: order.error });
     // Alert via Discord webhook nếu có
     if (this.discord) {
       await this.discord.send({
         content: `🚨 **Breakeven Failed** — ${symbol} ${side}\nError: ${order.error}\nAction: Manual intervention required`,
       });
     }
   }
   ```

2. **Track breakeven failure rate:**
   ```typescript
   // Add metric tracking
   private breakevenFailures = 0;
   private lastBreakevenAlert = 0;
   
   async moveToBreakEven(...) {
     // ...
     if (!order.success) {
       this.breakevenFailures++;
       
       // Alert nếu > 3 failures trong 1 giờ
       if (this.breakevenFailures > 3 && Date.now() - this.lastBreakevenAlert > 3600000) {
         logError(`[SLGuardianV3] Breakeven failure rate critical: ${this.breakevenFailures} failures in last hour`);
         this.lastBreakevenAlert = Date.now();
         this.breakevenFailures = 0;
       }
     }
   }
   ```

---

### Task 4: Update Verification Tasks

**File:** `signal-gate-ai/VERIFICATION_TASKS.md`

**Add:**
```markdown
## 2026-06-25 — Breakeven & Orphan Fix Verification

- [ ] **Breakeven threshold lowered**: PnL threshold giảm từ 2.0% → 1.0% (no score), 1.5% → 0.8% (score >= 75)
  - Verify: `calculateBreakeven()` return `{ shouldMove: true }` khi PnL > 1.0% và time > 5min
  - SQL: `SELECT COUNT(*) FROM positions WHERE breakeven_set = true AND created_at > '2026-06-25';`
  - Expected: > 80% positions có breakeven_set = true sau 5 phút

- [ ] **Emergency breakeven fallback**: Khi `moveToBreakEven()` fail → `setEmergencyBreakeven()` được gọi
  - Verify: Log `[SLGuardianV3] Emergency breakeven set at X` xuất hiện khi breakeven fail
  - SQL: `SELECT COUNT(*) FROM positions WHERE breakeven_set = true AND stop_loss = entry_price * 0.999 OR stop_loss = entry_price * 1.001;`
  - Expected: > 0 positions có emergency breakeven

- [ ] **Grace period cho MISSING_ON_EXCHANGE**: Positions < 2 phút không bị force close
  - Verify: Log `[ReconcileWorkerV3] MISSING_ON_EXCHANGE but age Xmin < 2min — skipping` xuất hiện
  - SQL: `SELECT COUNT(*) FROM positions WHERE exit_reason = 'MISSING_ON_EXCHANGE' AND created_at > '2026-06-25';`
  - Expected: 0 positions (grace period hoạt động)

- [ ] **Discord alerts cho breakeven failures**: Alert gửi khi > 3 failures/giờ
  - Verify: Discord webhook nhận message `🚨 Breakeven Failed` khi breakeven fail
  - Manual test: Mock breakeven failure → check Discord

- [ ] **Unit tests pass**: Coverage 100% cho breakeven + grace period logic
  - Command: `npx jest --coverage src/domains/position/__tests__/breakeven-phase3.test.ts src/workers/__tests__/reconcileWorkerV3-grace-period.test.ts`
  - Expected: Statements 100%, Branches 100%, Functions 100%, Lines 100%
```

---

## 🚀 Deployment Steps

### Step 1: Code Review

```bash
cd ~/TienBM/IOS-APP/signal-gate-ai
git checkout -b fix/breakeven-and-orphan-2026-06-25
git add backend/src/workers/positionWorkerV3.ts backend/src/execution/slGuardianV3.ts backend/src/domains/position/breakeven.ts backend/src/workers/reconcileWorkerV3.ts backend/src/domains/position/__tests__/breakeven-phase3.test.ts backend/src/workers/__tests__/reconcileWorkerV3-grace-period.test.ts
git commit -m "fix: lower breakeven threshold + add grace period for orphan orders

- Lower breakeven PnL threshold from 2.0% to 1.0% (no score), 1.5% to 0.8% (score >= 75)
- Add setEmergencyBreakeven() fallback khi moveToBreakEven() fail
- Add 2-minute grace period trước force close MISSING_ON_EXCHANGE
- Add Discord alerts cho breakeven failures
- Add unit tests for breakeven Phase 3 và grace period

Fixes: 53% tổng lỗ từ EMERGENCY_SL_GUARD, 8% từ MISSING_ON_EXCHANGE"
```

### Step 2: Spawn Code Reviewer

```javascript
sessions_spawn({
  agentId: "code-reviewer",
  task: `Review fix cho breakeven SL + orphan orders. Checklist:
  - Breakeven threshold lowered đúng logic?
  - Emergency fallback có side effects?
  - Grace period 2 phút có đủ?
  - Unit tests cover hết edge cases?
  - Performance impact?
  
  Files:
  - backend/src/domains/position/breakeven.ts
  - backend/src/execution/slGuardianV3.ts
  - backend/src/workers/positionWorkerV3.ts
  - backend/src/workers/reconcileWorkerV3.ts
  - backend/src/domains/position/__tests__/breakeven-phase3.test.ts
  - backend/src/workers/__tests__/reconcileWorkerV3-grace-period.test.ts`
})
```

### Step 3: Address Feedback

- Reviewer approve → merge
- Reviewer reject → fix theo feedback → re-review

### Step 4: Deploy

```bash
cd ~/TienBM/IOS-APP/signal-gate-ai
./scripts/stop.sh
npm run build --prefix backend
./scripts/start.sh
curl -s http://localhost:3101/health
```

### Step 5: Monitor

- Chạy SOC Cycle mỗi 5 phút trong 1 giờ
- Check: `breakeven_set` rate, `MISSING_ON_EXCHANGE` count, `EMERGENCY_SL_GUARD` count
- Expected: `EMERGENCY_SL_GUARD` giảm > 50%, `MISSING_ON_EXCHANGE` = 0

---

## 📈 Expected Impact

| Metric | Before | After | Improvement |
|---|---|---|---|
| EMERGENCY_SL_GUARD % | 53% | < 20% | -62% |
| MISSING_ON_EXCHANGE | 1 trade | 0 trades | -100% |
| Win rate | 20% | > 40% | +100% |
| Net PnL/day | -2.35 USDT | > 0 USDT | Positive |

---

## 🔗 Related

- SOC State: `signal-gate-ai/backend/docs/soc_state.md`
- V3 Bug Fix Monitoring: `skills/signal-gate-monitor/references/v3-bug-fix-monitoring.md`
- Breakeven Logic: `backend/src/domains/position/breakeven.ts`
- SLGuardian V3: `backend/src/execution/slGuardianV3.ts`
- ReconcileWorker V3: `backend/src/workers/reconcileWorkerV3.ts`

---

**Status:** 🟡 Pending code review  
**Priority:** 🔴 HIGH — deploy trong 24h  
**Owner:** @sg-monitor → @be-work → @code-reviewer
