# Daily PnL Calculation — Specification

> **Created:** 2026-06-08  
> **Author:** Jonathan  
> **Status:** ✅ Spec defined (implementation pending)

---

## Problem

Daily PnL was calculated by summing individual trade `pnlPct` values. This is mathematically incorrect because:
- Each trade has different margin/base amount
- Adding percentages of different bases produces meaningless results
- Result doesn't reflect actual balance growth

---

## Correct Calculation

### Formula

```
dailyPnlPct = (currentBalance - balanceAtStartOfDay) / balanceAtStartOfDay × 100
```

**OR** (fallback when balance snapshot not available):

```
dailyPnlPct = SUM(net_pnl_usdt for all trades today) / balanceAtStartOfDay × 100
```

### Key Difference

| Method | Formula | Correct? |
|--------|---------|----------|
| **Old (WRONG)** | `Σ(trade.pnlPct)` — sum of individual % | ❌ |
| **New (CORRECT)** | `(balance_now - balance_start) / balance_start × 100` | ✅ |

### Example

```
Balance at start of day: $70.00
Trade 1: +$1.50 (pnlPct = 12%)
Trade 2: -$0.30 (pnlPct = -8%)
Trade 3: +$0.80 (pnlPct = 5%)

Old method: 12 + (-8) + 5 = +9%  ← WRONG
New method: (71.00 - 70.00) / 70.00 × 100 = +1.43%  ← CORRECT
```

---

## Implementation Requirements

### 1. Balance Snapshot at Start of Day

- Capture balance at 00:00 Asia/Ho_Chi_Minh (UTC+7)
- Store in `balance_snapshots` table with `snapshot_type = 'daily'`
- Use this as `balanceAtStartOfDay` reference

### 2. Track Daily Trades

- Accumulate `SUM(net_pnl_usdt)` for all closed trades in current day
- Do NOT accumulate `pnlPct` — that's the bug

### 3. Timezone

- Use **Asia/Ho_Chi_Minh (UTC+7)** for daily boundaries
- NOT UTC — current code uses `new Date().toISOString().slice(0,10)` which is UTC

### 4. Display Format

```
Daily PnL: +$1.00 (+1.43%)
Trades: 15 (10 wins, 5 losses)
Start Balance: $70.00
Current Balance: $71.00
```

---

## Edge Cases

| Scenario | Handling |
|----------|----------|
| No balance snapshot available | Fallback to SUM(net_pnl_usdt) / estimated_balance |
| Recovery trades (unknown PnL) | Exclude from daily PnL calculation |
| External trades (manual) | Include in daily PnL |
| Balance change from non-trade (deposit/withdrawal) | Flag separately, exclude from trading PnL |

---

## Related Files

- `backend/src/controller.ts` — dailyPnlPct calculation (needs fix)
- `docs/database/index.md` — `balance_snapshots` table definition
- `docs/plans/daily-pnl-fee-fix-plan.md` — Phase 2: implementation plan
