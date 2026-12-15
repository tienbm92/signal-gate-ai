# Balance Snapshot Workflow — Spec

> **Created:** 2026-06-08
> **Issue:** `balance_snapshots` table exists (0 rows) but no code writes to it
> **Fix:** Implement snapshot recording at cycle + daily boundaries

---

## Purpose

Balance snapshots provide:
1. **Daily PnL calculation** — `(balance_end - balance_start) / balance_start × 100`
2. **Drawdown monitoring** — track peak balance and drawdown %
3. **Performance charts** — balance over time for user dashboard
4. **Audit trail** — reconcile trade PnL vs actual balance changes

---

## Table Schema

`balance_snapshots` table (from `docs/database/index.md`):

| Column | Type | Notes |
|--------|------|-------|
| `id` | TEXT (PK) | `snap-{timestamp}` |
| `user_id` | TEXT (FK → users) | Owner |
| `exchange` | TEXT | NULL = tổng tất cả exchanges |
| `total_balance_usdt` | DECIMAL(12,2) | Tổng balance |
| `available_usdt` | DECIMAL(12,2) | Available balance |
| `unrealized_pnl_usdt` | DECIMAL(12,2) | Default 0 |
| `peak_balance_usdt` | DECIMAL(12,2) | Peak balance đạt được |
| `drawdown_from_peak_pct` | DECIMAL(8,4) | Drawdown % từ peak |
| `snapshot_type` | TEXT | `'cycle'` / `'daily'` / `'hourly'` |
| `created_at` | TEXT | NOW() |

---

## Snapshot Recording Workflow

### 1. Cycle Snapshot — Every Trading Cycle

**Trigger:** End of each trading cycle (after all positions managed, entries processed)

**Where:** `controller.ts` — end of cycle handler

**Implementation:**
```typescript
async recordCycleSnapshot(): Promise<void> {
  try {
    const balance = await this.adapter.fetchBalance('USDT');
    const total = parseFloat(balance.total);
    const free = parseFloat(balance.free ?? '0');
    
    // Calculate peak and drawdown
    const lastPeak = await this.db.select({ peak: balanceSnapshots.peakBalanceUsdt })
      .from(balanceSnapshots)
      .where(eq(balanceSnapshots.userId, 'default'))
      .orderBy(desc(balanceSnapshots.createdAt))
      .limit(1);
    
    const currentPeak = lastPeak.length > 0 
      ? Math.max(parseFloat(lastPeak[0].peak), total)
      : total;
    const drawdown = currentPeak > 0 ? ((total - currentPeak) / currentPeak) * 100 : 0;
    
    await this.db.insert(balanceSnapshots).values({
      id: `snap-cycle-${Date.now()}`,
      userId: 'default',
      exchange: 'binance',
      totalBalanceUsdt: String(total),
      availableUsdt: String(free),
      unrealizedPnlUsdt: '0',  // No open positions at cycle end
      peakBalanceUsdt: String(currentPeak),
      drawdownFromPeakPct: String(drawdown),
      snapshotType: 'cycle',
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    logWarn(`[Controller] Failed to record cycle snapshot: ${err}`);
  }
}
```

**Frequency:** Every 15-30 minutes (per cycle)

### 2. Daily Snapshot — At 00:00 VN Time

**Trigger:** `checkDailyReset()` detects new day

**Where:** `controller.ts` — inside `checkDailyReset()`

**Implementation:**
```typescript
// Inside checkDailyReset(), after detecting new day:
await this.recordDailySnapshot();

async recordDailySnapshot(): Promise<void> {
  try {
    const balance = await this.adapter.fetchBalance('USDT');
    const total = parseFloat(balance.total);
    const free = parseFloat(balance.free ?? '0');
    
    // Calculate peak and drawdown from last 24h of cycle snapshots
    const yesterdayCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const recentSnapshots = await this.db.select({
      peak: balanceSnapshots.peakBalanceUsdt,
      total: balanceSnapshots.totalBalanceUsdt
    })
    .from(balanceSnapshots)
    .where(and(
      eq(balanceSnapshots.userId, 'default'),
      gte(balanceSnapshots.createdAt, yesterdayCutoff)
    ))
    .orderBy(desc(balanceSnapshots.peakBalanceUsdt))
    .limit(1);
    
    const currentPeak = recentSnapshots.length > 0
      ? Math.max(parseFloat(recentSnapshots[0].peak), total)
      : total;
    const drawdown = currentPeak > 0 ? ((total - currentPeak) / currentPeak) * 100 : 0;
    
    await this.db.insert(balanceSnapshots).values({
      id: `snap-daily-${Date.now()}`,
      userId: 'default',
      exchange: 'binance',
      totalBalanceUsdt: String(total),
      availableUsdt: String(free),
      unrealizedPnlUsdt: '0',
      peakBalanceUsdt: String(currentPeak),
      drawdownFromPeakPct: String(drawdown),
      snapshotType: 'daily',
      createdAt: new Date().toISOString(),
    });
    
    // Also set as start-of-day balance for daily PnL calculation
    this.startOfDayBalance = total;
  } catch (err) {
    logWarn(`[Controller] Failed to record daily snapshot: ${err}`);
  }
}
```

### 3. Hourly Snapshot (Optional — Enable for Production)

**Trigger:** Every hour via cron

**Where:** Separate cron job or scheduler

**Frequency:** 24x per day

---

## Peak & Drawdown Calculation

**Peak balance:** Maximum `total_balance_usdt` seen across all snapshots

**Drawdown:** `(current_balance - peak_balance) / peak_balance × 100`

**Logic:**
1. On each snapshot, query the highest `peak_balance_usdt` from all previous snapshots
2. `currentPeak = Math.max(previousPeak, currentBalance)`
3. `drawdown = (currentBalance - currentPeak) / currentPeak × 100`
4. Store both `peak_balance_usdt` and `drawdown_from_peak_pct` in the snapshot

---

## Archive Policy

| Snapshot Type | Keep | Archive |
|---------------|------|---------|
| `cycle` | 7 days | After 180 days → PURGE |
| `daily` | 1 year | After 1 year → cold storage |
| `hourly` | 30 days | After 180 days → PURGE |

**Archive command (run daily):**
```sql
-- Archive old cycle snapshots (keep only daily aggregates)
INSERT INTO balance_snapshots_archive
SELECT * FROM balance_snapshots
WHERE snapshot_type = 'cycle' AND created_at < NOW() - INTERVAL '180 days';

DELETE FROM balance_snapshots
WHERE snapshot_type = 'cycle' AND created_at < NOW() - INTERVAL '180 days';
```

---

## Integration Points

| Component | Integration |
|-----------|-------------|
| `controller.ts` | Record cycle + daily snapshots |
| `dailyPnlCalculation` | Use daily snapshot as start-of-day balance |
| `soc-position-monitoring` | Check drawdown alerts |
| `performance-learning` | Use balance history for performance analysis |
| User dashboard (future) | Display balance chart, drawdown, daily PnL |

---

## Current Status

- ✅ Table exists in database
- ✅ Schema documented in `docs/database/index.md`
- ❌ **No code writes to this table** — 0 rows as of 2026-06-08
- ❌ **Fix needed:** Implement snapshot recording in controller

---

## Related

- [`docs/database/index.md`](../database/index.md) — table definition
- [`docs/operations/daily-pnl-calculation.md`](daily-pnl-calculation.md) — daily PnL uses balance snapshots
- [`docs/plans/daily-pnl-fee-fix-plan.md`](../plans/daily-pnl-fee-fix-plan.md) — Phase 4.2: Implement balance snapshot system
- `backend/src/controller.ts` — where snapshots should be recorded
