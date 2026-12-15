# Safety Module — safety/

> Pre-flight checks, budget tracking, event-driven position evaluation triggers.
> Đảm bảo Golden Rules: SL bắt buộc, max leverage, max position size.

---

## Files

| File | Lines | Mô tả |
|------|:-----:|--------|
| `preFlight.ts` | 125 | 7 pre-trade safety checks |
| `limits.ts` | 272 | BudgetTracker + Rate Limiter (sliding window + 429 backoff) |
| `positionTracker.ts` | 266 | Event-driven AI eval trigger system |

---

## Pre-Flight Checks (`preFlight.ts`)

Chạy TRƯỚC mỗi trade execution. **ANY fail → BLOCK**.

| # | Check | Config Source | Mô tả |
|---|-------|--------------|--------|
| 1 | Max open positions | `safety.maxOpenPositions` | Giới hạn số positions đồng thời |
| 2 | Daily loss limit | `safety.dailyLossLimitPct` | Dừng trade khi thua quá % |
| 3 | Max leverage | `safety.maxLeverage` | Leverage cap (recommend ≤5x) |
| 4 | Stop-loss required | `safety.stopLossRequired` | SL bắt buộc — Golden Rule #1 |
| 5 | Max trades/day | `safety.maxTradesPerDay` | Tránh over-trading |
| 6 | Duplicate position | Runtime check | Block nếu đã có same-side position trên symbol |
| 7 | Testnet mode | `safety.testnetFirst` | Info only — ghi nhận đang chạy testnet (conditional) |

### Usage

```typescript
const preFlight = new PreFlightCheck(config.trading.safety);
const result = preFlight.check(decision, openPositions, dailyPnlPct, dailyTradeCount);
if (!result.passed) {
    // BLOCK execution — log blocked reason
    logWarn(`[PreFlight] ${result.blockedReason}`);
    // result.checks[] chứa chi tiết từng check: {name, passed, message}
}
```

---

## Budget Tracker (`limits.ts`)

Track premium LLM calls — prevent overspending. Persist counters to JSON file (survive restart).

| Config | Default | Mô tả |
|--------|---------|--------|
| `dailyPremiumLimit` | 50 | Max premium calls/ngày |
| `monthlyPremiumWarning` | 800 | Warning threshold |
| `monthlyPremiumHardStop` | 1000 | Hard stop — chuyển free |

### Flow

```
Agent cần premium model
    │
    ▼
BudgetTracker.canUsePremium()
    ├── Còn budget → ✅ approve
    └── Hết budget (daily hoặc monthly hard stop) → ❌ fallback free model
    │
    ▼
BudgetTracker.recordPremiumCall()
    └── Increment counter → persist to data/budget_counters.json
```

### Key Methods

| Method | Mô tả |
|--------|--------|
| `canUsePremium()` | Check daily + monthly limits |
| `recordPremiumCall()` | Increment + persist + warn nếu gần limit |
| `getSnapshot()` | → `BudgetSnapshot` cho /status command |
| `formatStatus()` | Human-readable budget string |
| `loadFromDisk()` | Restore counters sau restart |

### Persistence

```
data/budget_counters.json (gitignored)
{
    date: "2026-02-12",      // reset daily
    month: "2026-02",        // reset monthly
    today: 23,
    thisMonth: 412
}
```

---

## Rate Limiter — Sliding Window (`limits.ts`)

> BudgetTracker CŨNG quản lý rate limiting cho TẤT CẢ LLM calls (không chỉ premium).

### Constants

| Constant | Value | Mô tả |
|----------|-------|--------|
| `MAX_REQUESTS_PER_MINUTE` | 60 | Rate limit (conservative) |
| `THROTTLE_THRESHOLD` | 45 | Bắt đầu throttle nhẹ |

### Adaptive Delay Flow

```
Trước mỗi LLM call:
    │
    ├── consecutive429 > 0?
    │   → Exponential backoff: 2s → 4s → 8s → ... (max 60s)
    │
    ├── RPM ≥ 60 (max)?
    │   → Đợi đến khi slot cũ nhất hết hạn (sliding window)
    │
    ├── RPM ≥ 45 (throttle)?
    │   → Delay tuyến tính 1-5s (ratio-based)
    │
    └── RPM < 45 → 0ms delay (bình thường)
```

### Rate Limiter Methods

| Method | Mô tả |
|--------|--------|
| `recordLLMCall()` | Ghi timestamp vào sliding window (60s window) |
| `record429()` | Increment consecutive 429 counter |
| `reset429()` | Reset khi call thành công |
| `getAdaptiveDelayMs()` | → delay ms trước call tiếp theo |
| `getRequestsLastMinute()` | → số requests trong 60s gần nhất |
| `isThrottling()` | → boolean: đang throttle? |

---

## Position Tracker (`positionTracker.ts`)

> **Event-driven AI evaluation** — thay vì timer cố định 60s, AI chỉ evaluate khi CÓ LÝ DO.

### Trigger Types

| Trigger | Threshold | Urgent? | Mô tả |
|---------|-----------|:-------:|--------|
| `PNL_DRAWDOWN` | -3% | ✅ | PnL giảm nhanh |
| `PNL_TARGET` | +5% | ❌ | Đạt target lợi nhuận |
| `PNL_CHANGE` | ±1.0% change | ❌ | PnL thay đổi đáng kể |
| `PRICE_SPIKE` | ±2% move | ❌ | Giá di chuyển nhanh |
| `BREAKING_NEWS` | — | ✅ | HIGH impact news |
| `NEW_POSITION` | — | ✅ | Position mới xuất hiện |
| `POSITION_GONE` | — | ✅ | Position biến mất (SL/TP hit?) |
| `SCAN_CYCLE` | — | ❌ | Mỗi scan cycle bình thường |
| `MANUAL` | — | ✅ | User trigger manual eval |

### Throttle Logic

```
checkTriggers(currentPositions, pendingSymbols)
    │
    ├── Urgent triggers (DRAWDOWN, NEWS, NEW, GONE, MANUAL)
    │   → Bypass throttle → shouldEval = true
    │
    └── Non-urgent triggers
        ├── timeSinceLastEval < 5 phút → shouldEval = false
        └── timeSinceLastEval ≥ 5 phút → shouldEval = true
```

### Key Methods

| Method | Mô tả |
|--------|--------|
| `checkTriggers(positions, pending)` | → `EvalTriggerResult { shouldEval, reasons, affectedSymbols }` |
| `recordEvalCompleted(positions)` | Snapshot state, reset breaking news |
| `notifyBreakingNews(symbols)` | Register breaking news → trigger next check |
| `triggerManualEval()` | Force eval flag |
| `formatStatus()` | Human-readable status string |

### Integration

```
Controller (scan cycle)
    │
    ├── PositionTracker.checkTriggers()
    │   ├── shouldEval → evaluatePositions() (AI)
    │   └── !shouldEval → skip, save LLM cost
    │
    └── PositionTracker.recordEvalCompleted()
        (after AI eval done)

NewsBackgroundService
    │
    └── onBreakingNews → PositionTracker.notifyBreakingNews()
```

---

## Config Defaults

```typescript
{
    minEvalIntervalMs: 300_000,     // 5 phút throttle
    pnlChangeThreshold: 1.0,       // ±1.0% PnL change
    priceSpikeThreshold: 2.0,      // ±2% price move
    pnlDrawdownThreshold: 3.0,     // -3% drawdown
    pnlTargetThreshold: 5.0,       // +5% target
}
```
