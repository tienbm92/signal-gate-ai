# Score-Driven Exit System — Implementation Plan

> **Created:** 2026-05-18
> **Status:** ✅ COMPLETED — Deployed 2026-05-18 (Phase 1-3), trust-based inversion deployed 2026-07-06
> **Commits:** `f2b56a8` (Phase 1-2), `b45cab9` (Phase 3), `3672fc9` (gate score scale fix), `c2511c5` (unit tests)
> **Author:** @lisa

---

## ⚠️ IMPORTANT: Threshold Values in This Doc Are OUTDATED

> **The threshold values in this plan document reflect the ORIGINAL design from May 2026.**
> **Actual deployed values are in `config/score-config.json → dynamicAdjustments.exitThresholds`.**
> Always check the config file for current values. The plan is preserved for historical context and implementation rationale.

---

## Problem

Win rate 39.9% trong 7 ngày (404 trades, net PnL -$2.96). Root cause:

1. **EMERGENCY_SL_GUARD:** 41 trades, -$10.01, **4.9% WR** — kill position quá sớm, 95% lần kill là SAI
2. **DRAWDOWN_EXIT:** ~60+ trades, phần lớn 0% WR — trigger ở mức chỉ 0.3-2% drawdown từ peak
3. **STOP_LOSS:** 3 trades, -$1.99, 0% WR
4. **STALE_GHOST_CLOSED:** 26 trades, -$0.44, 30.8% WR

Tất cả thresholds đều **HARDCODE** trong code — không phụ thuộc vào chất lượng entry (gate score).

---

## Solution: Dynamic Exit Thresholds from Gate Score

**Principle:** Entry conviction determines exit patience.
- Score cao (7-10) → conviction cao → cho position nhiều thời gian + tolerance rộng
- Score trung (5-6.9) → moderate
- Score thấp (<5) → conviction thấp → exit nhanh, bảo vệ vốn

### Exit Threshold Matrix (Historical Design — See Config for Current Values)

> **NOTE:** These are historical values. Current values → `config/score-config.json`

| Threshold | Score 7-10 | Score 5-6.9 | Score <5 |
|-----------|-----------|-------------|----------|
| **Emergency SL** | -8% | -6% | -4% |
| **Drawdown Exit** | 8% from peak | 5% from peak | 3% from peak |
| **Position Age Guard** | 15 min | 10 min | 5 min |
| **Lock BE Trigger** | 3%, 20min | 5%, 30min | 7%, 45min |
| **Scale Out Trigger** | 8%, 30min | 10%, 60min | 12%, 90min |
| **Scale Out Close %** | 30% | 40% | 50% |
| **Stale Time Stop** | 3h | 2h | 1h |
| **Tighten SL** | 4h at loss | 2h at loss | 1h at loss |

---

## Trust-Based Inversion (Deployed 2026-07-06)

> **Scale-out close % now uses trust-based inversion:**
> - **High score (7-10) → close ONLY 30%** — the system trusts its conviction, lets profits run
> - **Mid score (5-6.9) → close 40%** — moderate trust
> - **Low score (<5) → close 50%** — low conviction, lock in more profit
>
> This inverts the pre-July-2026 logic where ALL scores closed 50%. High-trust positions now keep 70% exposure running instead of 50%.

### Implementation
- `exitManagerV3.ts`: Central exit orchestrator with trust-based close % calculation
- `exitThresholdResolver.ts`: Maps gate score → `scaleOutClosePct` (30/40/50)
- `positionScoreReEvaluator.ts`: Re-evaluates score mid-position, adjusting close % dynamically
- Actual values in `config/score-config.json → dynamicAdjustments.exitThresholds.scaleOut`

---

## Changes Required

### ⚠️ RULE: Mỗi phase BẮT ĐẦU bằng việc đọc lại docs liên quan.
Không code khi chưa đọc và hiểu spec. Check off `[ ]` → `[x]` sau khi đọc.

---

### Phase 1: Config (no code changes) — ✅ DONE

- ✅ `config/score-config.json` updated với `dynamicAdjustments.exitThresholds` (3 tiers)
- ✅ `gate_score_at_entry` column added to positions table
- ✅ Zod validation pass

### Phase 2: Core Code Changes — ✅ DONE

**Files created/modified:**
- ✅ `backend/src/config/exitThresholdResolver.ts` — score-driven threshold resolution
- ✅ `backend/src/execution/slGuardianV3.ts` — emergency SL, drawdown exit, position age guard via resolver
- ✅ `backend/src/position/positionStateMachine.ts` — gateScore injected, dynamic thresholds
- ✅ `backend/src/position/pnlTracker.ts` — score-driven drawdown threshold (Phase 3)
- ✅ `backend/src/position/exitManagerV3.ts` — integrated resolver + trust-based inversion
- ✅ `backend/src/workers/entryWorker.ts` — saves gateScoreAtEntry on position creation
- ✅ `backend/src/workers/positionWorkerV3.ts` — reads gateScore, passes to state machine

**Fix:** `3672fc9` — gate score scale bug (0-100 vs 0-10 mismatch)

**Prerequisites — Đọc docs:**
- [x] `docs/architecture/scoring-system/layer6-position-management.md` — Dynamic Thresholds spec
- [x] `docs/architecture/domains/position.md` — toàn bộ, đặc biệt SLGuardian + StateTracker
- [x] `docs/architecture/position/index.md` — State Machine diagram + threshold matrix
- [x] `src/config/scoreConfigLoader.ts` — cách load + cache config
- [x] `src/execution/slGuardianV3.ts` — code hiện tại, `getEmergencyThreshold()`
- [x] `src/position/positionStateMachine.ts` — `PositionStateInput`, `determineState()`
- [x] `src/workers/entryWorker.ts` — `triggerEntry()`, vị trí tạo position
- [x] `src/workers/positionWorkerV3.ts` — `evaluatePositionStates()`, `runCycle()`
- [x] `docs/architecture/scoring-system/layer5-entry-confirmation.md` — gate score calculation

**Task 2.1: Create `src/config/exitThresholdResolver.ts`**
- Function `getExitThresholds(gateScore: number): ExitThresholds`
- Reads from score-config.json → returns appropriate tier
- Fallback: leverage-based if gateScore unavailable
- Cache config, hot-reload support

**Task 2.2: Update `src/execution/slGuardianV3.ts`**
- `getEmergencyThreshold()` — refactor để dùng exitThresholdResolver
- Add `getDrawdownExitThreshold(gateScore)` method
- Add `getPositionAgeGuard(gateScore)` method
- Replace ALL hardcoded thresholds with resolver calls

**Task 2.3: Update `src/position/positionStateMachine.ts`**
- Inject gateScore into `PositionStateInput`
- All threshold comparisons use `getExitThresholds(gateScore)`
- Update `determineState()` to use dynamic values

**Task 2.4: Update `src/workers/entryWorker.ts`**
- Save `gateScoreAtEntry` when creating position (triggerEntry)
- Pass gate score to position creation

**Task 2.5: Update `src/workers/positionWorkerV3.ts`**
- Read gateScore from position → pass to state machine
- Drawdown exit threshold → score-driven
- Time-based stale detection → score-driven

### Phase 3: Drawdown Exit Overhaul (CRITICAL) — ✅ DONE

- ✅ Drawdown exit threshold: score-driven (3-8% from peak) replacing hardcoded ~0.3%
- ✅ Position age guard before drawdown exit
- ✅ Peak PnL floor: don't exit on drawdown if peakPnl < 1%
- ✅ Unit tests: `__tests__/exitThresholdResolver.test.ts` (6/6 passed)

**Prerequisites — Đọc docs:**
- [x] `docs/architecture/domains/position.md` — PeakDrawdownTracker, Pre-SL Protections
- [x] `backend/docs/enhanced-exit-system-plan.md` — Exit prioritization chain
- [x] `src/execution/slGuardianV3.ts` — drawdown exit logic hiện tại
- [x] `src/position/pnlTracker.ts` — `calculateDynamicThreshold()`, drawdown detection
- [x] `src/domains/position/pnlZoneCalculator.ts` — zone calculation
- [x] Data: Query `exit_reason` distribution from trades table (đã có ở trên)

**Task 3.1: Fix drawdown exit in `slGuardianV3.ts`**
- Current: triggers at ~0.3% drawdown → TOO LOW, kills positions prematurely
- New: score-driven thresholds (3-8% from peak)
- Add position age guard: no drawdown exit before positionAgeGuardMin
- Add peak PnL floor: don't exit on drawdown if peakPnl < 1% (position barely moved)

**Task 3.2: Fix EMERGENCY_SL_GUARD false exits**
- Current: 4.9% WR (95% false kills)
- New: score-driven thresholds with position age guard
- Add "recovery window": if PnL recovers within 2min after crossing threshold, don't kill

### Phase 4: Testing & Validation — ✅ PARTIAL DONE

- ✅ Unit tests: exitThresholdResolver (6/6)
- ✅ Integration: deployed and running on live system
- ⏳ Backtest with 7-day replay — TODO
- ⏳ 24h testnet validation — TODO
- [x] `docs/architecture/scoring-system/layer8-outcome-tracking.md` — cách track outcomes
- [x] `docs/plans/winrate-improvement-phase2.md` — previous winrate fix attempts
- [x] Existing test files: `__tests__/` trong các module liên quan
- [x] `docs/operations/testnet-report.md` — testnet conventions

**Task 4.1: Backtest with 7-day data**
- Replay 522 trades through new thresholds
- Calculate expected WR improvement
- Verify no regression on profitable trades

**Task 4.2: Unit tests**
- Test `getExitThresholds()` for all score ranges
- Test state machine transitions with different scores
- Test drawdown exit with score-driven thresholds

**Task 4.3: Integration test**
- Run on testnet with live market for 24h
- Monitor WR, avg PnL, exit distribution

---

## Expected Impact

| Metric | Current | Expected |
|--------|---------|----------|
| Win Rate | 39.9% | 50-55% |
| Net PnL (7d) | -$2.96 | +$5-15 |
| EMERGENCY_SL trades | 41, 4.9% WR | ~15, 40-50% WR |
| DRAWDOWN_EXIT trades | ~60, 0% WR | ~20, 60% WR |
| Avg position duration | ~5 min | ~15-30 min |

**Rationale:** Removing false exits (4.9% WR emergency, 0% WR drawdown) alone should improve WR by 10-15pp. Score-driven thresholds let high-conviction positions run longer while protecting against low-conviction losses.

---

## Risk & Mitigation

| Risk | Impact | Mitigation |
|------|--------|------------|
| Wider SL causes bigger losses | Medium | Position age guard + score-driven (low score = tight) |
| Missing legit bad positions | Medium | Score <5 still has tight thresholds |
| Config misconfiguration | High | Zod validation on startup, safe defaults |
| Backtest overfitting | Medium | Keep thresholds conservative, validate on testnet first |

---

## Implementation Order

1. ✅ Docs updated (layer6, position.md, position/index.md)
2. ✅ Phase 1: Config + migration
3. ✅ Phase 2: Core code (resolver + slGuardian + stateMachine)
4. ✅ Phase 3: Drawdown exit overhaul
5. ✅ Trust-based inversion (2026-07-06): score-driven scale-out close % (30/40/50)
6. ⏳ Phase 4: Backtest + 24h testnet validation

---

## Approval

✅ Approved and deployed 2026-05-18.
✅ Trust-based inversion (scale-out close %) approved and deployed 2026-07-06.
