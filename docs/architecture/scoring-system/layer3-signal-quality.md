# Layer 3 — Signal Quality (Gate)

> **Question:** "Symbol này có signal kỹ thuật đáng tin?"
> **Method:** Weighted Sum → score ∈ [0,10]
> **Last updated:** 2026-08-03 — Added SIDEWAYS regime evidence

---

## Evidence — 6 Core Indicators + 3 SIDEWAYS Evidence

### Core Evidence (all regimes)

| # | Evidence | Weight | Score cao nhất | Trigger |
|---|----------|--------|---------------|---------|
| 1 | RSI Signal | 0.20 | 10 | RSI < 40 (oversold) hoặc RSI > 65 (overbought) |
| 2 | MACD Crossover | 0.20 | 10 | MACD cross signal + histogram direction |
| 3 | Volume Surge | 0.15 | 10 | Volume > 3× average |
| 4 | S/R Proximity | 0.15 | 10 | Price within 5% of key support/resistance |
| 5 | Pattern Detection | 0.15 | 10 | Chart pattern detected (head-shoulders, flag, wedge) |
| 6 | Timeframe Alignment | 0.15 | 10 | 15m + 1h + 4h same signal direction |

### SIDEWAYS Evidence (regime-aware, only when symbol regime = SIDEWAYS)

| # | Evidence | Points | Trigger |
|---|----------|--------|---------|
| 7 | EMA Proximity | +2 | `ema_proximity` trigger — price near EMA200 (bounce zone) |
| 8 | Bollinger Squeeze | +2 | `bollinger_squeeze` trigger — volatility contraction → imminent breakout |
| 9 | RSI Mean Reversion | +1 | RSI 40-45 hoặc 55-60 (mean reversion potential in ranges) |

**Max SIDEWAYS bonus:** +5 pts (2+2+1). Combined with triggers max 4 pts = 9 pts (capped at 10).

### Regime Detection

SIDEWAYS evidence kích hoạt khi **symbol-level regime = SIDEWAYS** (từ `brief.marketRegime.regime`), không phải market-level regime. Một altcoin có thể đang SIDEWAYS dù BTC đang STRONG_TREND.

```
if regime ∈ {SIDEWAYS, LOW_VOLATILITY}:
    → add SIDEWAYS evidence
else:
    → core evidence only (backward compatible)
```

## Weighted Sum Formula

**Evidence scoring:** Mỗi evidence trả về giá trị ∈ [0,1] (0 = không trigger, 1 = trigger mạnh nhất). Một số evidence có partial scoring:

| Evidence | Scoring Function |
|----------|-----------------|
| RSI Signal | `1.0` nếu RSI < 30 hoặc RSI > 70; `0.5` nếu RSI < 40 hoặc RSI > 65; `0` otherwise |
| MACD Crossover | `1.0` nếu cross + histogram confirm; `0.5` nếu chỉ cross; `0` không cross |
| Volume Surge | `min(volumeRatio / 3.0, 1.0)` — linear scale đến 3× |
| S/R Proximity | `max(0, 1 - distancePct / 5.0)` — linear decay từ 5% |
| Pattern Detection | `1.0` nếu pattern mạnh (HS, wedge); `0.5` nếu pattern yếu; `0` không pattern |
| Timeframe Alignment | `1.0` nếu 3/3 TF cùng hướng; `0.67` nếu 2/3; `0.33` nếu 1/3; `0` nếu 0/3 |

**Formula:**
```
raw_score = Σ(w_i × evidence_score_i)  // evidence_score_i ∈ [0,1], weights sum = 1.0
final_score = raw_score × 10           // normalize to [0,10]
```

**Ví dụ:** RSI=28 (1.0) + MACD cross (1.0) + Volume 2.5× (0.83) + S/R 3% (0.4) + No pattern (0) + 2/3 TF (0.67)
→ raw = 0.20×1.0 + 0.20×1.0 + 0.15×0.83 + 0.15×0.4 + 0.15×0 + 0.15×0.67 = 0.7245
→ final = 7.245 → **7.2** (PASS)

## Edge Cases

- **Missing data:** Nếu 1 evidence không có data (ví dụ: MACD không compute được), redistribute weight của evidence đó cho các evidence còn lại proportionally
- **All evidence = 0:** final_score = 0 → REJECT
- **Max evidence:** final_score = 10 → STRONG PASS

## Signal Type Detection

Gate không chỉ output score, mà còn **phân loại signal type**:

| Signal Type | Condition | Typical Context |
|-------------|-----------|-----------------|
| **OVERSOLD** | RSI < 40 + price near support | Bounce potential |
| **OVERBOUGHT** | RSI > 65 + price near resistance | Pullback potential |
| **VOLUME_SPIKE** | Volume > 3× average + price breakout | Momentum play |
| **BREAKOUT** | Price breaks key level + volume confirm | Trend continuation |
| **NONE** | Không có signal rõ ràng | Low quality |

## Output

```typescript
{
  symbol: 'BTCUSDT',
  score: 7.5,                    // ∈ [0,10]
  signalType: 'OVERSOLD',        // Signal category
  reasoning: 'RSI=28 + volume 2.5x + S/R proximity',
  brief: MarketBrief             // Full market brief for Lead phase
}
```

## Gate Thresholds

| Score Range | Decision | Next Step |
|-------------|----------|-----------|
| >= 8 | **STRONG PASS** | Qualified, high priority |
| 5–7 | **PASS** | Qualified, normal priority |
| 3–4 | **WEAK** | Not qualified (filter out) |
| < 3 | **REJECT** | Not qualified |

## MFR Adjustment

Gate score bị điều chỉnh bởi MFR (L1):

```
adjusted_score = raw_score + mfr_adjustment
```

| MFR Label | Adjustment | Effect |
|-----------|------------|--------|
| LOW | +0 | Không thay đổi |
| MODERATE | -0.5 | Giảm nhẹ |
| ELEVATED | -1.0 | Giảm đáng kể |
| HIGH | -2.0 | Giảm mạnh — chỉ signal rất mạnh mới pass |

## File

- `backend/src/domains/signal/gateScoring.ts` — `calculateGateScoreWithBreakdown()` (regime-aware)
- `backend/src/workers/scannerWorkerV3.ts` — `fallbackGateBatch()` (passes symbol-level regime)

## Changelog

- **2026-08-03:** Added SIDEWAYS evidence (Option B) — ema_proximity (+2), bollinger_squeeze (+2), rsi_mean_reversion (+1). Uses symbol-level regime from scanner, not market-level. Fixes gate lock-out in SIDEWAYS where max score = 4 < threshold 5.
- **2026-07-13:** Extracted pure functions from ScannerWorkerV3 for testability.

## Usage

Gate output được dùng bởi:
1. **Filter** — Qualified symbols (score >= 5) → vào L4
2. **L4 Direction Decision** — Signal type + score cho alignment evidence
3. **L5 Entry Gate Tier 1** — Technical score reuse (>= 35 threshold)
