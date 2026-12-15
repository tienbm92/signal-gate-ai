# Production Configuration — Signal Gate AI

> **Source of truth:** `config/score-config.json` + `backend/src/config/`
> **Last updated:** 2026-06-02
> **Environment:** Production (Binance live)
> **Balance:** ~70 USDT

---

## Score Config (`config/score-config.json`)

### Signal Scoring

| Parameter | Value | Notes |
|-----------|-------|-------|
| `signal.minScore` | **8** (↑ Phase 12) | Gate score threshold (0-10 scale) |
| Evidence count | 10 | All enabled |
| `mfrAdjustment.high` | -2.0 | High MFR reduces score by 2 |

### Entry Tiers

| Tier | Parameter | Value | Notes |
|------|-----------|-------|-------|
| Tier 0 | `fear_greed_min` | 15 | Minimum fear/greed index |
| Tier 0 | `btc_4h_change_min` | -5.0 | Max BTC 4h drop % |
| Tier 0 | `mfr_max_label` | "ELEVATED" | Max market fire risk |
| Tier 1 | `min_score` | 50 | Entry technical score (0-100) |
| Tier 1 | `sr_max_distance_pct` | 15 | Max S/R distance % |
| Tier 1 | `rsi_long_min` | 50 | Min RSI for longs |
| Tier 1 | `rsi_short_max` | 50 | Max RSI for shorts |
| Tier 1 | `volume_min_ratio` | 1.0 | Min volume ratio |
| Tier 2 | `min_volume_24h` | 1,000,000 | Min 24h volume (USD) |
| Tier 2 | `min_atr_pct` | 1.0 | Min ATR % |
| Tier 2 | `max_concurrent_positions` | 3 | Max open positions |
| Tier 3 | `edge_floor` | 0.25 | Min edge for entry |
| Tier 3 | `max_sl_distance_atr.high_score` | 2.0 | Max SL ATR multiplier |
| Tier 3 | `max_sl_distance_atr.mid_score` | 2.5 | |
| Tier 3 | `max_sl_distance_atr.low_score` | 3.5 | |

### Risk Limits

| Parameter | Value | Notes |
|-----------|-------|-------|
| `risk.max_leverage` | 5x | |
| `risk.max_position_size_usd` | $1,000 | Per position notional |
| `risk.max_total_exposure_usd` | $5,000 | Total portfolio notional |
| `risk.max_loss_pct` | 50.0% | Max potential loss from SL × leverage |

---

## Decision Engine

### Alignment Thresholds

| Signal Type | Bullish | Bearish | Conflict |
|-------------|---------|---------|----------|
| Oversold | +0.10 | - | -0.30 |
| Overbought | - | -0.10 | +0.30 |
| Volume Spike | +0.15 | -0.15 | - |
| Breakout | +0.10 | -0.10 | - |

### Confirmation Requirements

| Parameter | Value |
|-----------|-------|
| `volume_min_ratio` | 1.2 |
| `mtf_min_adx` | 20 |
| `sr_max_distance_pct` | 1.5 |
| `strong_min_confirms` | 2 |
| `weak_min_confirms` | 1 |

### Confidence Levels

| Level | Base Confidence | Min Gate Score |
|-------|----------------|----------------|
| Strong | 0.60 | - |
| Weak | 0.45 | 5 |

---

## Dynamic Adjustments

### Position Sizing

| Parameter | Value | Changed |
|-----------|-------|---------|
| `basePct` | **4.0%** | Phase 12 (was 8.0%) |
| `maxPctPerPosition` | **10.0%** | Phase 12 (was 20.0%) |
| `maxConcurrentPositions` | 3 | |
| `maxTotalExposurePct` | 50.0% | |
| `scoreMultiplier.denominator` | 7.0 | |
| `scoreMultiplier.minMultiplier` | 0.3 | |
| `scoreMultiplier.maxMultiplier` | 1.5 | |

### Daily Loss Guard

| Threshold | Action | Changed |
|-----------|--------|---------|
| -3.0% | pause_entries | Phase 12 (was -5.0%) |
| -5.0% | stop_trading | Phase 12 (was -8.0%) |

### Exit Thresholds (Updated Phase 12)

| Setting | High Score | Mid Score | Low Score |
|---------|-----------|-----------|-----------|
| `emergencySlPct` | **-10%** (was -15%) | **-8%** (was -12%) | -5% |
| `drawdownExitPct` | **5%** (was 8%) | **4%** (was 5%) | 3% |
| `staleTimeStopMin` | **360** (was 180) | **240** (was 120) | 180 |
| `scaleOutMinPct` | 5% | 5% | 3% |
| `lockBeMinPct` | 3% | 3% | 2% |

### Trailing Stop (NEW Phase 12)

| PnL Threshold | Action | Distance |
|---------------|--------|----------|
| +1% | Breakeven | - |
| +3% | Trail | 1.5% |
| +5% | Trail | 1.0% |
| +10% | Trail | 0.5% |

### Profit Protection

| Score Tier | Peak Threshold | Scale-Out Ratio | Changed |
|------------|---------------|-----------------|---------|
| High | **20%** (was 10%) | 30% | Phase 12 |
| Mid | **25%** (was 15%) | 30% | Phase 12 |
| Low | 15% (unchanged) | 50% | |

---

## Symbol Filter

### Current Blacklist

```json
[
  "BSBUSDT",
  "PLAYUSDT",
  "EDENUSDT",
  "CGPTUSDT",
  "UBUSDT",
  "SKYAIUSDT",
  "DUSDT",
  "XLMUSDT",
  "1000PEPEUSDT",
  "1000LUNCUSDT",
  "DRIFTUSDT",
  "ESPORTSUSDT",
  "PRLUSDT"
]
```

### Review Settings

| Parameter | Value |
|-----------|-------|
| `reviewCooldownDays` | 7 |
| `unlockCriteria.minRecentTrades` | 3 |
| `unlockCriteria.minWinRate` | 0.35 |
| `unlockCriteria.minAvgPnl` | 0.0 |

---

## Time Filters

| Period | Hours (VN) | Scan Interval |
|--------|-----------|---------------|
| Night | 21-05 | 30 minutes |
| Morning | 06-13 | 10 minutes |
| Afternoon | 14-20 | 15 minutes |

---

## Learning Thresholds

| Parameter | Value | Notes |
|-----------|-------|-------|
| `winrate_block_threshold` | 0.25 | Block entry if WR < 25% |
| `avoid_confidence_threshold` | 0.6 | Avoid low confidence signals |
| `rsi_extreme_oversold` | 30 | Extreme RSI level |
| `rsi_extreme_oversold_buffer` | 40 | Buffer zone |

---

## Exchange

| Parameter | Value |
|-----------|-------|
| `min_notional_usd` | $5.00 |

---

## Config Change Log

| Date | Change | Reason |
|------|--------|--------|
| 2026-05-25 | Add `edge_floor: 0.25` | Prevent entries with poor edge (ESPORTS incident) |
| 2026-05-25 | Add `symbolFilter.blacklist` | Block worst performers |
| 2026-06-02 | `minScore` 7 → 8 | Reduce overtrading |
| 2026-06-02 | `basePct` 8 → 4 | Reduce position size for small balance |
| 2026-06-02 | `emergencySlPct` tighter | Reduce SL damage |
| 2026-06-02 | `drawdownExitPct` tighter | Faster exit on drawdown |
| 2026-06-02 | `staleTimeStopMin` longer | Reduce false stale closes |
| 2026-06-02 | `profitProtection` thresholds higher | Let winners run |
| 2026-06-02 | Enable trailing stop tiers | Lock in profits automatically |
| 2026-06-02 | `dailyLossGuard` thresholds tighter | Protect small balance |
| 2026-06-02 | Add 8 symbols to blacklist | Stop bleeding from worst symbols |
