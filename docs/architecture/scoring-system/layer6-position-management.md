# Layer 6 — Position Management (Score-Driven)

> **Question:** "Position này nên làm gì?"
> **Method:** State Machine — states + transitions rõ ràng, score-driven thresholds
> **Updated:** 2026-07-06 — Trust-based inversion: HIGH score = wider exits

---

## Core Principle: Trust-Based Inversion

> **HIGH score → HIGH conviction → trust the signal → wider exits, let it run.**
> **LOW score → LOW conviction → protect capital → tight exits.**

Trước đây: high-score signals bị kill sớm nhất (scaleOut 5%, lockBE 3%).
**Bây giờ (2026-07-06):** high-score chạy xa nhất vì ta tin vào chất lượng signal.

---

## Dynamic Thresholds — Score-Driven

### Config Source
Tất cả exit thresholds đọc từ `config/score-config.json → dynamicAdjustments.exitThresholds`.
Resolver: `backend/src/config/exitThresholdResolver.ts`.

### Exit Threshold Matrix (Current values)

| Threshold | Score 7-10 (HIGH) | Score 5-6.9 (MID) | Score 0-4.9 (LOW) |
|-----------|-------------------|-------------------|-------------------|
| **Emergency SL** | **-12%** | -8% | -5% |
| **Drawdown Exit** | **10%** from peak | 6% from peak | 4% from peak |
| **Position Age Guard** | 15 min | 10 min | 5 min |
| **Lock BE min PnL** | **8%** | 5% | 3% |
| **Lock BE min Time** | **30 min** | 20 min | 10 min |
| **Scale Out min PnL** | **15%** | 8% | 5% |
| **Scale Out min Time** | **30 min** | 20 min | 15 min |
| **Scale Out Close %** | **30%** (keep 70%) | **40%** (keep 60%) | **50%** (keep 50%) |
| **Stale Time Stop** | **480 min (8h)** | 300 min (5h) | 180 min (3h) |
| **Tighten SL Time** | **300 min (5h)** | 180 min (3h) | 60 min (1h) |
| **Emergency Override** | -18% (1.5× multiplier) | -12% (1.5× multiplier) | -7.5% (1.5× multiplier) |

### Scale-Out Close Percentage (from `domains/position/scaleOut.ts`)

```typescript
if (gateScore >= 8) → close 30% (keep 70% runner)    // High conviction
else if (gateScore >= 6) → close 40% (keep 60%)       // Mid conviction
else → close 50% (keep 50%)                           // Default/Low
```

### Emergency Override System (from `exitThresholdResolver.ts`)

Khi PnL critically bad (crosses `emergencySlPct × 1.5`), system bỏ qua positionAgeGuard:
```typescript
shouldEmergencyOverride(pnlPct, gateScore) → boolean
// HIGH: pnlPct < -12% × 1.5 = -18%
// MID:  pnlPct < -8% × 1.5  = -12%
// LOW:  pnlPct < -5% × 1.5  = -7.5%
```

### Notional Floor Guard (from `scaleOut.ts`)

Khi remaining notional < DEFAULT_MIN_NOTIONAL (7 USDT) sau khi scale-out, force close 100%:
```typescript
if (remainingSize * entryPrice < 7) → shouldForceClose = true
// Prevents reduceOnly rejections and dust position loops
```

---

## Score Determination Logic

1. Position lưu `gateScoreAtEntry` khi entry (0-100 scale từ scanner)
2. `exitThresholdResolver.getExitThresholds(gateScore)` chọn tier (high/mid/low)
3. `positionScoreReEvaluator` re-scores mỗi cycle dựa trên market condition hiện tại
4. **Fallback (leverage-based):** nếu gate score unavailable
   - leverage >= 3 → mid tier
   - leverage < 3 → low tier
5. **Time-based adjustment:** 21:00-23:00 VN time → scoreBoost +10 (applied to Tier 1 requiredScore, NOT gate score)

---

## State Machine

```
NEW → HOLD → PROFIT_ZONE → SCALE_OUT → CLOSED
  ↓      ↓        ↓
  EMERGENCY  TIGHTEN_SL  TRAIL_ACTIVE → LOCK_BE
```

### States

| State | Description | Entry Condition |
|-------|-------------|-----------------|
| **NEW** | Vừa entry, PnL ≈ 0 | Just placed order |
| **HOLD** | Monitor, không action | PnL between emergencySlPct and lockBeMinPct |
| **PROFIT_ZONE** | Đang có lãi | PnL > lockBeMinPct |
| **TRAIL_ACTIVE** | Trailing SL đang chạy | PnL in profit zone + drawdown trigger |
| **LOCK_BE** | SL đã move về entry | PnL > lockBeMinPct AND time > lockBeMinTimeMin |
| **TIGHTEN_SL** | Siết chặt SL | PnL negative + time > tightenSlTimeMin |
| **SCALE_OUT** | Đóng partial, trail rest | PnL > scaleOutMinPct AND time > scaleOutMinTimeMin |
| **EMERGENCY_CLOSE** | Đóng ngay lập tức | PnL < emergencySlPct (or emergency override) |

### State Transition Diagram

```
                    ┌──────────────────────────────────────────┐
                    │              NEW POSITION                 │
                    │  (just entered, PnL ≈ 0)                  │
                    └──────────────┬───────────────────────────┘
                                   │
                    ┌──────────────┼──────────────┐
                    │ PnL < emerg. │ PnL mid      │ PnL > lockBE
                    ▼              ▼              ▼
              ┌──────────┐  ┌──────────┐  ┌──────────┐
              │ EMERGENCY│  │  HOLD    │  │ PROFIT   │
              │   CLOSE  │  │(monitor) │  │  ZONE    │
              └──────────┘  └────┬─────┘  └────┬─────┘
                                 │              │
                    ┌────────────┼──────────────┼────────────┐
                    │ DD trigger │ PnL > lockBE│ DD trigger  │ PnL > scaleOut
                    ▼            ▼             ▼            ▼
              ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐
              │ TIGHTEN  │  │  LOCK    │  │  TRAIL   │  │  SCALE   │
              │   SL     │  │    BE    │  │  ACTIVE  │  │  OUT     │
              └──────────┘  └──────────┘  └──────────┘  └──────────┘
```

---

## Decision Matrix (Score-Driven)

| PnL Zone | Drawdown | Time | → State Transition |
|----------|----------|------|-------------------|
| < emergencySlPct | any | < ageGuard → HOLD, ≥ → EMERGENCY | **EMERGENCY CLOSE** |
| < emergencyOverride | any | any (bypass ageGuard) | **EMERGENCY CLOSE (override)** |
| emergencySlPct → 0% | any | > tightenSlTimeMin | **TIGHTEN SL** |
| > lockBeMinPct | any | > lockBeMinTimeMin | **LOCK BE** (SL ≥ entry) |
| > lockBeMinPct | > drawdownExitPct | any | **TRAIL ACTIVE** → potential exit |
| > lockBeMinPct | < drawdownExitPct | any | **HOLD** (let it run) |
| > scaleOutMinPct | < drawdownExitPct | > scaleOutMinTimeMin | **SCALE OUT** (close 30-50%, trail rest) |
| any | any | > staleTimeStopMin | **STALE EXIT** (no profit for too long) |

---

## Key Components

| Component | Source File | Role |
|-----------|-------------|------|
| ExitThresholdResolver | `backend/src/config/exitThresholdResolver.ts` | Resolves thresholds by gate score or leverage |
| PositionStateMachine | `backend/src/position/positionStateMachine.ts` | State transitions with injected gateScore |
| PositionScoreReEvaluator | `backend/src/position/positionScoreReEvaluator.ts` | Re-scores open positions each cycle (G4) |
| SLGuardianV3 | `backend/src/execution/slGuardianV3.ts` | Emergency SL, drawdown exit, age guard |
| ExitManagerV3 | `backend/src/position/exitManagerV3.ts` | Scale-out execution, partial close, cooldowns |
| PositionWorkerV3 | `backend/src/workers/positionWorkerV3.ts` | Evaluate positions, thesis monitoring, profit protection |
| ScaleOut | `backend/src/domains/position/scaleOut.ts` | Check scale-out, close %, notional guard |
| ThesisValidator | `backend/src/position/thesisValidator.ts` | Thesis weakening detection |
| ThesisTracker | `backend/src/position/thesisTracker.ts` | Track thesis conditions over position lifetime |
| ExitCooldowns | `backend/src/position/exitCooldowns.ts` | DB-persisted cooldowns to prevent exit loops |
| PnlTracker | `backend/src/position/pnlTracker.ts` | Drawdown tracking, score-driven thresholds |

---

## Exit Lock + Dedup

**Problem:** Cùng exit reason trigger nhiều lần → exit loop.

**Solution:** 
1. In-memory exit lock per position (5 min TTL)
2. DB-persisted cooldowns via `exitCooldowns.ts` (loaded at startup)
3. After SCALE_OUT: set `position.state = 'SCALE_OUT'` in-memory immediately

---

## Output

```typescript
interface PositionAction {
  state: string;
  action: 'KEEP' | 'TRAIL_SL' | 'SCALE_OUT' | 'EMERGENCY_CLOSE' | 'TIGHTEN_SL' | 'BREAKEVEN';
  newStopLoss?: number;
  closePercentage?: number;  // SCALE_OUT: 30, 40, or 50 based on gateScore
  shouldForceClose?: boolean; // Notional floor guard triggered
  exitLock: {
    reason: string;
    timestamp: number;
    ttlMs: 300000;
  };
}
```

---

## Trailing Stop Logic

- **MTF Chandelier:** SL = highest high - ATR × multiplier (multi-TF)
- **PnL Drawdown Decay:** SL moves toward entry when profit drops from peak
- **Emergency close:** SL hit hoặc PnL < emergencySlPct

---

## Rationale

Dựa trên phân tích historical data:
- **Score 7-10:** WR ≈ 56%, net positive → cho chạy dài, tolerance rộng (emergency -12%, DD exit 10%)
- **Score 5-6.9:** WR ≈ 27-42%, mixed → moderate protection (emergency -8%, DD exit 6%)
- **Score <5:** Entry yếu → bảo vệ vốn tối đa, exit nhanh (emergency -5%, DD exit 4%)
