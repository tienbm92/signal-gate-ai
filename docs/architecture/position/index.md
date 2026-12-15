# Position Management — Detailed Guide

> Chi tiết Position Domain — 80% PnL
> **Updated 2026-05-18:** Score-driven dynamic thresholds
> **Updated 2026-07-06:** V3 migration, trust-based inversion, score-based scale-out %

---

## State Machine Full Detail

### Score-Driven Exit Thresholds

> **Core principle:** Entry gate score drives ALL exit thresholds.
> High score → high conviction → wider tolerance, more patience.
> Low score → low conviction → tight protection, fast exit.
> **NO HARDCODED THRESHOLDS** — all values from `config/score-config.json → dynamicAdjustments.exitThresholds`.

### States & Transitions

```
┌─────────┐
│   NEW   │ PnL < emergencySlPct(age≥guard) → EMERGENCY_CLOSE
│ entry=0 │ PnL ≥ emergencySlPct+2% → HOLD
│         │ PnL > +2% → PROFIT_ZONE
└────┬────┘
     │
     ├──→ EMERGENCY_CLOSE (immediate, sau grace period)
     │
     ├──→ ┌───────┐ PnL < emergencySlPct(age≥guard) → EMERGENCY_CLOSE
     │    │ HOLD  │ PnL > +2% → PROFIT_ZONE
     │    │       │ > tightenSlTimeMin no profit → TIGHTEN_SL
     │    └───┬───┘
     │        │
     │        ├──→ ┌───────────────┐ PnL > lockBeMinPct → LOCK_BE
     │        │    │ PROFIT_ZONE   │ DD > drawdownExitPct → TRAIL_ACTIVE
     │        │    │ PnL > +2%     │
     │        │    └───────┬───────┘
     │        │            │
     │        │            ├──→ ┌──────────────┐ PnL > scaleOutMinPct → SCALE_OUT
     │        │            │    │ TRAIL_ACTIVE │ DD < 10% → HOLD
     │        │            │    │ DD 30-50%    │
     │        │            │    └──────┬───────┘
     │        │            │           │
     │        │            │           └──→ ┌────────────┐
     │        │            │                │  LOCK_BE   │ PnL drops → TRAIL_ACTIVE
     │        │            │                │ SL = entry │
     │        │            │                └─────┬──────┘
     │        │            │                      │
     │        │            │                      └──→ ┌───────────┐
     │        │            │                           │ SCALE_OUT │ Score-driven close %:
     │        │            │                           │           │ High(7-10)→30%
     │        │            │                           │           │ Mid(5-6.9)→40%
     │        │            │                           │           │ Low(<5)→50%
     │        │            │                           │ Close %   │ → trail rest
     │        │            │                           └─────┬─────┘
     │        │            │                                 │
     │        │            │                                 └──→ CLOSED
     │        │            │
     │        │            └──→ ┌─────────────┐
     │        │                 │ TIGHTEN_SL  │ SL moved closer
     │        │                 │ > stale time│
     │        │                 └──────┬──────┘
     │        │                        │
     │        │                        └──→ PnL recovers → HOLD
     │        │                           PnL worsens → EMERGENCY_CLOSE
     │        │
     └────────┴──→ ┌──────────────────┐
                   │ EMERGENCY_CLOSE  │ PnL < emergencySlPct, age > guard
                   │ force close      │
                   └────────┬─────────┘
                            │
                            └──→ CLOSED
```

### Score-Based Scale-Out Close %

> **Trust-based inversion** (deployed 2026-07-06):
> High score → HIGH trust → close LESS (let it run):
> - Score 7-10: close 30%, keep 70% running
> - Score 5-6.9: close 40%, keep 60% running
> - Score <5: close 50%, keep 50% running
>
> Previous logic (pre-July 2026): always close 50%. Now the system trusts high-score positions more.

### Exit Threshold Matrix (by Gate Score 0-10)

| Threshold | Score 7-10 (High) | Score 5-6.9 (Mid) | Score <5 (Low) |
|-----------|-------------------|-------------------|----------------|
| **Emergency SL** | -8% | -6% | -4% |
| **Drawdown Exit** | 8% from peak | 5% from peak | 3% from peak |
| **Position Age Guard** | 15 min grace | 10 min grace | 5 min grace |
| **Lock BE Trigger** | 3% PnL, 20 min | 5% PnL, 30 min | 7% PnL, 45 min |
| **Scale Out Trigger** | 8% PnL, 30 min | 10% PnL, 60 min | 12% PnL, 90 min |
| **Scale Out Close %** | 30% close | 40% close | 50% close |
| **Stale Time Stop** | 3h no profit | 2h no profit | 1h no profit |
| **Tighten SL** | 4h at loss | 2h at loss | 1h at loss |

> **NOTE:** Actual threshold values are in `config/score-config.json → dynamicAdjustments.exitThresholds`. The table above shows representative defaults — always check the config file for current deployed values.

---

## Trailing Stop Logic

### MTF Chandelier

```
LONG:  trailingSL = highestHigh - ATR × multiplier
SHORT: trailingSL = lowestLow + ATR × multiplier

ATR selection: use tightest (most protective) across TFs
  atr15m, atr1h, atr4h → pick min(ATR × multiplier)

Multiplier config: default 2.5
  Conservative: 3.0 (wider, less likely to stop)
  Aggressive: 2.0 (tighter, protect profit)
```

### Trailing Update Rules

```
Only move SL in profit direction:
  LONG: newSL > oldSL → update
  LONG: newSL <= oldSL → keep old SL

  SHORT: newSL < oldSL → update
  SHORT: newSL >= oldSL → keep old SL

Minimum move threshold (avoid micro-adjustments):
  LONG: newSL > oldSL + (price × 0.001) → update
```

---

## Breakeven Logic

```
Trigger: PnL > lockBeMinPct (score-driven) AND time > lockBeMinTimeMin (score-driven)

Action: Move SL to entry + fee
  LONG: SL = entryPrice × (1 + fee_pct)
  SHORT: SL = entryPrice × (1 - fee_pct)

Fee: ~0.1% (maker + taker + funding)
```

---

## Scale Out Logic

```
Trigger: PnL > scaleOutMinPct (score-driven) AND DD < 20% AND time > scaleOutMinTimeMin (score-driven)

Action (trust-based inversion — score-driven close %):
  Score 7-10: Close 30% of position, keep 70% running
  Score 5-6.9: Close 40%, keep 60%
  Score <5: Close 50%, keep 50%
  1. Move SL to entry (breakeven for remaining)
  2. Trail remaining position

Result: Lock in profit, let rest run risk-free.
High-score positions keep more exposure — the system trusts its conviction.
```

---

## Emergency Close Logic

```
Trigger: PnL < emergencySlPct (score-driven) AND age > positionAgeGuardMin (score-driven)

Action: Market close entire position immediately

Note: This is a SAFETY NET, not the primary exit.
Primary exit is SL hit via SLGuardianV3.
Emergency close catches cases where SL wasn't set/failed.

Score-driven values:
  Score 7-10: -8%, 15min grace
  Score 5-6.9: -6%, 10min grace
  Score <5: -4%, 5min grace
```

---

## Position Score Re-Evaluation

> **Component:** `backend/src/position/positionScoreReEvaluator.ts`

After entry, the position's gate score can be re-evaluated:
- **Market conditions change** → score may drift
- **New evidence emerges** → confidence adjustment
- **Thesis validated/invalidated** → score recalibration

Score re-evaluation feeds back into:
- `exitThresholdResolver.ts` → updated exit thresholds
- `exitManagerV3.ts` → adjusted exit strategy
- Scale-out close % recalculated on new score

---

## Position Metrics Tracked

| Metric | Purpose |
|--------|---------|
| Current PnL % | State determination |
| Peak PnL % | Drawdown calculation |
| Drawdown % | Trail urgency |
| Time in position | Stale detection |
| SL distance | Emergency risk |
| Entry price | Breakeven calculation |
| Leverage | Risk assessment |
| Size | Scale out calculation |
| **Gate Score at Entry** | **Score-driven threshold selection** |
| **Re-evaluated Score** | **Dynamic threshold adjustment mid-position** |

---

## Position Sizing (Score-Driven)

> **Source:** [docs/plans/dynamic-position-sizing.md](../../../docs/plans/dynamic-position-sizing.md)

Position size is calculated at entry, driven by gate score:

```typescript
positionSizePct = basePct × (gateScore / 70) × edgeRetention × marketAdj
```

| Gate Score | Size % (base 8%) | Rationale |
|-----------|-----------------|----------|
| 90-100 | ~10% | High conviction, maximize return |
| 70-89 | 8-9% | Moderate conviction |
| 50-69 | 5-7% | Lower conviction, protect capital |
| 40-49 | ~4% | Weak signal, minimal exposure |
| <40 | SKIP | Entry rejected |

**Safety caps:** max 20% per position, max 50% total exposure, max 3 concurrent.

---

## Files

- `backend/src/workers/positionWorkerV3.ts` — Position monitoring + state machine (V3)
- `backend/src/execution/slGuardianV3.ts` — MTF Chandelier, trailing, breakeven (V3)
- `backend/src/execution/exitManagerV3.ts` — Exit orchestration, score-driven close %
- `backend/src/config/exitThresholdResolver.ts` — Score → threshold mapping
- `backend/src/position/positionScoreReEvaluator.ts` — Mid-position score adjustment
- `backend/src/exchange/connectionManager.ts` — API key per user
- `backend/src/domains/position/` — State machine, PnL calculator, drawdown tracker

---

## Used By

- **EntryWorker** — Creates positions that enter this workflow
- **Learning Domain** — Reads closed trades for pattern analysis
- **API Gateway** — Query position status, manual close
- **Telegram Bot** — Position alerts, manual commands
- **SOC Monitor** — Drawdown alerts, emergency detection
