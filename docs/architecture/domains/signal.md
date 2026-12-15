# Signal Domain — L3 Gate Scoring

> **Question:** "Symbol này có signal kỹ thuật đáng tin?"
> **Responsibility:** Score each symbol + classify signal type
> **Config scope:** Scoring weights, signal type rules, min score threshold

---

## Sub-Domain: Gate Scorer (L3)

### Purpose
Score symbols based on technical indicators and classify signal type.

### Evidence — 6 symbol-specific (weighted sum → 0-10)

| # | Evidence | Weight | Score cao nhất | Trigger |
|---|----------|--------|---------------|---------|
| 1 | RSI Signal | 0.20 | 10 | RSI < 30 or RSI > 70 |
| 2 | MACD Crossover | 0.20 | 10 | MACD cross signal |
| 3 | Volume Surge | 0.15 | 10 | Volume > 2× avg |
| 4 | S/R Proximity | 0.15 | 10 | Price within 5% of S/R |
| 5 | Pattern Detection | 0.15 | 10 | Chart pattern detected |
| 6 | Timeframe Alignment | 0.15 | 10 | 15m+1h+4h same signal |

### Signal Type Classification

| Signal Type | Condition | Meaning |
|-------------|-----------|---------|
| OVERSOLD | RSI < 40 + price near support | Bounce potential |
| OVERBOUGHT | RSI > 65 + price near resistance | Pullback potential |
| VOLUME_SPIKE | Volume > 3× avg + price move | Momentum play |
| BREAKOUT | Price breaks level + volume confirm | Trend continuation |
| NONE | No clear signal | Low quality |

### Config (per user)

```json
{
  "signal": {
    "minScore": 5,
    "evidence": {
      "rsi": { "weight": 0.20 },
      "macd": { "weight": 0.20 },
      "volume": { "weight": 0.15 },
      "sr_proximity": { "weight": 0.15 },
      "pattern": { "weight": 0.15 },
      "tf_alignment": { "weight": 0.15 }
    },
    "signalTypes": {
      "oversold": { "rsi_max": 40, "sr_distance_pct": 5 },
      "overbought": { "rsi_min": 65, "sr_distance_pct": 5 },
      "volume_spike": { "volume_min_ratio": 3.0 },
      "breakout": { "level_break_pct": 1.0, "volume_min_ratio": 1.5 }
    },
    "mfrAdjustment": {
      "low": 0,
      "moderate": -0.5,
      "elevated": -1.0,
      "high": -2.0
    }
  }
}
```

### Output

```typescript
interface GateResult {
  symbol: string;
  score: number;          // ∈ [0,10]
  signalType: 'OVERSOLD' | 'OVERBOUGHT' | 'VOLUME_SPIKE' | 'BREAKOUT' | 'NONE';
  reasoning: string;
}

interface QualifiedSymbol extends GateResult {
  // Additional context for Decision Domain
  currentPrice: number;
  volumeRatio: number;
  ema50: number;
  ema200: number;
}
```

## Sub-Domain: Symbol Filter

### Purpose
Filter qualified symbols + apply MFR adjustment + cooldown.

### Rules

```
qualified = raw_score >= minScore + mfr_adjustment
cooldown = symbol in cooldown list (skip this cycle)
final = qualified AND NOT cooldown
```

### Output

```typescript
interface SymbolFilterResult {
  qualified: QualifiedSymbol[];
  filtered: { symbol: string; reason: string }[];
}
```

## Used By

- **Decision Domain** — Input: QualifiedSymbol[] for direction decision
- **Entry Domain** — Reuse score for Tier 1 technical entry
