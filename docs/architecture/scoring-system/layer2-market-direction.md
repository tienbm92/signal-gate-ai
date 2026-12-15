# Layer 2 — Market Direction

> **Question:** "BTC trend hướng nào?"
> **Method:** Noisy-OR — 5 evidence → P(bullish), P(bearish) độc lập

---

## Evidence — 5 BTC-centric Indicators

| # | Evidence | Weight | P(bullish) cao nhất | P(bearish) cao nhất |
|---|----------|--------|---------------------|---------------------|
| 1 | BTC Trend (EMA) | 0.25 | EMA50 > EMA200 + price above: 0.75 | EMA50 < EMA200 + price below: 0.75 |
| 2 | BTC 4h Change | 0.20 | +4h change > +2%: 0.70 | +4h change < -2%: 0.70 |
| 3 | RSI Momentum | 0.20 | RSI > 55 + rising (3 bars): 0.70 | RSI < 45 + falling (3 bars): 0.70 |
| 4 | Orderbook Imbalance | 0.15 | Bid depth > Ask 1.5×: 0.65 | Ask depth > Bid 1.5×: 0.65 |
| 5 | Funding Rate Bias | 0.10 | Negative funding (shorts pay): 0.60 | Positive funding (longs pay): 0.60 |

## Noisy-OR Formula

Tính độc lập cho 2 hướng:

```
P(bullish) = 1 - Π(1 - w_i × P_i_bullish)
P(bearish) = 1 - Π(1 - w_i × P_i_bearish)
net_direction = P(bullish) - P(bearish)  // ∈ [-1, +1]
```

Key: Bullish và Bearish là **độc lập** — cả 2 có thể cao (market conflict) hoặc cả 2 thấp (neutral).

## Output

```typescript
{
  probBullish: 0.62,            // P(bullish) ∈ [0,1]
  probBearish: 0.28,            // P(bearish) ∈ [0,1]
  netDirection: +0.34,          // ∈ [-1, +1]
  label: 'BULLISH',             // BULLISH / BEARISH / NEUTRAL / CONFLICT
  confidence: 0.72,             // |netDirection|
  keySignals: ['EMA crossover', 'RSI rising'],
  riskFactors: ['Funding rate elevated']
}
```

## Label Mapping

| Condition | Label |
|-----------|-------|
| P(bullish) > 0.45 AND P(bearish) > 0.45 | **CONFLICT** (market không rõ hướng) |
| netDirection > +0.15 AND P(bullish) > 0.35 | **BULLISH** |
| netDirection < -0.15 AND P(bearish) > 0.35 | **BEARISH** |
| Otherwise | **NEUTRAL** |

## Derived Bias for Gate Phase

| netDirection | Gate Bias | Meaning |
|-------------|-----------|---------|
| > +0.30 | ONLY_LONG | Ưu tiên LONG setups |
| < -0.30 | ONLY_SHORT | Ưu tiên SHORT setups |
| -0.30 → +0.30 | SIDEWAYS | Không ưu tiên hướng nào |

## File

- `backend/src/market/marketDirection.ts`

## Usage

Direction output được dùng bởi:
1. **L3 Gate Phase** — Adjust scoring based on bias (ONLY_LONG ưu tiên OVERSOLD signals)
2. **L4 Direction Decision** — Net direction cho Signal-Direction Alignment evidence
3. **L5 Entry Gate Tier 0** — Market trend filter
