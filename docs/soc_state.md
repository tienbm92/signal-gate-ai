# SOC State — Signal Gate AI

> **Updated**: 2026-05-05T00:40:00Z
> **Cycle**: #32 — SOC monitoring ACTIVE
> **Monitoring**: ACTIVE — CronCreate `*/5 * * * *` (5m interval, Active state: 1 pos + 3 pending)
> **Fix applied**: ReconcileWorker side mismatch (INC-009) — using adapter data

---

## Current State

| Metric | Value | Since |
|--------|-------|-------|
| System status | ✅ Healthy (monitoring active) | 2026-05-05 00:40 |
| Memory | ~266 MB | Stable |
| Open positions | 1 (DOGE/USDT:USDT LONG, HOLD, entry=0.11029) | Recovered correctly |
| Pending predictions | 3 | Being processed |
| Cronjob monitoring | ACTIVE — */5 * * * * | Auto-expires 2026-05-12 |
| Error rate | 0 errors/hour | Clean after restart |
| Trade insights | 30 | — |
| Distilled rules | 0 | Pipeline idle (no new closed trades) |

---

## Active Incidents

### INC-003: 0 Distilled Rules
- **Severity**: LOW
- **Since**: System start
- **Root cause**: No new trades closed → learning pipeline has no fresh data to distill
- **Impact**: System not learning from recent trades
- **Status**: Expected when no positions active
- **Fix needed**: Will auto-resolve when positions close and trigger forensic analysis

### INC-004: CLUSDT Entry Failure (TradFi-Perps Agreement)
- **Severity**: LOW
- **Since**: First CLUSDT prediction
- **Root cause**: CLUSDT on Binance requires TradFi-Perps agreement signed — account hasn't signed it
- **Impact**: EntryWorker fails every cycle when CLUSDT qualifies — now SKIPPED (blocklist added)
- **Status**: Mitigated — CLUSDT added to TRADEFI_SYMBOLS blocklist in EntryWorker
- **Fix needed**: Sign agreement on Binance OR remove CLUSDT from prediction pipeline

### INC-009: DOGE Infinite Re-Recovery Loop (CRITICAL)
- **Severity**: HIGH
- **Since**: 2026-05-04 18:00
- **Root cause**: Binance has DOGE LONG (906 contracts), but DB recovered 4 SHORT positions → side mismatch → no match → ReconcileWorker recovers new SHORT every 1h cooldown cycle
- **Impact**: 4 recovered positions created in 6.5h, each force-closed by SLGuardian with "Margin is insufficient" (wrong side close rejected by Binance)
- **Status**: FIXED — MAX_RECOVERY_COUNT=3 added to ReconcileWorkerV3; SLGuardianV3 now marks CLOSE_FAILED instead of CLOSED
- **Fix needed**: Manually close DOGE LONG on Binance if still open; stale DOGE/USDT:USDT positions in DB already CLOSED/CLOSE_FAILED

---

### INC-007: Recovered Orphaned Positions Exit TIME_STOP Every Cycle
- **Severity**: LOW (log noise)
- **Since**: 2026-05-04 ~07:12
- **Root cause**: ReconcileWorker recovered ZEC position multiple times before dedup fix; each recovery creates a position without prediction/thesis data → PositionWorker exits via TIME_STOP immediately
- **Impact**: 4 TIME_STOP exits logged per PositionWorker cycle
- **Status**: Known — recovery dedup fix applied; stale positions need manual cleanup
- **Fix needed**: DELETE stale recovered positions from PostgreSQL, or let them accumulate TIME_STOP exits until exchange position actually closes

---

## Resolved Incidents

### INC-001: TradeHistorySyncV3 Cursor File Not Created
- **Resolved**: 2026-05-04 07:07
- **Fix**: `tradeHistorySyncV3.ts` — Write cursor even when 0 trades fetched; early return path also writes cursor

### INC-002: PositionWorkerV3 SQLite/PostgreSQL Mismatch
- **Resolved**: 2026-05-04 07:07
- **Fix**: `positionRepository.ts` — Added 'RECOVERED' + 'HOLD' states to `findOpenByUserId()` query

### INC-005: PositionWorkerV3 "Positions NOT being monitored" Error Storm
- **Resolved**: 2026-05-04 07:15
- **Fix**: Same as INC-002 — Added 'HOLD' state to `findOpenByUserId()`. PositionWorker now finds recovered positions.

### INC-006: Cronjob Monitoring Stopped
- **Resolved**: User requested — intentional stop
- **Status**: User will restart manually when ready

### INC-008: ReconcileWorker Infinite Recovery Loop
- **Resolved**: 2026-05-04 07:14
- **Fix**: `positionRepository.ts` — Added `findRecentBySymbol()` method; `reconcileWorkerV3.ts` — Check for recently recovered positions before creating new recovery
- **Root cause**: Recovered position → StateMachine transitions to HOLD → PositionWorker exits via TIME_STOP → Next cycle: ReconcileWorker sees exchange position but DB has no open match → recovers again → infinite loop

---

## Resolved Incidents

### INC-R001: TradeHistorySyncV3 FK Constraint Violation
- **Resolved**: 2026-05-03
- **Fix**: `createSyntheticPosition()` now uses `insertRecoveredPosition()` (creates dummy prediction first); trade insert uses `predictionId: null` (nullable FK)

---

## Position History

| Timestamp | Event | Balance |
|-----------|-------|---------|
| 2026-05-03 ~23:36 | ReconcileWorker recovered PENGU SHORT from exchange | — |
| 2026-05-04 ~03:19 | PENGU position closed on exchange (balance used went $102→$0) | — |
| 2026-05-04 ~05:00 | New position opened on Binance (collateral ~$100) — symbol unknown | $108.83 |
| 2026-05-04 05:02-06:45 | Position held, balance fluctuates $108.07-$109.24 | — |
| 2026-05-04 ~06:17 | PositionWorker starts logging "Positions NOT being monitored" every 60s | — |
| 2026-05-04 06:21 | EntryWorker rejects BSBUSDT (SL distance 11.08% > 5% max) | — |
