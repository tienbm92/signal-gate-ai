# Daily PnL Calculation

> Created: 2026-06-08 | Last Updated: 2026-06-08

## Algorithm

Daily PnL is calculated by **accumulating USDT values** from individual trades, NOT by summing percentage values.

### Correct Method (After Fix)
```
dailyPnlUsdt = SUM(pnl_usdt for all trades today)
dailyPnlPct = dailyPnlUsdt / startingBalance * 100
```

### Incorrect Method (Before Fix)
```
dailyPnlPct = SUM(pnlPct for all trades today)  ← WRONG!
```

**Why the old method was wrong:** Each trade has a different base margin, so summing percentages is mathematically meaningless. Example: Trade A +12% on $2, Trade B -8% on $3 → sum = +4% (meaningless).

## Implementation

- `dynamicPerformanceAdjuster.ts` uses `SUM(net_pnl_usdt)` with VN timezone (Asia/Ho_Chi_Minh) for daily boundaries
- Fallback balance calculation when no daily snapshot exists: `startBalance = currentBalance - dailyPnl`
- Controller display changed from `XX.XX%` to `$XX.XX USDT`

## Related Files

- `src/config/dynamicPerformanceAdjuster.ts` — daily PnL query
- `dist/controller.js` — performance endpoint
