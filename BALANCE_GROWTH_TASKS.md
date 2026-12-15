# BALANCE GROWTH TASKS — Signal Gate AI

> **Mục tiêu:** Tăng trưởng balance thực sự, bền vững. Fix tận gốc các vấn đề gây loss, cải thiện entry quality, track PnL chính xác.
> **Tạo bởi:** Lisa (SOC Cycle), 2026-06-03
> **Balance hiện tại:** ~$72.40 | **Total PnL:** -$60.36 | **Win Rate:** 55.2%

---

## 📋 Quy Trình

- Mỗi task có: **Problem → Root Cause → Fix → Test → Expected Impact**
- `[ ]` = Chưa làm | `[~]` = Đang làm | `[x]` = Xong
- P0 phải xong trước P1, P1 trước P2
- Mỗi task cần unit test cho logic mới
- Deploy xong → SOC monitor 5 cycle ổn định → đánh `[x]`

---

## 🔥 P0: CRITICAL — Dừng Chảy Máu Balance

### [ ] T-01: Block Entry Khi SL = 0 — Stop Loss Missing

**Problem:** 11 trades có `sl_price = '0'` → SL không được đặt trên exchange → loss trung bình **-23.5%/trade**

```
Ví dụ:
  DRIFTUSDT LONG → -37.55% loss
  PLAYUSDT UNKNOWN → -57.87% loss
  STGUSDT LONG → -25.12% loss
  ESPORTSUSDT LONG → -25.49% loss
  BILLUSDT LONG → -25.15% loss
  ALLOUSDT LONG → -22.79% loss
  ALLOUSDT SHORT → -22.05% loss
  TONUSDT SHORT → -17.64% loss
  WLDUSDT SHORT → -17.17% loss
  XLMUSDT SHORT → -11.37% loss
  XMRUSDT LONG → -2.91% loss
```

**Root Cause:** `entryWorker.ts calculateStopLoss()` trả về 0 khi:
- `prediction.invalidation_level` không có hoặc sai
- ATR data không available → fallback có thể fail
- Không có validation check trước khi entry

**Fix — File: `backend/src/workers/entryWorker.ts`:**

1. **Pre-entry SL validation gate** (trước khi gọi `placeMarketOrder`):
   ```typescript
   // Sau khi calculateStopLoss(), trước khi entry:
   if (!stopLoss || stopLoss <= 0 || isNaN(stopLoss) || !isFinite(stopLoss)) {
       logWarn(`[EntryWorker] REJECTED: ${symbol} — invalid SL price (${stopLoss})`);
       await this.cancelPrediction(prediction.id, 'invalid_sl', prediction.version);
       return;
   }
   ```

2. **Post-calculation SL sanity check**:
   ```typescript
   // Verify SL distance hợp lý (không quá xa, không quá gần)
   const slDistancePct = Math.abs(currentPrice - stopLoss) / currentPrice;
   if (slDistancePct > 0.15) { // > 15% = quá xa, từ chối
       logWarn(`[EntryWorker] REJECTED: ${symbol} — SL distance ${slDistancePct.toFixed(1)}% > 15% max`);
       await this.cancelPrediction(prediction.id, 'sl_too_far', prediction.version);
       return;
   }
   if (slDistancePct < 0.005) { // < 0.5% = quá gần, sẽ bị noise stop
       logWarn(`[EntryWorker] REJECTED: ${symbol} — SL distance ${slDistancePct.toFixed(1)}% < 0.5% min`);
       await this.cancelPrediction(prediction.id, 'sl_too_tight', prediction.version);
       return;
   }
   ```

**Test:**
- [ ] Unit test: `calculateStopLoss()` với various inputs (no invalidation, no ATR, bad data) → must return valid non-zero price
- [ ] Unit test: Pre-entry validation rejects when SL = 0, NaN, Infinity
- [ ] Integration test: Entry flow stops gracefully when SL calculation fails

**Expected Impact:** Loại bỏ hoàn toàn 11 trades kiểu này → tiết kiệm **~$2.60** (tổng loss từ SL=0 trades)

---

### [ ] T-02: Giảm SL ATR Multiplier — Tighten Stop Loss

**Problem:** Low-score trades (conviction thấp) lại có SL RỘNG NHẤT → loss khi hit SL rất lớn

**Current config trong `calculateStopLoss()` (entryWorker.ts:2885-2895):**

| Score | Current ATR Multiplier | Problem |
|-------|----------------------|---------|
| < 5 (low) | **5.0x** ATR | Quá rộng — trade conviction thấp nhưng SL xa nhất |
| 5-7 (mid) | **3.5x** ATR | Vẫn rộng |
| ≥ 7 (high) | **2.5x** ATR | Hợp lý |

**Fix — File: `backend/src/config/schemas/scoreConfig.ts` hoặc hardcoded trong `entryWorker.ts`:**

```typescript
// NEW multipliers:
const maxSlAtrMultiplier: number;
if (normalizedScore >= 7) {
    maxSlAtrMultiplier = maxSlAtrConfig?.high_score ?? 2.0;   // 2.5 → 2.0
} else if (normalizedScore >= 5) {
    maxSlAtrMultiplier = maxSlAtrConfig?.mid_score ?? 1.5;   // 3.5 → 1.5
} else {
    maxSlAtrMultiplier = maxSlAtrConfig?.low_score ?? 1.0;   // 5.0 → 1.0
}
```

**Thêm hard cap absolute:**
```typescript
// Hard cap: SL distance KHÔNG VƯỢT QUÁ 5% bất kể ATR
const absoluteMaxSlPct = 0.05; // 5%
const actualSlDistancePct = Math.abs(slPrice - currentPrice) / currentPrice;
if (actualSlDistancePct > absoluteMaxSlPct) {
    slPrice = prediction.direction === 'LONG'
        ? currentPrice * (1 - absoluteMaxSlPct)
        : currentPrice * (1 + absoluteMaxPct);
    logInfo(`[EntryWorker] SL absolute cap applied: ${symbol} distance capped at 5%`);
}
```

**Test:**
- [ ] Unit test: SL distance với score < 5, mid, high — verify đúng multiplier mới
- [ ] Unit test: Hard cap 5% override khi ATR × multiplier > 5%
- [ ] Test với historical data: nếu áp multiplier mới, STOP_LOSS avg loss giảm từ -28% xuống bao nhiêu?

**Expected Impact:** Giảm STOP_LOSS avg từ -28.33% → ước tính -8% đến -12% → tiết kiệm **~$30-40** trên 53 trades tương lai

---

### [ ] T-03: Fee Tracking — Parse Commission Từ Binance API

**Problem:** 1313 trades, tất cả `total_fees_usdt = '0'` → PnL report sai lệch

**Root Cause:**
- `executorV3.ts logTradeToDb()` hardcode fee = 0
- `tradeHistorySyncV3.ts` sync trades từ Binance nhưng không parse `info.commission`
- `tradeRepository.updateExit()` không nhận fee params

**Fix — File: `backend/src/workers/tradeHistorySyncV3.ts`:**

1. **Parse fee từ Binance trade response:**
   ```typescript
   // Trong sync cycle, khi parse trade từ Binance:
   const fee = trade.info?.commission ? parseFloat(trade.info.commission) : 0;
   const feeAsset = trade.info?.commissionAsset || 'USDT';
   // Nếu fee asset khác USDT, cần convert qua giá hiện tại
   ```

2. **Update TradeRepository.create() signature:**
   ```typescript
   // Thêm params:
   entryFeeUsdt?: string;
   exitFeeUsdt?: string;
   totalFeesUsdt?: string;
   ```

3. **Update executorV3.logTradeToDb():**
   - Sau khi order fill, lấy fee từ order response
   - Pass vào tradeRepo.create() thay vì hardcode '0'

4. **Update tradeRepo.updateExit():**
   - Nhận fee params từ caller
   - Update fee fields thay vì hardcode '0'

**Migration script — recalculate historical fees:**
```sql
-- Ước tính fee từ trade data (nếu không sync được từ exchange history):
-- Fee = size × entry_price × 0.0004 (taker 0.04%) × leverage cho entry
--     + size × exit_price × 0.0004 cho exit
-- UPDATE trades SET total_fees_usdt = ... WHERE total_fees_usdt = '0';
```

**Test:**
- [ ] Unit test: Parse commission từ Binance trade response format
- [ ] Unit test: Fee conversion (non-USDT commission → USDT)
- [ ] Integration test: Trade create + exit update includes fees correctly
- [ ] Verify: Sau deploy, new trades có fee > 0 trong DB

**Expected Impact:** PnL report chính xác. Ước tính $10-25 fees thực tế → balance reality check

---

### [ ] T-04: SLGuardianV3 Verify SL Order Tồn Tại Trên Exchange

**Problem:** Nhiều trade có sl_price trong DB nhưng SL order có thể không được đặt trên exchange (do order placement fail silently)

**Fix — File: `backend/src/execution/slGuardianV3.ts`:**

1. **Mỗi cycle, verify SL order tồn tại:**
   ```typescript
   // Trong SLGuardian cycle:
   const openOrders = await adapter.fetchOpenOrders(symbol);
   const slExists = openOrders.some(o =>
       o.type?.includes('STOP') &&
       o.reduceOnly &&
       Math.abs(o.stopPrice - expectedSlPrice) / expectedSlPrice < 0.001
   );
   if (!slExists) {
       logWarn(`[SLGuardianV3] SL order MISSING on exchange for ${symbol} — recreating`);
       await recreateSlOrder(symbol, side, size, slPrice);
   }
   ```

2. **Alert nếu SL missing:**
   - Log warning rõ ràng
   - Cố gắng recreate SL order
   - Nếu recreate fail → emergency close position

**Test:**
- [ ] Unit test: SL order existence check logic
- [ ] Integration test: SL recreation flow
- [ ] Test case: Exchange API timeout during verification → retry logic

**Expected Impact:** Đảm bảo 100% open positions có SL active trên exchange

---

## 🟠 P1: DATA INTEGRITY — Clean DB, Fix Sync

### [ ] T-05: Cleanup 24 Ghost Records (exit_reason = 'OPEN')

**Problem:** 24 trade records `exit_reason = 'OPEN'` nhưng position đã đóng trên exchange từ lâu (May 13 → Jun 3)

**Ghost records list:**
```
SAGAUSDT, LABUSDT, MLNUSDT, NAORISUSDT, RECALLUSDT,
AIAUSDT, CGPTUSDT, BSBUSDT (x2), EDENUSDT (x3),
RONINUSDT (x2), HYPEUSDT, GENIUSUSDT (x2), BILLUSDT,
WLDUSDT (x2), DRIFTUSDT, RENDERUSDT, FETUSDT, INJUSDT
```

**Fix — Migration script:**

```sql
-- Step 1: Check exchange for actual positions
-- Step 2: For each ghost record, check if position exists on exchange
-- Step 3: If not on exchange → mark as GHOST_RECONCILED
-- Step 4: If still on exchange → keep OPEN but flag for monitoring

-- Migration SQL (run via ts-node or psql):
UPDATE trades
SET exit_reason = 'GHOST_RECONCILED',
    exit_price = entry_price,
    pnl_pct = '0',
    pnl_usdt = '0',
    net_pnl_usdt = '0',
    duration_minutes = 0,
    closed_at = created_at
WHERE exit_reason = 'OPEN'
  AND id IN (
      -- Subquery: chỉ close records mà exchange KHÔNG có position
  );
```

**Fix — Code: `backend/src/workers/reconcileWorkerV3.ts`:**

1. **Enhanced reconcile: match trades với exchange positions:**
   ```typescript
   // Khi detect trade OPEN trong DB nhưng KHÔNG có trên exchange:
   // → Force update trade record
   await tradeRepo.updateExit(positionId, {
       exitPrice: String(currentPrice),
       pnlUsdt: '0',
       pnlPct: '0',
       exitReason: 'GHOST_RECONCILED',
       durationMinutes: ageInMinutes,
       closedAt: trade.createdAt,
       closedSize: trade.size,
   });
   ```

2. **Trade-ID matching: symbol + side + entry_price ± 0.1% + timestamp ± 5min**

**Test:**
- [ ] Unit test: Ghost detection logic (DB OPEN vs exchange closed)
- [ ] Integration test: ReconcileWorker closes ghost records correctly
- [ ] Verify: Sau migration, `SELECT COUNT(*) FROM trades WHERE exit_reason = 'OPEN'` = số position thực tế

**Expected Impact:** Data integrity 100%. PnL stats chính xác. Analytics đúng.

---

### [ ] T-06: Fix Reduce-Only Rejection — Check Position Status Trước Khi Close

**Problem:** System cố close position đã đóng sẵn → Binance reject `ReduceOnly Order is rejected` → error handling phức tạp, có thể orphan records

**Current code:** `exitManagerV3.ts` catch error và fallback → nhưng flow phức tạp, nhiều code path

**Fix — File: `backend/src/position/exitManagerV3.ts`:**

1. **Pre-flight check TRƯỚC khi gửi close order:**
   ```typescript
   // Trước khi tạo reduce-only order:
   const exchangePositions = await adapter.fetchOpenPositions();
   const positionExists = exchangePositions.some(p =>
       matchSymbol(p.symbol, symbol) && p.side === side
   );
   if (!positionExists) {
       logWarn(`[ExitManagerV3] Position not on exchange — marking DB closed, skip order`);
       await markPositionClosedWithTrade(positionId, symbol, reason);
       return { success: true, ... };
   }
   ```

2. **Áp dụng cho TẤT CẢ exit methods:**
   - `executeScaleOut()`
   - `executeEarlyExit()`
   - `executeDrawdownExit()`

**Test:**
- [ ] Unit test: Pre-flight check logic
- [ ] Integration test: Exit flow with missing exchange position
- [ ] Test: Verify no more ReduceOnly rejected errors in logs

**Expected Impact:** Eliminate reduce-only rejection errors. Cleaner exit flow. Fewer ghost records.

---

### [ ] T-07: TradeHistorySyncV3 Match Logic — ID Matching Cải Thiện

**Problem:** TradeHistorySyncV3 sync từ exchange nhưng không match được với DB records do:
- Symbol format khác nhau (BNBUSDT vs BNB/USDT:USDT)
- Không có exchange trade ID trong DB
- Timestamp rounding khác biệt

**Fix — File: `backend/src/workers/tradeHistorySyncV3.ts`:**

1. **Store exchange trade ID trong DB:**
   ```sql
   -- Add column nếu chưa có:
   ALTER TABLE trades ADD COLUMN IF NOT EXISTS exchange_trade_id TEXT;
   ```

2. **Enhanced matching logic:**
   ```typescript
   function matchTrade(exchangeTrade, dbTrades): Trade | null {
       // Priority 1: Exchange trade ID
       // Priority 2: Symbol + side + entry_price ± 0.05% + timestamp ± 2min
       // Priority 3: Symbol + side + pnl_usdt ± 0.01 + timestamp ± 5min
   }
   ```

**Test:**
- [ ] Unit test: Trade matching with various symbol formats
- [ ] Integration test: Sync cycle matches 100% trades
- [ ] Verify: No more unmatched trades after sync

**Expected Impact:** Fee sync hoạt động đúng. Trade history đầy đủ.

---

## 🟡 P2: ENTRY QUALITY — Tăng Win Rate & Risk:Reward

### [ ] T-08: Entry Quality Gate — Reject Bad Signals

**Problem:** Entry quality thấp → thesis sai nhiều → exit sớm, loss频繁

**Fix — File: `backend/src/workers/entryWorker.ts` hoặc `backend/src/domains/entry/`:**

1. **Thêm minimum gate score requirement:**
   ```typescript
   // Trước khi entry:
   if (gateScore < 5.0) {
       logWarn(`[EntryWorker] REJECTED: ${symbol} — gate score ${gateScore} < 5.0 minimum`);
       return;
   }
   ```

2. **Thêm minimum edge requirement:**
   ```typescript
   if (computedEdge < 0.25) {
       logWarn(`[EntryWorker] REJECTED: ${symbol} — edge ${computedEdge} < 0.25 minimum`);
       return;
   }
   ```

3. **Thêm volume filter:**
   ```typescript
   // Volume 24h phải > threshold (tránh low-liquidity symbols)
   if (volume24h < 1_000_000) { // $1M minimum
       logWarn(`[EntryWorker] REJECTED: ${symbol} — volume $${volume24h/1e6}M < $1M`);
       return;
   }
   ```

4. **Thêm cooldown sau exit:**
   - Symbol vừa exit (bất kỳ reason) → cooldown 2 giờ trước khi entry lại
   - Đã có trong `exitCooldowns.ts` nhưng cần verify hoạt động đúng

**Test:**
- [ ] Unit test: Entry gate with various score/edge/volume combinations
- [ ] Backtest: Apply new gates to historical data → how many trades would be rejected?
- [ ] Verify: Rejected trades không tạo position trong DB

**Expected Impact:** Giảm số trades bad thesis → win rate tăng, loss frequency giảm

---

### [ ] T-09: Risk:Reward Ratio Enforcement — Minimum 1:2 RR

**Problem:** RR ratio tệ — wins nhỏ (avg +$0.17), losses lớn (avg -$0.18)

**Fix:**

1. **Pre-entry RR check:**
   ```typescript
   // Trước khi entry, tính RR ratio:
   const risk = Math.abs(entryPrice - stopLoss);
   const reward = Math.abs(takeProfit - entryPrice);
   const rrRatio = reward / risk;

   if (rrRatio < 2.0) {
       logWarn(`[EntryWorker] REJECTED: ${symbol} — RR ratio ${rrRatio.toFixed(2)} < 2.0 minimum`);
       return;
   }
   ```

2. **TP placement improvement:**
   - Hiện tại: TP = `prediction.target_price` hoặc fallback 4%
   - Nên: TP = entry + (SL distance × 2) minimum → đảm bảo RR ≥ 2:1

3. **Scale-out thresholds review:**
   - Hiện tại scale-out quá sớm → profits nhỏ
   - Review threshold trong `exitThresholdResolver.ts`
   - Tăng threshold cho scale-out → để trade chạy xa hơn

**Test:**
- [ ] Unit test: RR ratio calculation and enforcement
- [ ] Backtest: Historical RR distribution với new rules
- [ ] Verify: All new trades have RR ≥ 2:1

**Expected Impact:** Tăng avg win size, cải thiện overall PnL

---

### [ ] T-10: Position Sizing Improvement — Dynamic Risk Per Trade

**Problem:** Position sizing hiện tại dựa trên % balance cố định, không adapt với:
- SL distance (SL xa = risk cao hơn = nên position nhỏ hơn)
- Symbol volatility
- Recent performance

**Fix — File: `backend/src/workers/entryWorker.ts` hoặc `backend/src/safety/capitalManager.ts`:**

1. **SL-distance-adjusted position sizing:**
   ```typescript
   // Risk = position_size × SL_distance × leverage
   // → position_size = max_risk_per_trade / (SL_distance × leverage)
   const maxRiskPerTrade = balance * 0.02; // 2% max risk per trade
   const slDistancePct = Math.abs(entryPrice - stopLoss) / entryPrice;
   const positionSize = maxRiskPerTrade / (slDistancePct * leverage);
   ```

2. **Performance-based adjustment:**
   - Win streak → tăng nhẹ position size
   - Loss streak → giảm position size
   - Daily loss limit → stop trading

**Test:**
- [ ] Unit test: Position sizing calculation with various SL distances
- [ ] Verify: Position size inversely proportional to SL distance
- [ ] Backtest: Historical performance with new sizing

**Expected Impact:** Risk per trade consistent → no more catastrophic losses

---

## 📊 MONITORING & METRICS

### [ ] T-11: Enhanced SOC Monitoring Metrics

**Thêm metrics mới vào SOC cycle:**

| Metric | Threshold | Action |
|--------|-----------|--------|
| SL=0 count | Must be 0 | Alert nếu > 0 |
| Ghost records count | Must be 0 | Auto-reconcile nếu > 0 |
| STOP_LOSS avg loss | < 10% | Investigate nếu > 15% |
| Fee tracking coverage | 100% new trades | Alert nếu < 100% |
| Reduce-only errors | 0 | Investigate nếu > 0 |
| Entry rejection rate | Track trend | Alert nếu > 50% |
| RR ratio distribution | Avg > 2:1 | Investigate nếu < 1.5:1 |
| Daily PnL | > -$5/day | Alert nếu <$-10/day |

**File:** `~/.openclaw/workspace/skills/signal-gate-monitor/SKILL.md` — update thresholds

---

## 📝 DOCUMENTATION ALIGNMENT

## 📝 DOCUMENTATION UPDATE — Align Docs với Code

### [ ] T-12: Update `docs/architecture/workflows/entry-flow.md` — SL Placement Spec

**Problem:** Docs mô tả SL từ "Tier 3 invalidation" nhưng KHÔNG có spec đầy đủ về:
- ATR multiplier bảng (5.0/3.5/2.5x → sẽ đổi thành 1.0/1.5/2.0x)
- Hard cap 5% absolute
- Pre-entry SL=0 block gate
- Min/max SL distance (0.5%-15%)

**Fix — Thêm section mới vào entry-flow.md:**
```markdown
### Stop Loss Placement Specification

| Score | ATR Multiplier | Description |
|-------|---------------|-------------|
| ≥ 7   | 2.0x          | High conviction |
| 5-7   | 1.5x          | Mid conviction |
| < 5   | 1.0x          | Low conviction |

**Hard Caps:**
- Max SL distance: 5% absolute (bất kể ATR × multiplier)
- Min SL distance: 0.5% (tránh noise stop)
- SL = 0 → BLOCK entry immediately

**Pre-Entry Validation Gates:**
1. SL > 0, finite, non-NaN → else REJECT
2. SL distance ≤ 15% → else REJECT (sl_too_far)
3. SL distance ≥ 0.5% → else REJECT (sl_too_tight)
```

### [ ] T-13: Update `docs/architecture/workflows/trade-history-sync.md` — Fee Tracking Gap

**Problem:** Docs mô tả `TradeInfo.fee` từ exchange → đúng interface, nhưng code thực tế KHÔNG parse fee

**Fix — Thêm section "Known Gaps" vào docs/trade-history-sync.md:**
```markdown
### Known Gaps (Pre-2026-06-03)

| Gap | Status | Fix |
|-----|--------|-----|
| Fee parsing from Binance `info.commission` | TODO | tradeHistorySyncV3.ts: parse fee |
| Fee tracking in executorV3.logTradeToDb() | TODO | Hardcoded '0' → parse from order response |
| Fee fields in tradeRepo.updateExit() | TODO | Hardcoded '0' → receive from caller |
```

### [ ] T-14: Update `docs/architecture/workflows/reconciliation.md` — Ghost Trade Records

**Problem:** Docs cover "Missing on Exchange" và "Missing in DB" nhưng KHÔNG có scenario: Trade record OPEN trong DB nhưng position đã đóng trên exchange từ lâu

**Fix — Thêm scenario vào reconciliation.md:**
```markdown
### Scenario: Ghost Trade Records (NEW)

| DB State | Exchange State | Action |
|----------|---------------|--------|
| Trade exit_reason='OPEN' | Position NOT found | Check if position was closed by SL → if yes, mark trade as GHOST_RECONCILED |

**Detection:**
- Query trades WHERE exit_reason='OPEN' AND created_at < NOW() - 24h
- For each, check exchange for position existence
- If not on exchange → force close trade record
```

### [ ] T-15: Update `docs/architecture/workflows/position-flow.md` — Pre-Flight Position Check

**Problem:** Docs mô tả exit flow nhưng KHÔNG đề cập check position status trên exchange TRƯỚC khi gửi reduce-only order

**Fix — Thêm section vào position-flow.md exit section:**
```markdown
### Pre-Flight Position Check (Before Reduce-Only Orders)

**Before ANY reduce-only close order (SCALE_OUT, EARLY_EXIT, DRAWDOWN_EXIT):**

1. Call `adapter.fetchOpenPositions()` to verify position exists on exchange
2. If position NOT found → skip order, mark DB closed, log reason
3. If position found → proceed with reduce-only order

**Rationale:** Prevents "ReduceOnly Order is rejected" errors when position
was already closed by exchange SL before system could process it.
```

### [ ] T-16: Update `docs/index.md` §6 Known Issues

**Problem:** Known Issues section stale — 3 issues đã fix, 2 issues mới chưa có

**Fix — Update bảng Known Issues:**
```markdown
| Issue | Status | Impact |
|-------|--------|--------|
| SL=0 entries (11 trades, -23.5% avg) | **OPEN — Fix planned T-01** | Critical |
| ATR multipliers too wide (5.0x for low score) | **OPEN — Fix planned T-02** | Critical |
| Fee tracking = $0 (1313 trades) | **OPEN — Fix planned T-03** | High |
| Ghost records (24 exit_reason=OPEN) | **OPEN — Fix planned T-05** | Medium |
| Reduce-only rejected | **OPEN — Fix planned T-06** | Medium |
| Profit protection loop | **FIXED** (2026-05-24) | — |
| Ghost positions UNKNOWN symbol | **FIXED** | — |
| ReconcileWorker infinite recovery | **FIXED** | — |
```

### [ ] T-17: Refresh `backend/docs/soc_state.md`

**Problem:** Stale từ 2026-05-05 — cycle #32, memory 266MB

**Fix — Refresh với current state:**
- Cycle: latest
- Memory: 390MB
- Open positions: 1 (GENIUSUSDT SHORT)
- Active incidents: Update with current issues
- Balance: ~$72

### [ ] T-18: Update `backend/docs/enhanced-exit-system-plan.md`

**Problem:** Plan v2.0 không có reduce-only fix + fee tracking

**Fix — Thêm section:**
```markdown
### Issue 5: Reduce-Only Order Rejection (NEW)
- Symptom: binance code -2022 "ReduceOnly Order is rejected"
- Root Cause: System tries to close position already closed by exchange SL
- Fix: Pre-flight position check before any reduce-only order
- Status: OPEN — Fix planned T-06

### Issue 6: Fee Tracking Missing (NEW)
- Symptom: All trades have total_fees_usdt = 0
- Root Cause: Hardcoded '0' in executorV3.logTradeToDb() and tradeRepo.updateExit()
- Fix: Parse fee from Binance order response
- Status: OPEN — Fix planned T-03
```

---

## ✅ DEPLOYMENT CHECKLIST

Mỗi task sau khi code xong:

```
□ Unit tests pass (npm test)
□ TypeScript compile clean (npm run compile)
□ Code review (nếu có agent review)
□ Commit với message rõ ràng
□ Deploy (./scripts/stop.sh && ./scripts/start.sh)
□ Health check OK (curl localhost:3101/health)
□ Monitor 5 cycles → no errors
□ Verify metric improved
□ Update this file: [ ] → [x]
```

---

## 📈 SUCCESS CRITERIA

| Metric | Current | Target |
|--------|---------|--------|
| STOP_LOSS avg loss | -28.33% | < -10% |
| SL=0 trades | 11 | 0 |
| Ghost records | 24 | 0 |
| Fee tracking | 0% | 100% |
| Reduce-only errors | Many | 0 |
| Win rate | 55.2% | > 60% |
| Avg RR ratio | ~1:1 | > 2:1 |
| Daily PnL | Negative | Positive |
| Balance | $72.40 | Growth trend |

---

## 🔄 PROGRESS TRACKING

<!-- Update sau mỗi task hoàn thành -->

| Task | Status | Completed Date | Notes |
|------|--------|---------------|-------|
| T-01 | [x] | 2026-06-03 | SL validation gate: block entry when SL=0, NaN, >15%, <0.5% |
| T-02 | [x] | 2026-06-03 | ATR multipliers reduced (2.0/1.5/1.0), 5% absolute hard cap |
| T-03 | [x] | 2026-06-03 | Fee tracking: CreateOrderResult.feeUsdt, binanceAdapter.extractFeeUsdt, executorV3 pass through |
| T-04 | [ ] | | SLGuardian verify SL order on exchange |
| T-05 | [ ] | | Cleanup 24 ghost records |
| T-06 | [x] | 2026-06-03 | Pre-flight position check before reduce-only orders (all 3 exit methods) |
| T-07 | [ ] | | TradeHistorySyncV3 match logic |
| T-08 | [ ] | | Entry quality gate |
| T-09 | [ ] | | RR ratio enforcement 1:2 minimum |
| T-10 | [ ] | | Dynamic position sizing |
| T-11 | [ ] | | Enhanced SOC monitoring metrics |
| T-12 | [ ] | | Docs: entry-flow.md SL spec |
| T-13 | [ ] | | Docs: trade-history-sync.md fee gap |
| T-14 | [ ] | | Docs: reconciliation.md ghost records |
| T-15 | [ ] | | Docs: position-flow.md pre-flight check |
| T-16 | [ ] | | Docs: index.md known issues |
| T-17 | [ ] | | Docs: soc_state.md refresh |
| T-18 | [ ] | | Docs: enhanced-exit-system-plan.md |

---

*File này được tạo tự động bởi SOC Cycle. Update progress sau mỗi task.*
