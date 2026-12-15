# Dynamic Position Sizing — Implementation Plan

> **Created:** 2026-05-18
> **Status:** ✅ COMPLETED — Deployed 2026-05-19 00:25
> **Commits:** `02f70fe` (core code), `50b8741` (unit tests 10/10 + backtest)
> **Author:** @lisa

---

## Problem

Current position sizing: **fixed 5% balance per position**, regardless of signal quality.

| Metric | Current | Impact |
|--------|---------|--------|
| Balance | $91.07 | — |
| Max position (5%) | $4.53 | Too small to be meaningful |
| With 5x leverage | $22.65 exposure | ±5% move = ±$1.13 PnL |
| Fees per trade | ~$0.10 | Eats 9% of potential profit |

**Result:** Even correct trades barely profitable. Fees consume most of the gain.

---

## Current Architecture Review

### Entry Domain (docs/architecture/domains/entry.md)

| Component | Current | Issue |
|-----------|---------|-------|
| `max_position_size_usd` | $1000 (hard cap) | Not used for sizing, just ceiling |
| `maxPositionPct` | 5% (fixed) | Same for score 40 and score 90 |
| Leverage | Dynamic from confidence | ✅ Already dynamic |
| sizeRatio | From Edge Calculator (0.3-1.0) | ✅ Already dynamic |

**Root cause:** `positionSizePct` is hardcoded at 5% — not driven by gate score.

### Architecture Index (docs/architecture/index.md)

Startup validation says `maxPositionSize: 5% of balance` as "safe default" — but this should be **dynamic**, not fixed.

---

## Solution: Score-Driven Position Sizing

### Core Principle

Position size should reflect conviction:
- **High score (80-100)** → High conviction → Larger position
- **Mid score (60-79)** → Moderate conviction → Baseline position
- **Low score (40-59)** → Low conviction → Small position
- **Score <40** → Skip entry (already handled by score ban zone)

### Position Sizing Formula

```typescript
positionSizePct = basePct × scoreMultiplier × edgeRetention × marketAdj

Where:
  basePct = 8% (baseline, configurable)
  scoreMultiplier = gateScore / 70 (normalize around mid-tier = 1.0)
  edgeRetention = from Edge Calculator (0.3-1.0)
  marketAdj = 1.0 normal, 0.7 high vol, 0.5 extreme vol
```

### Tier Structure

| Gate Score | Score Mult | Base Size (8%) | With $91 balance | With $1,000 balance |
|-----------|-----------|----------------|------------------|---------------------|
| 90-100 | 1.29 | 10.3% | $9.38 | $103 |
| 80-89 | 1.14 | 9.1% | $8.30 | $91 |
| 70-79 | 1.00 | 8.0% | $7.28 | $80 |
| 60-69 | 0.86 | 6.9% | $6.26 | $69 |
| 50-59 | 0.71 | 5.7% | $5.19 | $57 |
| 40-49 | 0.57 | 4.6% | $4.17 | $46 |
| <40 | SKIP | — | — | — |

### Safety Caps

| Rule | Value | Purpose |
|------|-------|---------|
| Max per position | 20% balance | Prevent over-concentration |
| Max concurrent | 3 positions | Limit total exposure |
| Max total exposure | 50% balance | Prevent margin risk |
| Min balance | $50 | Below this → reduce to 3% base |
| Min position size | $1 (after leverage) | Binance minimum notional |

### Config Schema (score-config.json)

```json
"dynamicAdjustments": {
  "positionSizing": {
    "enabled": true,
    "basePct": 8.0,
    "maxPctPerPosition": 20.0,
    "maxConcurrentPositions": 3,
    "maxTotalExposurePct": 50.0,
    "scoreMultiplier": {
      "numerator": 1.0,
      "denominator": 70.0,
      "minMultiplier": 0.3,
      "maxMultiplier": 1.5
    },
    "balanceThresholds": {
      "low": { "below": 50, "basePct": 3.0 },
      "normal": { "below": 500, "basePct": 8.0 },
      "high": { "below": 999999, "basePct": 10.0 }
    },
    "volatilityAdjustment": {
      "atrThreshold": 5.0,
      "highVolMultiplier": 0.7,
      "extremeVolMultiplier": 0.5
    }
  }
}
```

---

## Changes Required

### ⚠️ RULE: Mỗi phase BẮT ĐẦU bằng việc đọc lại docs liên quan.

---

### Phase 1: Config + Docs — ✅ DONE

- ✅ `config/score-config.json` updated với `dynamicAdjustments.positionSizing`
- ✅ Zod schema updated
- ✅ `docs/architecture/domains/entry.md` updated
- ✅ `docs/architecture/index.md` updated
- ✅ `docs/architecture/position/index.md` updated

---

### Phase 2: Core Code Changes — ✅ DONE

**Files created/modified:**
- ✅ `backend/src/config/positionSizer.ts` — score-driven position sizing
- ✅ `backend/src/workers/entryWorker.ts` — uses positionSizer for calculatePositionSize()
- ✅ `backend/src/domains/entry/tier2Risk.ts` — position size + total exposure checks
- ✅ `backend/src/execution/executorV3.ts` — dynamic notional calculation

**Unit tests:** `__tests__/positionSizer.test.ts` (10/10 passed)

---

### Phase 3: Testing & Validation — ✅ DONE

- ✅ Unit tests: positionSizer (10/10 passed) — commit `50b8741`
- ✅ Backtest simulation included in test results
- ⏳ 24h integration test on testnet — TODO

---

## Expected Impact

| Scenario | Balance | Fixed 5% Size | Dynamic (Score 80) | Dynamic (Score 50) |
|----------|---------|--------------|-------------------|-------------------|
| Current | $91 | $4.53 | $8.30 (+83%) | $5.19 (+15%) |
| Growth | $500 | $25 | $45.7 (+83%) | $28.8 (+15%) |
| Target | $5,000 | $250 | $457 (+83%) | $288 (+15%) |

**PnL impact (example):**
- ±5% move on $4.53 (fixed) = ±$0.23 → fees eat most of it
- ±5% move on $8.30 (score 80) = ±$0.42 → meaningful after fees
- ±5% move on $45.70 ($500 balance) = ±$2.29 → profitable

**WR impact:** No change — dynamic sizing affects position size, not entry quality.
But **net profitability improves** because fees become a smaller % of position.

---

## Risk & Mitigation

| Risk | Impact | Mitigation |
|------|--------|------------|
| Larger positions → bigger losses | High | Score-driven: low score = small position |
| Balance < $50 → still too small | Medium | Reduce basePct to 3%, accept limitation |
| Config misconfiguration | High | Zod validation on startup |
| Total exposure exceeds margin | Critical | Hard cap at 50% total exposure |

---

## Implementation Order

1. ✅ Docs reviewed (entry.md, index.md, position.md)
2. ✅ Phase 1: Config + Docs update
3. ✅ Phase 2: Core code (positionSizer + entryWorker + tier2Risk)
4. ✅ Phase 3: Unit tests + backtest
5. ⏳ 24h integration test

---

## Approval

✅ Approved and deployed 2026-05-19.
