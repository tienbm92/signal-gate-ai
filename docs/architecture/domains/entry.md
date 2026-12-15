# Entry Domain — L5 5-Tier Gate

> **Question:** "Entry NGAY hay chờ?"
> **Responsibility:** Cascade gate — 5 tiers, pass/fail
> **Config scope:** Tier thresholds, risk limits

---

## Architecture

Cascade — mỗi tier là gate pass/fail. Fail tier nào → skip ngay.

```
Tier 0 → Tier 0.5 → Tier 1 → Tier 2 → Tier 3 → Place Order
  ↓         ↓         ↓        ↓        ↓
  FAIL?    FAIL?     FAIL?    FAIL?    FAIL?
    → SKIP  → SKIP    → SKIP   → SKIP   → SKIP
```

---

## Tier 0: Market Trend Filter

**Question:** "Market condition có cho phép entry?"

| Condition | Result |
|-----------|--------|
| Fear & Greed < 15 | FAIL |
| BTC 4h change < -5% | FAIL |
| MFR = HIGH | FAIL |
| Otherwise | PASS |

## Tier 0.5: Learning Context

**Question:** "Historical patterns có cảnh báo gì?"

- Load distilled rules từ Learning Domain
- Check nếu current setup matches any "avoid" rule → FAIL

## Tier 1: Technical Entry

**Question:** "Technical setup đủ mạnh?"

| Criteria | Threshold |
|----------|-----------|
| Technical Score | >= 35 (scaled from Gate score) |
| S/R Proximity | <= 15% from level |
| RSI (LONG) | >= 50 |
| RSI (SHORT) | <= 50 |
| Volume | >= 1.0× average |

**Gate score scaling:** L3 Gate score ∈ [0,10] → Technical Score ∈ [0,100]. Công thức: `technicalScore = gateScore × 10`. Ví dụ: gateScore = 5 → technicalScore = 50 (>= 35 → PASS).

All must pass → PASS.

## Tier 2: Risk Filter

**Question:** "Risk parameters hợp lệ?"

| Criteria | Threshold |
|----------|-----------|
| Min 24h volume | >= $1M |
| ATR % | >= 1% |
| Max concurrent positions | < config limit |
| Symbol cooldown | Not in cooldown |

### Symbol Cooldown Mechanism

- **Trigger:** Entry Domain reject 1 symbol trong 3 cycles liên tiếp (`cancelStreak >= 3`)
- **Duration:** 2 giờ từ thời điểm reject cuối cùng (`cooldownUntil = lastCancelled + 2h`)
- **Reset:** `cancelStreak = 0` khi symbol có trade successful (Entry PASS + order filled)
- **Check:** Entry Tier 2 kiểm tra `symbol_cooldowns` table — nếu `now < cooldownUntil` → FAIL
- **Storage:** `symbol_cooldowns` table (shared, no user FK)
- **Scope:** Per-symbol global (không per-user) — symbol risky với mọi user

### Circuit Breaker Mechanism (Pre-Entry Protection)

Ngăn rapid-fire entries — nếu có quá nhiều entry liên tiếp trong thời gian ngắn → pause.

- **Trigger:** Số entries trong 1 giờ >= `circuit_breaker_max_per_hour` (default: 5)
- **Duration:** Pause đến đầu giờ tiếp theo (reset mỗi hour)
- **Scope:** Per-user — mỗi user có limit riêng
- **Check:** EntryWorker kiểm tra trước khi place order
- **Storage:** `user_entry_log` table — count entries WHERE created_at > NOW() - 1h
- **Reason:** Giảm risk cascade SL hits — nhiều positions mở cùng lúc = total exposure cao

```typescript
// Check trước Tier 0:
recentEntries = db.countUserEntries(userId, last_1h)
if (recentEntries >= config.circuit_breaker_max_per_hour) {
    return { failedAt: -1, reason: `Circuit breaker: ${recentEntries} entries in last hour` };
}
```

## Tier 3: Thesis Validation

**Question:** "Prediction còn valid?"

| Check | Criteria |
|-------|----------|
| TTL expired | current_time < created_at + thesisTtl |
| Price in zone | price ∈ [entryZone.low, entryZone.high] |
| Direction flipped | market_direction hasn't reversed |
| SL distance | invalidation still reasonable |

---

## Config (per user)

```json
{
  "entry": {
    "tier0": {
      "fear_greed_min": 15,
      "btc_4h_change_min": -5.0,
      "mfr_max_label": "ELEVATED"
    },
    "tier1": {
      "min_score": 35,
      "sr_max_distance_pct": 15,
      "rsi_long_min": 50,
      "rsi_short_max": 50,
      "volume_min_ratio": 1.0
    },
    "tier2": {
      "min_volume_24h": 1000000,
      "min_atr_pct": 1.0,
      "max_concurrent_positions": 3
    },
    "tier3": {
      "ttl_grace_period_min": 5,
      "entry_zone_tolerance_pct": 0.5
    },
    "risk": {
      "max_leverage": 5,
      "max_position_size_usd": 1000,
      "max_total_exposure_usd": 5000
    },
    "positionSizing": {
      "_comment": "Score-driven position sizing — see docs/plans/dynamic-position-sizing.md",
      "basePct": 8.0,
      "maxPctPerPosition": 20.0,
      "maxTotalExposurePct": 50.0,
      "scoreMultiplier": "gateScore / 70 (normalized around mid-tier)",
      "balanceThresholds": "Low (<$50): 3%, Normal ($50-500): 8%, High (>$500): 10%",
      "volatilityAdjustment": "ATR > 5% → 0.7x, ATR > 10% → 0.5x"
    }
  }
}
```

---

## Leverage Calculation

Entry Domain tính leverage từ `predictions.confidence` (numeric ∈ [0,1]) trước khi place order.

### Confidence: Numeric → Categorical Mapping

Layer 4 (Decision Domain) output `confidence` dưới dạng DECIMAL(5,4) ∈ [0,1]. Entry Domain phải convert sang categorical để tính leverage:

| Confidence (numeric) | Categorical | Max Leverage |
|---------------------|-------------|--------------|
| ≥ 0.80 | HIGH | 5x |
| ≥ 0.50 | MEDIUM | 3x |
| < 0.50 | LOW | 1x (skip entry) |

### Leverage Formula

```typescript
function getLeverageFromConfidence(confidence: number, maxLeverage: number): number {
    const categorical = confidence >= 0.80 ? 'HIGH'
        : confidence >= 0.50 ? 'MEDIUM'
        : 'LOW';

    const leverage = categorical === 'HIGH' ? maxLeverage
        : categorical === 'MEDIUM' ? Math.ceil(maxLeverage * 0.6)
        : 1;

    return Math.max(3, Math.min(leverage, maxLeverage)); // floor 3x, cap at maxLeverage
}
```

**Risk check:** `slDistancePct × leverage ≤ 5%` — nếu vượt → giảm leverage hoặc skip entry.

**Note:** Confidence < 0.50 → LOW leverage → entry bị reject ở Tier 2 (Risk Filter) nếu leverage < 3x.

### Dynamic Leverage Boost

Khi notional tính từ `positionUsd × analyst_leverage < $100` (Binance minimum), hệ thống auto-boost leverage lên mức cần thiết để đạt $100 notional.

**Formula:**
```typescript
neededLeverage = ceil(MIN_NOTIONAL / positionUsd)
actualLeverage = min(neededLeverage, maxLeverage)
```

**Behavior:**
- Enabled by default (`safety.dynamicLeverage = true`)
- Only boosts UP từ analyst's leverage — không giảm
- Capped tại `safety.maxLeverage` (per-symbol Binance limit)
- Nếu neededLeverage > maxLeverage → skip entry + log error chi tiết

**Khi nào entry vẫn fail:**

| Balance | PositionPct | sizeRatio | positionUsd | Leverage cần | Nếu maxLeverage=75 |
|---------|------------|-----------|-------------|-------------|-------------------|
| $50 | 5% | 0.35 | $0.875 | 114x | ❌ Fail |
| $50 | 5% | 0.70 | $1.75 | 57x | ✅ Pass |
| $100 | 5% | 0.35 | $1.75 | 57x | ✅ Pass |
| $200 | 5% | 0.35 | $3.50 | 29x | ✅ Pass |

**Risk Warning:** High leverage = high risk. SL Guardian vẫn hoạt động bình thường nhưng liquidation distance ngắn hơn. Monitor closely.

---

## Output

Entry Domain trả về 1 trong 2 kết quả:

### Pass — OrderReady

```typescript
interface OrderReady {
  symbol: string;
  side: 'BUY' | 'SELL';            // BUY = LONG, SELL = SHORT
  size: number;                     // Position size (contracts)
  leverage: number;                 // Leverage multiplier
  entryPrice: number;               // Current market price
  stopLoss: number;                 // Initial SL (từ Entry Tier 3 invalidation)
  takeProfit: number;               // Initial TP (từ Entry Tier 3 target)
  tier: number;                     // Last tier passed (0-3)
  reasoning: string;                // Summary của cascade
}
```

### Fail — Skip

```typescript
interface Skip {
  symbol: string;
  failedAt: number;                 // Tier number where failed (0-3)
  reason: string;                   // Why it failed
}
```

**Note:** `EntryResult` interface cũ đã được replace bởi `OrderReady | Skip` union. Gate score (0-10) được scaled × 10 → Technical Score (0-100) cho Tier 1.

## Used By

- **Exchange Orchestrator** — OrderReady[] → place orders on exchange
- **Position Domain** — New positions enter at NEW state (từ OrderReady)
