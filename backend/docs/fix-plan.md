# Signal Gate — Critical Fix Plan

Created: 2026-06-07 by Lisa (orchestrator)
Context: Investigation revealed 5 bugs causing balance drain + system misbehavior

## Root Causes Identified

1. **Performance Tier OR→AND Logic Bug** — `dynamicPerformanceAdjuster.ts` uses OR logic so bad performance matches best tier → rewards losing with easier entries
2. **Missing Symbol Validation** — `reconcileWorkerV3.ts` creates ghost positions for invalid symbols like "USDT"
3. **Gate Score Not Propagated to Exits** — `exitManagerV3.ts` gets `undefined` gateScore → always uses LOW tier thresholds
4. **Daily Loss Guard Balance Query Issue** — fallback may produce wrong numbers
5. **Score-config Thresholds Too Aggressive** — excellent tier wrMin=0.65 unrealistic, consecLossMax=0 too strict

## Tasks

- [x] **Task 1**: Fix tier matching OR→AND logic | `src/config/dynamicPerformanceAdjuster.ts` | Impact: Critical
- [x] **Task 2**: Add symbol validation in ReconcileWorkerV3 | `src/workers/reconcileWorkerV3.ts` | Impact: Critical
- [x] **Task 3**: Fix gate score propagation to ExitManagerV3 | `src/workers/positionWorkerV3.ts` | Impact: Major
- [x] **Task 4**: Fix dailyLossGuard balance query fallback | `src/config/dailyLossGuard.ts` | Impact: Minor
- [x] **Task 5**: Tune score-config.json thresholds | `config/score-config.json` | Impact: Critical
- [x] **Task 6**: Symbol-level circuit breaker | Already wired up (isOnExitCooldown) | Impact: Already implemented
- [x] **Task 7**: Fix reduce_only_rejected handling | Already has stillOnExchange guard | Impact: Already implemented
- [x] **Task 8**: Raise profit protection thresholds | Included in Task 5 config edit | Impact: Medium
- [x] **Task 9**: Write unit tests for Tasks 1-5 | `src/config/__tests__/dynamicPerformanceAdjuster.test.ts`, `src/config/__tests__/dailyLossGuard.test.ts`, `src/workers/__tests__/symbolValidation.test.ts` | Impact: Required

## Execution Order

Completed.
