# Score System V2.1 — Deploy Milestone

> **Deploy time:** 2026-07-13 23:15 ICT (16:15 UTC)
> **Commits:** 92a06be, 3fc5932, 8b72750
> **Branch:** feature/v2-revamp

## Changes Deployed

| # | Change |
|---|--------|
| 1 | Evidence weights rebalance (MACD↑ 18%, Volume↓ 5%) |
| 2 | Gate threshold 7→5 floor, regime SIDEWAYS=6 |
| 3 | Signal detection relaxed (45/60/1.8) |
| 4 | Volume capped at 1pt |
| 5 | Entry tier min_score 50→40 |
| 6 | Symbol blacklist (5 symbols) |
| 7 | 100% unit test coverage for gateScoring |

## WR Tracking

```sql
-- Trades since deploy
SELECT COUNT(*) as trades,
  SUM(CASE WHEN net_pnl_usdt > 0 THEN 1 ELSE 0 END) as wins,
  ROUND(100.0 * SUM(CASE WHEN net_pnl_usdt > 0 THEN 1 ELSE 0 END) / NULLIF(COUNT(*), 0), 1) as wr,
  ROUND(SUM(net_pnl_usdt), 2) as total_pnl
FROM trades
WHERE closed_at >= '2026-07-13T16:15:00Z';
```

## Baseline (pre-deploy)

| Metric | Value |
|--------|-------|
| 7d WR | 51.0% |
| 30d WR | 46.1% |
| 30d PnL | +$35.78 |
