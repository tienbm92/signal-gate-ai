# Dynamic System Overview — Signal Gate AI

> **Created:** 2026-05-19
> **Purpose:** Single-source tracking cho toàn bộ dynamic improvements

---

## Completed Dynamic Features

| # | Feature | Status | Commits | Plan Doc |
|---|---------|--------|---------|----------|
| D1 | **Dynamic Entry min_score** (35→50) | ✅ | `b679759` | winrate-improvement-phase2.md |
| D2 | **Dynamic Emergency SL** (score-driven) | ✅ | `213cb6b` + `f2b56a8` | score-driven-exits.md |
| D3 | **5min Position Age Guard** | ✅ | `213cb6b` | score-driven-exits.md |
| D4 | **Dynamic Cooldown** (per symbol, streak-based) | ✅ | `4826183` | winrate-improvement-phase2.md |
| D5 | **Time-based Score Boost** (21h-23h VN) | ✅ | `4826183` | winrate-improvement-phase2.md |
| D6 | **Score-driven Exit Thresholds** (Phase 1-3) | ✅ | `f2b56a8`, `b45cab9`, `c2511c5`, `3672fc9` | score-driven-exits.md |
| D7 | **Dynamic Position Sizing** (score-driven) | ✅ | `02f70fe`, `50b8741` | dynamic-position-sizing.md |
| D8 | **Score-driven Entry Threshold** (G1) | ✅ | `d758e3b` | phase-4-dynamic-improvements.md |
| D9 | **Score-driven Leverage** (G2) | ✅ | `TODO` | phase-4-dynamic-improvements.md |
| D10 | **Score-driven Entry Zone Width** (G3) | ✅ | `TODO` | phase-4-dynamic-improvements.md |
| D11 | **Post-entry Score Re-evaluation** (G4) | ✅ | `TODO` | phase-4-dynamic-improvements.md |

## Architecture: Dynamic Data Flow

```
Market Data (L1/L2)
    ↓
Gate Score (L3) — 0-10 scale
    │
    ├──→ Entry Decision
    │    ├── Dynamic threshold (ADX/ATR/market regime)  [D1 partial]
    │    ├── Dynamic position size (score × edge × vol) [D7]
    │    └── Dynamic cooldown check                      [D4]
    │
    └──→ Exit Management
         ├── Dynamic emergency SL (score tier)           [D2]
         ├── Dynamic drawdown exit (score tier)          [D6]
         ├── Dynamic stale time stop (score tier)        [D6]
         ├── Dynamic lock BE trigger (score tier)        [D6]
         └── Dynamic scale out trigger (score tier)      [D6]
```

## Score Tier Matrix (Consolidated)

| Parameter | High (7-10) | Mid (5-6.9) | Low (<5) |
|-----------|-------------|-------------|----------|
| Emergency SL | -8% | -6% | -4% |
| Drawdown Exit | 8% from peak | 5% from peak | 3% from peak |
| Position Age Guard | 15 min | 10 min | 5 min |
| Lock BE Trigger | 3%, 20min | 5%, 30min | 7%, 45min |
| Scale Out Trigger | 8%, 30min | 10%, 60min | 12%, 90min |
| Stale Time Stop | 3h | 2h | 1h |
| Tighten SL | 4h at loss | 2h at loss | 1h at loss |
| Position Size Base | 8% | 8% | 8% (×score mult) |
| Entry min_score | 50 (global) | — | — |

## Gaps Identified — TODO

| Gap | Description | Priority |
|-----|-------------|----------|
| G1 | **Dynamic Entry Threshold** — EntryWorker có `calculateDynamicThreshold` (ADX/ATR) nhưng chưa score-driven hoàn toàn | P1 | ✅ DONE |
| G2 | **Dynamic Leverage** — Leverage boost chỉ dùng cho min-notional, chưa dynamic theo market regime | P2 | ✅ DONE |
| G3 | **Dynamic Entry Zone** — Entry zone width không điều chỉnh theo score | P2 | ✅ DONE |
| G4 | **Post-entry Score Re-evaluation** — Không re-score position sau khi entry | P3 | ✅ DONE |

## Key Files

| Component | Path |
|-----------|------|
| Exit Threshold Resolver | `backend/src/config/exitThresholdResolver.ts` |
| Position Sizer | `backend/src/config/positionSizer.ts` |
| SL Guardian | `backend/src/execution/slGuardianV3.ts` |
| Position State Machine | `backend/src/position/positionStateMachine.ts` |
| Entry Worker (threshold + sizing) | `backend/src/workers/entryWorker.ts` |
| Score Config | `config/score-config.json` |
