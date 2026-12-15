# Execution Module — execution/

> Order management, trade reconciliation, pending order monitoring, E2E testing.
> Sử dụng `ccxt` Binance Futures — ISOLATED margin.

---

## Files

| File | Lines | Mô tả |
|------|:-----:|--------|
| `executor.ts` | 407 | Market/limit orders, SL/TP, emergency close |
| `slGuardianV3.ts` | — | MTF Chandelier, trailing, breakeven, emergency SL (V3) |
| `exitManagerV3.ts` | — | Central exit orchestration, dedup, score-driven close % |
| `exitThresholdResolver.ts` | — | Score → dynamic threshold mapping |
| `tradeReconciler.ts` | 224 | Phát hiện trade đã đóng, update PnL + agent correctness |
| `pendingOrderMonitor.ts` | 211 | Theo dõi limit orders chờ filled |
| `testOrder.ts` | 454 | E2E test trên Binance Futures Testnet |
| `positionScoreReEvaluator.ts` | — | Mid-position score re-evaluation |

---

## Score-Driven Exit Thresholds

> **Resolver:** `backend/src/config/exitThresholdResolver.ts`
> **Deployed:** 2026-05-18, trust-based inversion added 2026-07-06

All exit thresholds are resolved dynamically from gate score via `config/score-config.json → dynamicAdjustments.exitThresholds`:

```
getExitThresholds(gateScore) → {
  emergencySlPct,        // -4% (low score) to -8% (high score)
  drawdownExitPct,       // 3% to 8% from peak
  positionAgeGuardMin,   // 5 to 15 min grace
  lockBeMinPct,          // 3% to 7% PnL
  lockBeMinTimeMin,      // 20 to 45 min
  scaleOutMinPct,        // 8% to 12% PnL
  scaleOutMinTimeMin,    // 30 to 90 min
  scaleOutClosePct,      // 30% to 50% — trust-based inversion
  staleTimeStopHours,    // 1 to 3 hours
  tightenSlTimeMin       // 1 to 4 hours
}
```

### Scale-Out Close % (Trust-Based Inversion)

> Deployed 2026-07-06. High trust = close LESS.

| Gate Score | Close % | Keep Running | Rationale |
|-----------|---------|-------------|----------|
| 7-10 (High) | 30% | 70% | High conviction — let it run |
| 5-6.9 (Mid) | 40% | 60% | Moderate trust |
| <5 (Low) | 50% | 50% | Low conviction — lock in more |

---

## ExitManagerV3 (`exitManagerV3.ts`)

Central exit decision orchestrator. All exits flow through here:

```
exitManagerV3:
  1. Receives state machine decision
  2. Resolves score-driven thresholds via exitThresholdResolver
  3. Applies exit lock (5-min dedup per reason)
  4. Calculates scale-out close % using trust-based inversion
  5. Delegates execution to slGuardianV3
  6. Logs to audit + trade_details
```

---

## OrderExecutor (`executor.ts`)

### Constructor

```typescript
new OrderExecutor({
    apiKey?: string,
    apiSecret?: string,
    testnet?: boolean,          // Default true — bắt buộc allowAutoMainnet để chạy mainnet
    allowAutoMainnet?: boolean  // Phải explicit enable
})
```

Tạo `ccxt.binance` riêng (tách instance từ Scanner) — 15s timeout.

### Key Methods

| Method | Mô tả |
|--------|--------|
| `placeMarketOrder(decision, safety, balanceUsd)` | Full flow: setMarginMode → setLeverage → market order → SL → TP |
| `placeLimitOrder(decision, safety, balanceUsd)` | Tương tự nhưng limit order, SL/TP đặt sau khi filled |
| `closePosition(symbol, side, amount)` | Market order reduceOnly |
| `emergencyClose(ccxtSymbol, action, amount)` | Đóng ngay khi SL fail |
| `fetchOpenOrders()` | Tất cả open orders (startup reconcile) |
| `checkOrderStatus(symbol, orderId)` | Trạng thái: open/closed/canceled/expired |
| `cancelOrder(symbol, orderId)` | Cancel limit order |
| `placeSLTPForFilledOrder(symbol, action, amount, SL, TP)` | Đặt SL/TP cho limit order đã filled |

### Order Flow — Market Order

```
1. Verify mainnet permission
2. Compute position size: balance × maxPositionPct%
3. Compute leverage: min(decision.leverage, safety.maxLeverage)
4. Compute amount: (positionUsd × leverage) / entryPrice
    └── amountToPrecision() (exchange markets)
5. setMarginMode('isolated')    ← Binance-specific
6. setLeverage(leverage)         ← Binance-specific
7. createOrder('market', side, amount)
8. placeSLWithRetry(3 attempts)
    ├── Success → placeTP (best-effort)
    └── Fail → emergencyClose() → return error
```

### SL Safety — Golden Rule #1

```
⚠️ KHÔNG BAO GIỜ giữ position không có SL

SL attempt 1 → fail → retry
SL attempt 2 → fail → retry
SL attempt 3 → fail → EMERGENCY CLOSE position
    ├── Close success → return { success: false, error: 'SL failed' }
    └── Close fail → ORPHAN POSITION → alert manual intervention
```

### Binance-Specific Logic

| Feature | Detail |
|---------|--------|
| `stop_market` order | Binance-specific stop loss order type |
| `take_profit_market` order | Binance-specific take profit order type |
| `stopPrice` param | Binance trigger price |
| `reduceOnly` param | Đảm bảo chỉ đóng position, không mở mới |
| Error matching | `'No need to change leverage'`, `'No need to change margin type'` |
| API delay | 500ms giữa calls (rate limit tuning) |

---

## SLGuardianV3 (`execution/slGuardianV3.ts`)

> V3 migration: Score-driven thresholds via exitThresholdResolver.
> File: `backend/src/execution/slGuardianV3.ts`

### Key Methods

| Method | Mô tả |
|--------|--------|
| `calculateMtfChandelierStop(symbol, side, entryPrice)` | MTF Chandelier calculation using tightest ATR |
| `getEmergencyThreshold(gateScore)` | Score-driven emergency SL via exitThresholdResolver |
| `getDrawdownExitThreshold(gateScore)` | Score-driven drawdown exit from peak |
| `getPositionAgeGuard(gateScore)` | Score-driven minimum age before exit |
| `setStopLoss(positionId, newSL)` | Place/replace SL on exchange |
| `trailStopLoss(positionId, chandelierSL)` | Update trailing SL if improvement > threshold |

---

## TradeReconciler (`tradeReconciler.ts`)

Chạy đầu mỗi scan cycle — phát hiện trades đã đóng.

### Logic

```
1. Lấy open trades từ SQLite (DB)
2. Lấy positions từ exchange (cached)
3. So sánh: DB trade mà KHÔNG còn position → đã đóng
4. Fetch exit price:
    ├── Strategy 1: exchange.fetchMyTrades(since=openTime)
    │   → tìm trade có reduceOnly=true, side ngược
    ├── Strategy 2: Dùng markPrice từ position
    └── Fallback: Ước tính từ PnL%
5. Update DB: exit_price, pnl_pct, closed_at
6. Update agent correctness:
    SQL: was_correct = 1 nếu vote match profitable direction
```

### Rate Limit Protection

- 300ms delay giữa reconcile calls
- fetchMyTrades: batched per symbol (không fetch all)

---

## PendingOrderMonitor (`pendingOrderMonitor.ts`)

Theo dõi limit orders chờ filled.

### Config

| Constant | Value | Mô tả |
|----------|-------|--------|
| `CHECK_INTERVAL_MS` | 30,000 | Check mỗi 30s |
| Default expiry | 4 hours | Cancel nếu chưa filled |

### Flow

```
addOrder(order) → start monitoring
    │
    ▼  (mỗi 30s)
checkAllOrders()
    │
    ├── Expired? → check exchange status trước
    │   ├── Đã filled → handle as filled (timing edge case)
    │   └── Còn open → cancelOrder() + callback
    │
    ├── exchange.checkOrderStatus()
    │   ├── 'closed' (filled) → placeSLTP → record trade
    │   │   └── SL fail + stopLossRequired → emergencyClose()
    │   ├── 'canceled' → remove + callback
    │   └── 'open' → continue monitoring
    │
    └── Error → log warning, continue next order
```

### PendingOrder Type

```typescript
interface PendingOrder {
    orderId: string;
    symbol: string;
    action: 'LONG' | 'SHORT';
    limitPrice: number;
    stopLoss: number;
    takeProfit: number;
    leverage: number;
    amount: number;
    expiresAt: number;  // timestamp
}
```

---

## PositionScoreReEvaluator (`positionScoreReEvaluator.ts`)

Mid-position score re-evaluation for dynamic threshold adjustment:

```
positionScoreReEvaluator.reEvaluate(positionId):
  1. Load current market conditions
  2. Compare with entry conditions
  3. Calculate score delta:
     - If market direction aligns more strongly → +score
     - If thesis weakening → -score
     - If new contradictory evidence → score cut
  4. Return adjusted gate score
  5. exitThresholdResolver re-resolves thresholds with new score
  6. exitManagerV3 re-evaluates exit plan
```

---

## Bootstrapping

> **Bootstrap:** `backend/src/bootstrapV3.ts` (was controller.ts in V2)
> **V3 Migration:** Bootstrap initializes all V3 components including exitManagerV3, exitThresholdResolver, positionScoreReEvaluator.

Worker cycles are driven by `positionWorkerV3.ts`, which reads gate scores, resolves thresholds via exitThresholdResolver, and delegates exits to exitManagerV3.

---

## TestOrderRunner (`testOrder.ts`)

E2E test trên **Binance Futures Testnet** — block mainnet hoàn toàn.

### 11 Steps

| Step | Mô tả |
|------|--------|
| 1 | Verify connection + balance |
| 2 | Load markets |
| 3 | Set margin ISOLATED + leverage 2x |
| 4 | Fetch price + compute min amount (~$6 notional) |
| 5 | Place market order (LONG/SHORT) |
| 6 | Verify position opened |
| 7 | Place SL (3% from entry) |
| 8 | Place TP (2% from entry) |
| 9 | Close position (cancel SL/TP + market close) |
| 10 | Verify position closed |
| 11 | Verify fetchMyTrades |

**Trigger**: `/test-order` command → `TestOrderRunner.run(symbol, side, onStep)`
**Output**: `TestOrderResult { success, steps[], summary, totalMs }`
