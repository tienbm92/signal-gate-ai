# Phase 4: Dynamic System Improvements

> **Created:** 2026-05-19
> **Tracking:** G1-G4 gaps from `docs/plans/dynamic-system-overview.md`

---

## G1: Score-Driven Entry Threshold ✅ DONE

**Commit:** `d758e3b` | **Tests:** 15/15 passed

Tier 1 requiredScore adjusts based on prediction's gate score:
- Score 7-10: -10 (lower bar, high conviction)
- Score 5-6.9: 0 (neutral)
- Score 3-4.9: +15 (higher bar, low conviction)
- Score <3: +10 fallback

---

## G2: Dynamic Leverage by Regime ✅ DONE

**Goal:** Leverage adjusts by gate score, not just min-notional.

**Files:**
- `config/score-config.json` → `leverage` section (3 tiers)
- `src/config/dynamicLeverage.ts` → `getLeverageMultiplier()` (NEW)
- `src/workers/entryWorker.ts` → `calculateDynamicLeverage()` updated

**Logic:** Score 8 → ×1.2 (more leverage), Score 4 → ×0.7 (less leverage)
**Tests:** 9/9 passed

---

## G3: Dynamic Entry Zone Width ✅ DONE

**Goal:** Entry zone width adjusts based on score confidence.

**Files:**
- `config/score-config.json` → `entryZone` section (3 tiers)
- `src/config/dynamicLeverage.ts` → `getEntryZoneMultiplier()` (NEW)
- `src/workers/entryWorker.ts` → `recalcEntryZoneFromSR()` updated

**Logic:** Score 8 → ×0.6 (narrow, precise), Score 4 → ×1.5 (wide, confirm needed)
**Tests:** 4/4 passed

---

## G4: Post-entry Score Re-evaluation ✅ DONE

**Goal:** PositionWorker re-scores positions each cycle → adjusts exit thresholds mid-flight.

**Files:**
- `src/position/positionScoreReEvaluator.ts` → `rescorePosition()` (NEW)
- `src/workers/positionWorkerV3.ts` → `evaluatePositionStates()` updated

**4 Re-scoring factors:**
1. PnL decay from peak (>-50% → stable, >50% decay → -2)
2. ATR volatility (>5% → -1.5, <1% → stable)
3. BTC trend alignment (match → +1, against → -2)
4. Time decay (>120min no profit → -1)

**Adjustment:** ±3 range, override exit thresholds when ≥2 points change
**Tests:** 11/11 passed

---

## Summary

| Gap | Feature | Status | Tests | Commit |
|-----|---------|--------|-------|--------|
| G1 | Score-driven entry threshold | ✅ | 15/15 | `d758e3b` |
| G2 | Score-driven leverage | ✅ | 9/9 | `TODO` |
| G3 | Score-driven entry zone width | ✅ | 4/4 | `TODO` |
| G4 | Post-entry score re-evaluation | ✅ | 11/11 | `TODO` |

**Total: 39/39 tests passed across all 4 gaps.**
