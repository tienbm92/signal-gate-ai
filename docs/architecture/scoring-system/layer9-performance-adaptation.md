# Layer 9 — Performance Adaptation

> **Question:** "Hệ thống đang perform thế nào, và cần điều chỉnh gì?"
> **Method:** Real-time DB queries → tier matching → dynamic parameter adjustment

---

## Architecture

L9 là **2-dimensional adjustment** — kết hợp gate score (prediction quality) với performance feedback (real-time trading results).

```
Gate Score (L3) ──────┐
                      ├──→ Combined Adjustment → Tier 1, Sizing, Leverage
Performance (L9) ─────┘
```

### Why 2-Dimensional?

Gate score cho biết chất lượng prediction NHƯNG KHÔNG biết:
- 24h qua WR đang tụt 37% → vẫn cho entry score 50
- Symbol vừa thua 3 lần liên tiếp → cooldown có nhưng không chặn entry mới với score đủ
- Balance đang giảm liên tục 5 ngày → vẫn aggressive như bình thường

Performance tiers bổ sung feedback loop: **system học từ kết quả thực tế**.

---

## Tier Definitions

### Performance Tiers (score-config.json → dynamicAdjustments.performanceTiers)

| Tier | 24h WR | Consec Loss | Daily PnL | ScoreBoost | SizeMult | LevMult | Block? |
|------|--------|-------------|-----------|------------|----------|---------|--------|
| Excellent | ≥58% | ≤2 | ≥0% | -10 | ×1.2 | ×1.1 | No |
| Good | ≥50% | ≤3 | ≥-1% | -5 | ×1.1 | ×1.0 | No |
| Normal | ≥42% | ≤4 | ≥-3% | 0 | ×1.0 | ×1.0 | No |
| Warning | ≥35% | ≤5 | ≥-5% | +10 | ×0.7 | ×0.8 | No |
| Poor | ≥25% | ≤7 | ≥-8% | +20 | ×0.4 | ×0.6 | No |
| Critical | — | — | — | +999 | ×0.1 | ×0.3 | **YES** |

> **Critical tier:** Triggers when all higher tiers fail (wrMin=0.00, consecLossMax=99, dailyPnlPctMin=-999 — catches anything below "poor").

**Worst-tier wins**: nếu daily PnL trigger "poor" nhưng WR là "good", hệ thống dùng "poor".

---

## Data Flow

```
Every runCycle():
  1. Query 24h rolling WR (from trades table)
  2. Query 4h rolling WR (from trades table)
  3. Query daily cumulative PnL% (from trades + exchange_balances)
  4. Count consecutive losses (last 10 trades)
  5. Match worst tier
  6. Cache result (30s TTL)
  7. Apply adjustments in Tier 1, sizing, leverage
```

> **LookbackHours:** `[4, 24]` — both 4h and 24h rolling windows are queried for WR and PnL stats, enabling fast-reaction short-window checks alongside the full-day baseline.

---

## Integration Points

### Tier 1 (Entry Score)
```
requiredScore = base(50)
  + gateScoreAdjustment      // from entryThresholdResolver (high=0, mid=+5, low=+15)
  + symbolWinrateBoost       // from cooldownRegistry
  + timeBasedAdjustment      // from timeBased windows
  + performanceScoreBoost    // ← L9: -10 to +999

// ⚠️ Trust-based inversion: When gateScore is HIGH but performance tier
// is WARNING/POOR/CRITICAL, the poor performance overrides high confidence —
// the system distrusts its own predictions during drawdown periods.
```

### Position Sizing
```
finalSize = baseSizePct
  × scoreMultiplier          // from positionSizing.scoreMultiplier
  × performanceSizeMult      // ← L9: ×0.1 to ×1.2
  × riskMultiplier           // from symbol risk
```

### Leverage
```
finalLeverage = baseLev
  × scoreMultiplier          // from leverage.byGateScore
  × volatilityMultiplier     // from ATR
  × trendFactor              // from BTC trend
  × positionCrowding         // from open positions
  × performanceLevMult       // ← L9: ×0.3 to ×1.1
```

### Score-Based Scale-Out Close %

Scale-out close percentage varies by performance tier:
- Excellent: close 30% (keep more exposure)
- Good/Normal: close 50% (standard)
- Warning: close 60% (scale out more aggressively)
- Poor: close 70%

---

## Additional Guards

### Daily Loss Guard (dynamicAdjustments.dailyLossGuard)
| Daily PnL | Action |
|-----------|--------|
| ≤ -2% | Pause entries (log warning, continue cycle) |
| ≤ -3.5% | Stop trading (skip entire cycle) |

### Consecutive Loss Cooldown (dynamicAdjustments.consecutiveLossCooldown)
| Consecutive SL | Cooldown |
|----------------|----------|
| 1 loss | 30 min per symbol |
| 2 losses | 2 hours per symbol |
| 3+ losses | 6 hours per symbol |

---

## Self-Healing

Khi performance cải thiện → thresholds tự động relax:
- WR tăng từ 35% → 55% → tier chuyển từ "Warning" → "Good"
- ScoreBoost từ +10 → -5 → entry dễ hơn
- SizeMult từ ×0.7 → ×1.1 → position size lớn hơn
- Không cần restart system — config read từ JSON mỗi cycle (30s cache TTL)

---

## Files

- `backend/src/config/dynamicPerformanceAdjuster.ts` — Performance tier loader
- `backend/src/config/consecutiveLossTracker.ts` — Symbol cooldown after SL
- `backend/src/config/dailyLossGuard.ts` — Daily PnL guard
- `backend/src/config/exitThresholdResolver.ts` — Score-driven exit threshold resolution
- `backend/src/domains/position/scaleOut.ts` — Scale-out logic with score-based close %
- `backend/src/position/positionScoreReEvaluator.ts` — Re-evaluates position scores mid-life
- `backend/src/workers/entryWorker.ts` — Integration (runCycle, Tier 1, sizing, leverage)
- `config/score-config.json` — `performanceTiers`, `consecutiveLossCooldown`, `dailyLossGuard`
