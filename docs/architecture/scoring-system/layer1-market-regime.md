# Layer 1 — Market Regime (MFR Risk)

> **Question:** "Market có rủi ro cao không?"
> **Method:** Noisy-OR — 7 evidence → P(risk) ∈ [0,1]

---

## Evidence — 7 Indicators

| # | Evidence | Weight | P(risk) cao nhất | Trigger |
|---|----------|--------|-----------------|---------|
| 1 | Regime Type | 0.20 | 0.80 | CRASH / BUBBLE detected |
| 2 | ATR Spike | 0.15 | 0.70 | ATR > 2× average |
| 3 | ADX Extreme | 0.10 | 0.60 | ADX > 50 (extreme trend) |
| 4 | Volume Anomaly | 0.15 | 0.65 | Volume > 3× average |
| 5 | Funding Rate | 0.15 | 0.70 | Funding > 0.1% or < -0.1% |
| 6 | OI Change 1h | 0.10 | 0.60 | OI change > 5% |
| 7 | Correlation Break | 0.15 | 0.65 | BTC correlation < 0.3 |

## Noisy-OR Formula

```
P(total_risk) = 1 - Π(1 - w_i × P_i)
```

Mỗi evidence có weight (importance) và probability (strength). Công thức này đảm bảo:
- 1 evidence mạnh → risk cao
- Nhiều evidence yếu → risk cộng dồn
- Không evidence nào trigger → risk thấp

## Output

```typescript
{
  totalRisk: 0.73,              // P(risk) ∈ [0,1]
  label: 'ELEVATED',            // LOW / MODERATE / ELEVATED / HIGH
  adjustment: -0.5,             // Score adjustment cho Gate phase
  evidence: [                   // Full evidence log
    { id: 1, name: 'Regime Type', probability: 0.80, weight: 0.20, triggered: true },
    // ...
  ]
}
```

## Label Thresholds

| totalRisk | Label | Gate Adjustment | Meaning |
|-----------|-------|-----------------|---------|
| < 0.25 | LOW | +0 | Bình thường, không hạn chế |
| 0.25–0.45 | MODERATE | -0.5 | Cẩn thận hơn, giảm nhẹ score |
| 0.45–0.65 | ELEVATED | -1.0 | Rủi ro cao, reject signal yếu |
| > 0.65 | HIGH | -2.0 | Cực kỳ rủi ro, chỉ nhận signal rất mạnh |

## File

- `backend/src/market/marketRegimeDetector.ts`

## Usage

MFR output được dùng bởi:
1. **L4 Direction Decision** — Regime Risk Gate evidence (nếu MFR HIGH → reject weak signals)
2. **L5 Entry Gate Tier 2** — Risk filter (adjust threshold dựa trên regime)
3. **savePredictions()** — Store MFR score cho audit
