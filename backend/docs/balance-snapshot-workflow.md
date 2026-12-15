# Balance Snapshot Workflow

> Created: 2026-06-08 | Last Updated: 2026-06-08

## Purpose

Record balance snapshots at regular intervals to track balance changes over time and calculate accurate daily PnL percentages.

## Table Schema

```sql
CREATE TABLE balance_snapshots (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id),
  exchange text,
  total_balance_usdt numeric(12,2) NOT NULL,
  available_usdt numeric(12,2) NOT NULL,
  unrealized_pnl_usdt numeric(12,2) DEFAULT 0,
  peak_balance_usdt numeric(12,2) DEFAULT 0,
  drawdown_from_peak_pct numeric(8,4) DEFAULT 0,
  snapshot_type text DEFAULT 'cycle',
  created_at text DEFAULT now()
);
```

## Workflow

1. **Cycle execution** — After each trading cycle, fetch current balance from exchange
2. **Record snapshot** — INSERT into `balance_snapshots` with snapshot_type='cycle'
3. **Daily snapshot** — At start of each day (VN timezone), record snapshot_type='daily'
4. **PnL calculation** — Use first daily snapshot as starting balance for daily PnL%

## Integration

- Called from main cycle loop after balance fetch
- Uses direct SQL INSERT
- Errors are caught and logged (non-fatal)

## Related Files

- `dist/controller.js` line 1610 — `recordBalanceSnapshot()` call
- `src/db/migrations/0000_init.sql` — table schema
- `src/config/dynamicPerformanceAdjuster.ts` — reads balance_snapshots for daily PnL
