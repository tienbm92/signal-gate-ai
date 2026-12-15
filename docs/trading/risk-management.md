# Risk Management — Signal Gate AI

> **Source of truth:** `config/score-config.json` → all config values documented here
> **Last updated:** 2026-06-02
> **Phase:** 12 — Balance Growth Optimization

---

## Risk Controls Overview

Signal Gate has **7 layers** of risk protection, applied in order:

```
1. Symbol Filter (Blacklist)     → Block bad symbols entirely
2. Score Gate (minScore)          → Reject weak signals
3. Position Sizing                → Limit exposure per trade
4. Daily Trade Limit              → Cap total trades per day
5. Daily Loss Guard               → Pause/stop on daily losses
6. Emergency SL / Drawdown Exit   → Auto-close losing positions
7. Balance Guard                  → Stop all trading if balance critical
```

---

## 1. Symbol Filter (Blacklist)

**Config path:** `symbolFilter.blacklist`

### Current Blacklist
| Symbol | Reason | Total PnL Lost |
|--------|--------|---------------|
| BSBUSDT | Blacklisted | Was profitable, review later |
| PLAYUSDT | 36 trades, -14.98 USDT | -14.98 |
| EDENUSDT | 19 trades, -10.23 USDT | -10.23 |
| CGPTUSDT | 21 trades, -2.39 USDT | -2.39 |
| UBUSDT | 14 trades, -4.88 USDT | -4.88 |
| SKYAIUSDT | 19 trades, -55.52 USDT | -55.52 |
| DUSDT | 2 trades, -52.26 USDT | -52.26 |
| XLMUSDT | 20 trades, -22.99 USDT | -22.99 |
| 1000PEPEUSDT | 5 trades, -21.88 USDT | -21.88 |
| 1000LUNCUSDT | 10 trades, -18.90 USDT | -18.90 |
| DRIFTUSDT | 7 trades, -14.60 USDT | -14.60 |
| ESPORTSUSDT | 36 trades, -12.27 USDT | -12.27 |
| PRLUSDT | 4 trades, -11.88 USDT | -11.88 |

### Review Criteria (from config)
```json
"reviewCooldownDays": 7,
"unlockCriteria": {
  "minRecentTrades": 3,
  "minWinRate": 0.35,
  "minAvgPnl": 0.0
}
```

After 7 days, system re-evaluates blacklisted symbols. A symbol unlocks only if:
- At least 3 recent trades
- Win rate ≥ 35%
- Average PnL ≥ 0

---

## 2. Score Gate

**Config path:** `signal.minScore`

| Setting | Value | Description |
|---------|-------|-------------|
| `minScore` | **8** (↑ from 7) | Gate score 0-10. Scores below this rejected |
| `entry.tier1.min_score` | 50 | 0-100 scale entry tier threshold |

### Score Boosts (performance-driven)
The system dynamically adjusts score requirements based on recent performance:

| Performance Tier | 24h WR | Score Boost | Size Multiplier | Block Entry? |
|-----------------|--------|-------------|-----------------|-------------|
| Excellent | >65% | -10 (easier) | 1.2x | No |
| Good | >55% | -5 (easier) | 1.1x | No |
| Normal | >45% | 0 | 1.0x | No |
| Warning | >35% | +10 (harder) | 0.7x | No |
| Poor | >25% | +20 (much harder) | 0.4x | No |
| Critical | Any | +999 (block) | 0.1x | **Yes** |

### Time-Based Adjustments
| Window (VN time) | Score Boost | Reason |
|------------------|-------------|--------|
| 21:00-23:00 | +10 | Vietnamese evening chop — harder to enter |

---

## 3. Position Sizing

**Config path:** `dynamicAdjustments.positionSizing`

| Setting | Value | Description |
|---------|-------|-------------|
| `basePct` | **4.0%** (↓ from 8.0%) | Base position size as % of balance |
| `maxPctPerPosition` | **10.0%** (↓ from 20.0%) | Max single position size |
| `maxConcurrentPositions` | 3 | Max open positions at once |
| `maxTotalExposurePct` | 50.0% | Max total portfolio exposure |

### Balance Tier Adjustment
| Balance Range | basePct |
|---------------|---------|
| < $50 | 3.0% |
| $50-$500 | 8.0% (overridden to 4.0% by Phase 12) |
| > $500 | 10.0% |

### Score Multiplier
```
scoreMultiplier = (gateScore/10 / 7.0) * 1.0
Range: 0.3x to 1.5x
```

### Volatility Adjustment
| ATR % | Multiplier | Effect |
|-------|-----------|--------|
| < 5% | 1.0x | Normal |
| 5%-10% | 0.7x | Reduce size |
| > 10% | 0.5x | Halve size |

### Example Calculation (balance $70, score 8/10)
```
basePct = 4.0%
scoreMultiplier = (8/10) / 7.0 = 1.143
edgeRetention = 0.8 (example)
marketAdj = 1.0 (normal vol)

sizePct = 4.0 × 1.143 × 0.8 × 1.0 = 3.66%
sizeUsd = 70 × 0.0366 = $2.56
```

---

## 4. Daily Trade Limit

**Config path:** `dynamicAdjustments.dailyTradeLimit` (new — Phase 12)

| Setting | Value | Description |
|---------|-------|-------------|
| `enabled` | true | |
| `maxTradesPerDay` | 30 | Hard cap on daily trades |
| `action` | pause_entries | Stop new entries when reached |

---

## 5. Daily Loss Guard

**Config path:** `dynamicAdjustments.dailyLossGuard`

| Threshold | Action | Trigger |
|-----------|--------|---------|
| -3.0% | pause_entries | Warn and stop new entries |
| -5.0% | stop_trading | Stop all trading immediately |

**Implementation:** `backend/src/config/dailyLossGuard.ts`

Queries DB for today's cumulative PnL as percentage of starting balance.
Checked before each entry attempt.

---

## 6. Emergency SL / Drawdown Exit

**Config path:** `dynamicAdjustments.exitThresholds`

### Per-Score-Tier Thresholds

| Setting | High Score (7-10) | Mid Score (5-6.9) | Low Score (0-4.9) |
|---------|-------------------|-------------------|-------------------|
| emergencySlPct | -10% | -8% | -5% |
| drawdownExitPct | 5% from peak | 4% from peak | 3% from peak |
| positionAgeGuardMin | 15 min | 10 min | 5 min |
| lockBeMinPct | 3% profit | 3% profit | 2% profit |
| lockBeMinTimeMin | 10 min | 15 min | 15 min |
| scaleOutMinPct | 5% profit | 5% profit | 3% profit |
| scaleOutMinTimeMin | 15 min | 20 min | 15 min |
| staleTimeStopMin | 360 min | 240 min | 180 min |
| tightenSlTimeMin | 240 min | 120 min | 60 min |
| emergencyOverrideMin | 5 min | 4 min | 3 min |

### Profit Protection (Scale-Out)

| Score Tier | Peak Threshold | Scale-Out Ratio |
|------------|---------------|-----------------|
| High | 20% | 30% of position |
| Mid | 25% | 30% of position |
| Low | 15% | 50% of position |

### Trailing Stop Tiers

| PnL Threshold | Action |
|---------------|--------|
| +1% | Move SL to breakeven |
| +3% | Trail at 1.5% distance |
| +5% | Trail at 1.0% distance |
| +10% | Trail at 0.5% distance |

### Emergency Overrides (bypass age guard)

| Condition | PnL Threshold |
|-----------|---------------|
| Gate score 75+ | -12% PnL |
| Gate score 60-74 | -8% PnL |
| Gate score 40-59 | -8% PnL |
| Gate score <40 | -6% PnL |

---

## 7. Balance Guard

**Config path:** `dynamicAdjustments.balanceGuard` (new — Phase 12)

| Setting | Value | Description |
|---------|-------|-------------|
| `enabled` | true | |
| `warningBalance` | $60.00 | Pause entries if below |
| `criticalBalance` | $50.00 | Stop all trading if below |
| `action` | stop_all_trading | Emergency stop |

---

## Risk Budget Summary

With current config (balance $70):

| Parameter | Value | Dollar Amount |
|-----------|-------|---------------|
| Position size (base) | 4% | $2.80 |
| Max position size | 10% | $7.00 |
| Max total exposure | 50% | $35.00 |
| Max loss per trade (SL) | ~10% of position | ~$0.28 |
| Daily loss pause | -3% of balance | -$2.10 |
| Daily loss stop | -5% of balance | -$3.50 |
| Critical balance | $50.00 | (from $70 = -28.6%) |
| Max trades/day | 30 | |

**Worst case single day (30 trades, all hit SL):** 30 × $0.28 = $8.40 → daily loss guard triggers at -$3.50 after ~12 trades

**Expected daily range (45% WR, R/R 1.5+):** +$1.00 to +$5.00 net

---

## Leverage Management

**Config path:** `dynamicAdjustments.leverage`

### By Confidence
| Confidence | Max Leverage |
|-----------|-------------|
| >75% | 5x |
| >65% | 4x |
| >55% | 3x |
| <55% | 2x |

### By Gate Score
| Score Range | Multiplier |
|-------------|-----------|
| 7.0-10.0 | 1.2x |
| 5.0-6.9 | 1.0x |
| 3.0-4.9 | 0.7x |
| Fallback | 0.8x |

---

## Consecutive Loss Cooldown

**Config path:** `dynamicAdjustments.consecutiveLossCooldown`

| Consecutive Losses | Cooldown Duration | Reason |
|-------------------|-------------------|--------|
| 1 | 30 minutes | auto_cooldown_after_sl |
| 2 | 120 minutes | auto_blacklist_multiple_sl |
| 3 | 360 minutes | auto_blacklist_repeated_loss |
