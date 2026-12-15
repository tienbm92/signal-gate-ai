# Daily PnL & Fee Fix Plan

> Created: 2026-06-08 | Completed: 2026-06-08

## Bugs Fixed

### Bug #1: Daily PnL Calculation — WRONG ALGORITHM 🔴
- **Problem:** `controller.ts` calculated `dailyPnlPct` by SUMMING individual trade pnlPct values
- **Fix:** Changed to `dailyPnlPct += pnlUsdt` (USDT accumulation)
- **Result:** Display changed from `XX.XX%` to `$XX.XX USDT`

### Bug #2: Fee Tracking — BROKEN AT 3 LEVELS 🔴
1. **binanceAdapter.ts** hardcoded `fee: 0` in placeOrder and closePosition
2. **All exit paths** never passed `exitFeeUsdt` to `tradeRepo.updateExit()`
3. **tradeRepository** `netPnlUsdt = pnlUsdt` (no fee deduction)

**Fix:**
- `binanceAdapter.ts`: Added `extractFeeFromFills()` and `extractFeeAsset()` functions
- `exitManagerV3.ts`: All 6 exit paths now capture and pass `exitFeeUsdt`
- `positionWorkerV3.ts`: All 6 exit paths now pass `exitFeeUsdt`
- `tradeRepository.ts`: Added `calculateNetPnlUsdt()` — `netPnlUsdt = pnlUsdt - fees`

### Bug #3: Recovery Trade PnL — 0 PnL but negative pnlPct 🟡
- **Problem:** 27 trades with pnl_usdt = 0 but pnlPct = -3% to -11%
- **Fix:** Still contributed to dailyPnlPct sum (compounded Bug #1) — fixed by Bug #1 fix

## Test Coverage
- **19 unit tests pass:**
  - 13 tests for `extractFeeFromFills()` and `extractFeeAsset()`
  - 6 tests for `calculateNetPnlUsdt()`

## Database Impact
- Total fees across all trades: ~$52 USDT
- Real net PnL: $35.46 (was reporting $79.30 gross — 55% overestimate)
- Fee tracking: 1,402/1,962 trades updated (71%)

## Git Commits
1. `5cd9073` — fix: fee tracking + daily PnL calculation (Phase 1 complete)
   - 15 files changed, 1626 insertions, 61 deletions
2. `2f795c7` — fix: add exitFeeUsdt to all remaining recovery exit paths
   - 2 files changed, 28 insertions, 3 deletions

## Remaining Work
- Historical fee backfill for ALL trades (327 still have 0 fees)
- Balance snapshot daily recording (not working)
- Production readiness: user approval flow, admin dashboard
