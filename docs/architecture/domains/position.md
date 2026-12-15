# Position Domain — L6 State Machine (80% PnL)

> **Question:** "Position này nên làm gì?"
> **Responsibility:** Keep/Trail/Exit management — quyết định 80% lời lỗ
> **Method:** State Machine + Trailing + PnL zones
> **Config scope:** State transitions, PnL thresholds, trailing rules

---

## Tại sao quan trọng nhất

| Scenario | Entry | Position Mgmt | Result |
|----------|-------|---------------|--------|
| A | ✅ Đúng | ✅ Trail đúng | **+$50** (bắt full move) |
| B | ✅ Đúng | ❌ Exit sớm | +$5 (bỏ lỡ $45) |
| C | ✅ Đúng | ❌ Không trail | +$30 → -$10 (profit→loss) |
| D | ❌ Sai | ✅ Cut sớm | -$3 (cắt lỗ nhỏ) |
| E | ❌ Sai | ❌ Hold lâu | -$15 (liquidation risk) |

→ **Entry quyết định có vào lệnh. Position quyết định thắng/thua bao nhiêu.**

---

## Component Table

| Component | File | Purpose |
|-----------|------|---------|
| StateTracker | `backend/src/position/stateTracker.ts` | Position state machine transitions |
| PnLZoneCalculator | `backend/src/position/pnlZoneCalculator.ts` | Score-driven zone classification |
| PeakDrawdownTracker | `backend/src/position/peakDrawdownTracker.ts` | Drawdown from peak tracking |
| StaleDetector | `backend/src/position/staleDetector.ts` | No-movement detection |
| SLGuardian | `backend/src/position/slGuardian.ts` | MTF Chandelier trailing stop |
| PositionActionExecutor | `backend/src/position/positionActionExecutor.ts` | Decision matrix → execute |
| ExitManagerV3 | `backend/src/position/exitManagerV3.ts` | Orchestrates all exit logic (v3) |
| ExitThresholdResolver | `backend/src/config/exitThresholdResolver.ts` | Score-driven threshold resolution |
| PositionScoreReEvaluator | `backend/src/position/positionScoreReEvaluator.ts` | Mid-life score re-evaluation |
| ThesisValidator | `backend/src/position/thesisValidator.ts` | Validates entry thesis still holds |
| ThesisTracker | `backend/src/position/thesisTracker.ts` | Tracks thesis health over position life |
| ScaleOut | `backend/src/domains/position/scaleOut.ts` | Score-based partial close logic |
| ExitCooldowns | `backend/src/position/exitCooldowns.ts` | Prevents repeated rapid exits |

---

## Score-Driven Exit Thresholds (2026-05-18)

> **Core principle:** Entry gate score drives ALL exit thresholds.
> High score → high conviction → wider tolerance, more patience.
> Low score → low conviction → tight protection, fast exit.
> **NO HARDCODED THRESHOLDS** — all values from `config/score-config.json`.

### Exit Threshold Matrix

| Threshold | Score 7-10 (High) | Score 5-6.9 (Mid) | Score <5 (Low) |
|-----------|-------------------|-------------------|----------------|
| **Emergency SL** | -8% | -6% | -4% |
| **Drawdown Exit** | 8% from peak | 5% from peak | 3% from peak |
| **Position Age Guard** | 15 min grace | 10 min grace | 5 min grace |
| **Lock BE Trigger** | 3% PnL, 20 min | 5% PnL, 30 min | 7% PnL, 45 min |
| **Scale Out Trigger** | 8% PnL, 30 min | 10% PnL, 60 min | 12% PnL, 90 min |
| **Stale Time Stop** | 3h no profit | 2h no profit | 1h no profit |
| **Tighten SL** | 4h at loss | 2h at loss | 1h at loss |

### Data from 7-day analysis (supports these thresholds)

| Gate Score | Trades | Win Rate | Net PnL | Interpretation |
|------------|--------|----------|---------|----------------|
| <50 (Score <5) | 32 | 56.3% | +$3.17 | Low score nhưng WR cao — bảo vệ vốn, exit nhanh |
| 50-59 (Score 5-5.9) | 75 | 26.7% | -$5.92 | Death zone — entry yếu, exit ngay |
| 60-69 (Score 6-6.9) | 53 | 39.6% | -$0.35 | Moderate — cho chút thời gian |
| 70+ (Score 7+) | 72 | 40.0% | -$3.01 | High conviction — cho chạy dài |

---

## Sub-Components

### 1. StateTracker (Position State Machine)

Track state per position với transitions rõ ràng:

```
NEW ──→ HOLD ──→ PROFIT_ZONE ──→ TRAIL_ACTIVE ──→ LOCK_BE ──→ CLOSED
 │       │          │                 │               │
 │       │          │                 │               └──→ SCALE_OUT ──→ CLOSED
 │       │          │                 │
 │       │          │                 └──→ HOLD (if DD decreases)
 │       │          │
 │       │          └──→ TIGHTEN_SL (if stale)
 │       │
 │       └──→ EMERGENCY_CLOSE (PnL < score-driven threshold)
 │
 └──→ EMERGENCY_CLOSE (PnL < score-driven threshold)
```

#### States

| State | Condition (score-driven, mid-tier ref) | Action |
|-------|-----------|--------|
| **NEW** | Just entered, PnL ≈ 0 | Monitor, grace period = positionAgeGuardMin |
| **HOLD** | PnL emergencySlPct → +2% | Monitor, no action |
| **PROFIT_ZONE** | PnL > +2% | Prepare trailing |
| **TRAIL_ACTIVE** | PnL 2-5% + DD 30-50% | Trail SL via Chandelier |
| **LOCK_BE** | PnL > lockBeMinPct, > lockBeMinTimeMin | Move SL to entry + fee |
| **TIGHTEN_SL** | PnL emergencySlPct → 0%, > tightenSlTimeMin | Move SL closer |
| **SCALE_OUT** | PnL > scaleOutMinPct, DD < 20%, > scaleOutMinTimeMin | Close 50%, trail rest |
| **EMERGENCY_CLOSE** | PnL < emergencySlPct, age > positionAgeGuardMin | Force close immediately |

### 2. PnLZoneCalculator

**Input:** Current price, entry price, side, **gateScore**
**Output:** Current PnL zone + score-appropriate thresholds

| Zone | PnL Range (mid-tier ref) | Urgency |
|------|-------------------------|----------|
| EMERGENCY | < emergencySlPct | IMMEDIATE (sau grace period) |
| LOSS | emergencySlPct → 0% | MONITOR |
| BREAK_EVEN | 0% → 2% | LOW |
| PROFIT_SMALL | 2% → 5% | MEDIUM |
| PROFIT_MEDIUM | 5% → 10% | HIGH |
| PROFIT_LARGE | > 10% | VERY_HIGH |

### 3. PeakDrawdownTracker

**Purpose:** Track highest PnL reached → calculate drawdown from peak

```
peakPnl = max(all PnL readings since entry)
drawdown = (peakPnl - currentPnl) / peakPnl  (if peakPnl > 0)

Score-driven drawdown exit:
  Score 7-10: DD > 8% → EXIT (high conviction, cho chạy)
  Score 5-6.9: DD > 5% → EXIT (moderate)
  Score <5: DD > 3% → EXIT (low conviction, bảo vệ vốn)
```

> ⚠️ Hiện tại drawdown exit trigger ở ~0.3% — QUÁ THẤP, kill position quá sớm.
> Cần nâng lên score-driven thresholds.

### 4. StaleDetector

**Purpose:** Detect positions that aren't moving

```
Score-driven time thresholds:
  Score 7-10: > 3h no profit → STALE
  Score 5-6.9: > 2h no profit → STALE
  Score <5: > 1h no profit → STALE
```

### 5. SLGuardian (MTF Chandelier Trailing)

**Purpose:** Calculate trailing stop loss

```
// MTF Chandelier: SL = extreme - ATR × multiplier
LONG:  SL = highest_high_since_entry - ATR × multiplier
SHORT: SL = lowest_low_since_entry + ATR × multiplier

// Multi-TF: use 15m/1h/4h ATR, pick tightest (most protective)
ATR_15m = ...
ATR_1h = ...
ATR_4h = ...
effective_atr = min(ATR_15m, ATR_1h, ATR_4h)

// Emergency threshold — SCORE-DRIVEN
gateScore = position.gateScoreAtEntry
emergencySlPct = getExitThreshold(gateScore).emergencySlPct
// Score 7-10: -8%, Score 5-6.9: -6%, Score <5: -4%

if (pnlPct < emergencySlPct && age > positionAgeGuardMin) {
  action = EMERGENCY_CLOSE
}

// Breakeven: when PnL > lockBeMinPct (score-driven) AND time > lockBeMinTimeMin
lockBeThreshold = getExitThreshold(gateScore)
if (pnlPct > lockBeThreshold.lockBeMinPct && age > lockBeThreshold.lockBeMinTimeMin) {
  newSL = side === 'LONG' ? entryPrice + fee : entryPrice - fee
}
```

### 6. PositionActionExecutor

**Purpose:** Decision matrix → execute action

> Tất cả thresholds score-driven. Bảng = reference mid-tier (score 5-6.9).

| PnL Zone | Drawdown | Time | SL Dist | → Action |
|----------|----------|------|---------|----------|
| < emergencySlPct | any | < ageGuard → HOLD, ≥ → CLOSE | any | **EMERGENCY_CLOSE** |
| emergencySlPct → 0% | any | > tightenSlTimeMin | any | **TIGHTEN_SL** |
| 0% → 2% | > drawdownExitPct | any | <1% | **BREAKEVEN** |
| 2% → 5% | 30-50% | any | any | **TRAIL_ACTIVE** |
| 2% → 5% | <30% | any | any | **HOLD** |
| > lockBeMinPct | any | > lockBeMinTimeMin | any | **LOCK_BE** |
| > scaleOutMinPct | <20% | > scaleOutMinTimeMin | >2% | **SCALE_OUT (50%)** |

### 7. Pre-SL Protections (Lớp bảo vệ trước khi SL hit)

Hệ thống có nhiều lớp bảo vệ kích hoạt **TRƯỚC** khi SL chạm, xếp theo khoảng cách từ SL:

| # | Protection | Trigger | Data Source | SL Formula Alignment |
|---|-----------|---------|-------------|---------------------|
| 1 | Thesis Weakening | RSI divergence, volume decline, momentum loss | RSI, MACD, Volume ratio | ~2-3× SL distance — leading indicators trước ATR-based SL tightens |
| 2 | Time-Based Exit | Hold quá lâu không profit | `calculateTimeStop()` — trendBias, winRate, confidence | Cùng trendBias input với SL formula; trend against → cut early (×0.7), trend aligned → more time (×1.3) |
| 3 | Drawdown Warning | PnL drawdown từ peak > threshold | peakPnl, currentPnl | Direct input vào `calculateDynamicMultiplier()` — trigger trước khi SL tighten |
| 4 | Recovery Mode | Price đến gần SL zone (~1.5× distance) | distanceToSL, ATR | Cùng ATR data với SL; activate tighter multiplier (×0.7), tăng check frequency |
| 5 | Missing SL Recovery | SL order bị xóa trên exchange | Open orders check | Recreate SL bằng `calculateMtfChandelierStop()` với current peakPrice + MTF data |
| 6 | Scale-Out SL Recalc | Sau scale-out, set SL mới | ATR, ADX, Volume, peakPrice | Cùng formula, cập nhật peakPrice = breakeven — KHÔNG hardcoded |

#### 7.1 Time-Based Exit Spec

```typescript
// calculateTimeStop() — helpers.ts
timeStop = timeframeHours × factor × confidence
factor = winRate7d > 0.55 ? 1.0 : winRate7d >= 0.45 ? 1.5 : 2.0
// HTF trend adjustment:
if (trendAligns) factor *= 1.3       // More time
if (trendAgainst) factor *= 0.7      // Cut early
if (isContraTrade) timeStop /= 2     // Contra-trend → half time

// Trigger:
if (elapsed > timeStop) → close position (TIME_EXPIRED exit reason)
```

**Alignment với SL:** Dùng cùng `trendBias` input như `calculateMtfChandelierStop()`. Khi trend against → SL tighten (multiplier ×0.85) VÀ time stop giảm (factor ×0.7) — double protection.

#### 7.2 Recovery Mode Spec

```typescript
// Activate khi price đến gần SL:
distanceToSL = |currentPrice - SL| / SL
if (distanceToSL < 0.015) {  // 1.5% from SL
    activateRecoveryMode()
    → tighten multiplier ×0.7
    → increase monitoring frequency
    → alert admin/Discord
    → prepare emergency close
}
```

**Alignment với SL:** Distance tính từ SL price — cùng formula output. Recovery mode dùng cùng MTF data (ATR/ADX) nhưng siết chặt hơn.

#### 7.3 Missing SL Recovery Spec

```typescript
// Mỗi cycle kiểm tra SL order tồn tại:
orders = await adapter.fetchOpenOrders(symbol)
slOrder = orders.find(o => o.type === 'STOP_MARKET' || o.stopPrice != null)
if (!slOrder) {
    // Recreate SL từ MTF Chandelier — KHÔNG hardcoded
    slPrice = calculateMtfChandelierStop({
        side, peakPrice, leverage,
        atr15m, atr1h, atr4h, adx1h, adx4h, volumeRatio1h, trendBias
    })
    await adapter.createOrder({
        type: 'STOP_MARKET', stopPrice: slPrice, quantity, reduceOnly: true,
        params: { triggerPrice: slPrice }  // Binance requirement
    })
}
```

**Golden Rule:** KHÔNG BAO GIỜ để position không có SL trên exchange. Recreate phải dùng cùng MTF formula, không fallback hardcoded value.

#### 7.4 Scale-Out SL Recalculation Spec

Sau khi scale-out (close 50%), SL cho remaining position PHẢI recalculate:

```typescript
// WRONG — hardcoded:
newSL = entryPrice × (1 - 0.05) // ❌ 5% hardcoded

// RIGHT — MTF Chandelier:
newSL = calculateMtfChandelierStop({
    side,
    peakPrice: breakevenPrice,  // Updated peak = entry + fee
    leverage,
    atr15m, atr1h, atr4h, adx1h, adx4h, volumeRatio1h, trendBias
})
```

**Lý do:** Market conditions thay đổi từ lúc entry. SL mới phải reflect current volatility (ATR), trend strength (ADX), volume.

### 8. ExitManagerV3

**Purpose:** Central orchestrator for all exit logic. Coordinates exit strategies (emergency, trailing, scale-out, time-stop) and delegates to individual exit handlers.

**File:** `backend/src/position/exitManagerV3.ts`

### 9. ExitThresholdResolver

**Purpose:** Resolves score-driven exit thresholds from config. Given a gate score, returns the appropriate exit threshold set (emergency SL, drawdown exit, lock BE, scale out, stale time, etc.).

**File:** `backend/src/config/exitThresholdResolver.ts`

### 10. PositionScoreReEvaluator

**Purpose:** Re-evaluates position scores mid-life based on changing market conditions. If market context has shifted significantly since entry, adjusts the score-driven thresholds accordingly.

**File:** `backend/src/position/positionScoreReEvaluator.ts`

### 11. ThesisValidator

**Purpose:** Validates that the original entry thesis still holds. Checks TTL expiry, price zone, direction validity, and SL invalidation level against current market conditions.

**File:** `backend/src/position/thesisValidator.ts`

### 12. ThesisTracker

**Purpose:** Tracks thesis health metrics over the life of a position. Monitors RSI divergence, volume decline, momentum loss, and other thesis-weakening signals.

**File:** `backend/src/position/thesisTracker.ts`

### 13. ScaleOut

**Purpose:** Handles partial position closure with score-based close percentages. After scale-out, recalculates SL for the remaining position using current MTF Chandelier data.

**File:** `backend/src/domains/position/scaleOut.ts`

### 14. ExitCooldowns

**Purpose:** Prevents repeated rapid exits on the same symbol. Enforces cooldown periods after each exit to avoid re-entry whipsaw.

**File:** `backend/src/position/exitCooldowns.ts`

---

## Config (per user)

> ⚠️ **Đã migrate sang score-config.json:** Position config KHÔNG còn hardcoded values.
> Đọc từ `config/score-config.json → dynamicAdjustments.exitThresholds`.
> Per-user overrides qua `config/my-settings.yaml`.

```json
{
  "position": {
    "states": {
      "_comment": "Tất cả thresholds score-driven, đọc từ score-config.json",
      "emergency_close_pnl_pct": "dynamic by score",
      "profit_zone_min_pct": 2.0,
      "lock_breakeven_min_pct": "dynamic by score",
      "lock_breakeven_min_time_min": "dynamic by score",
      "scale_out_min_pct": "dynamic by score",
      "scale_out_max_drawdown_pct": 20.0,
      "scale_out_min_time_min": "dynamic by score",
      "scale_out_close_pct": 50,
      "stale_max_time_min": "dynamic by score",
      "tighten_sl_stale_time_min": "dynamic by score"
    },
    "trailing": {
      "chandelier_atr_multiplier": 2.5,
      "mtf_timeframes": ["15m", "1h", "4h"],
      "breakeven_add_fee_pct": 0.1,
      "trail_min_move_pct": 0.5
    },
    "drawdown": {
      "high_urgency_pct": "dynamic by score",
      "medium_urgency_pct": 30,
      "low_urgency_pct": 10
    },
    "pre_sl": {
      "time_exit_enabled": true,
      "recovery_mode_distance_pct": 1.5,
      "recovery_mode_multiplier": 0.7,
      "sl_recovery_check_interval_ms": 60000,
      "scale_out_sl_recalc": true,
      "circuit_breaker_max_per_hour": 5
    }
  }
}
```

---

## Output

```typescript
interface PositionAction {
  symbol: string;
  state: string;              // Current state
  action: 'KEEP' | 'TRAIL' | 'ADJUST_SL' | 'EMERGENCY_CLOSE' | 'SCALE_OUT';
  newStopLoss?: number;
  closeSize?: number;         // For scale out (0-1)
  pnlPct: number;
  peakPnl: number;
  drawdown: number;
  timeInPosition: number;     // Minutes
  gateScoreAtEntry: number;   // Score 0-10 at entry time
  reasoning: string;
}
```

## Invalid Position Handling

### entry_price = 0 Rule

Position có `entry_price = 0` hoặc `INVALID` state **KHÔNG thể đặt Stop Loss** (SL calculation = 0 × multiplier = 0 → exchange reject).

**Xử lý:**
1. SLGuardian skip SL monitoring/recovery cho positions có `entry_price ≤ 0`
2. Log warning + alert admin
3. **KHÔNG retry** — retry vô hạn vì SL price luôn = 0
4. Nếu position vẫn open trên exchange → force close qua reconcile

**Lý do:** Golden Rule #1 ("KHÔNG BAO GIỜ giữ position không có SL") conflict với scenario entry_price=0 — vị không thể đặt SL → phải force close thay vì retry.

## Used By

- **Exchange Orchestrator** — Execute SL adjustment / close / scale out
- **Learning Domain** — Closed trade record triggers learning
