# Decision Domain — L4 Direction Decision

> **Question:** "Signal + market context → LONG hay SHORT?"
> **Responsibility:** Decide direction per qualified symbol
> **Method:** Decision Tree (categorical, not noisy-OR)
> **Config scope:** Alignment rules, confirmation thresholds, zone calculations

---

## Sub-Components

### 1. SignalAlignmentChecker

**Input:** signalType + netDirection
**Output:** LONG | SHORT | WEAK | CONFLICT | SKIP

| Signal Type | Market Bias (netDir) | Result |
|-------------|---------------------|--------|
| OVERSOLD | > +0.1 | LONG |
| OVERSOLD | < -0.3 | CONFLICT |
| OVERSOLD | -0.3 → +0.1 | WEAK |
| OVERBOUGHT | < -0.1 | SHORT |
| OVERBOUGHT | > +0.3 | CONFLICT |
| OVERBOUGHT | -0.1 → +0.3 | WEAK |
| VOLUME_SPIKE | > +0.15 | LONG |
| VOLUME_SPIKE | < -0.15 | SHORT |
| VOLUME_SPIKE | -0.15 → +0.15 | WEAK |
| BREAKOUT | > +0.1 | LONG |
| BREAKOUT | < -0.1 | SHORT |
| BREAKOUT | -0.1 → +0.1 | WEAK |

### 2. RegimeRiskGate

**Input:** MFR label + alignment strength
**Output:** PASS | REJECT

```
REJECT if: MFR=HIGH AND alignment=WEAK
PASS otherwise (with reduced confidence if MFR=ELEVATED)
```

### 3. ConfirmationCounter

**Input:** Volume ratio, MTF data, S/R proximity
**Output:** confirm count (0-3)

| Evidence | Condition | Confirmed? |
|----------|-----------|------------|
| Volume | volRatio > 1.2 | Yes |
| MTF | 1h+4h aligned, ADX > 20 | Yes |
| S/R | Price near EMA50/200 (within 1.5%) | Yes |

### 4. PredictionBuilder

**Input:** Direction, confirmations, gateScore, MFR, ATR
**Output:** Full prediction object

```typescript
// Confidence calculation
if (confirms >= 2 && isStrong): confidence = 0.6 + confirms * 0.1
if (confirms >= 1 && mfr != HIGH && gateScore >= 5): confidence = 0.45
else: SKIP

// Entry zone from ATR
entryZone = direction === 'LONG'
  ? { high: price, low: price - atr1h * 1.5 }
  : { high: price + atr1h * 1.5, low: price }

// Invalidation from ATR×2
invalidation = direction === 'LONG'
  ? price - atr1h * 2
  : price + atr1h * 2

// Target from ATR×3
targetPrice = direction === 'LONG'
  ? price + atr1h * 3
  : price - atr1h * 3
```

---

## Config (per user)

```json
{
  "decision": {
    "method": "decision_tree",
    "alignment": {
      "oversold": { "bullish_threshold": 0.10, "conflict_threshold": -0.30 },
      "overbought": { "bearish_threshold": -0.10, "conflict_threshold": 0.30 },
      "volume_spike": { "bullish_threshold": 0.15, "bearish_threshold": -0.15 },
      "breakout": { "bullish_threshold": 0.10, "bearish_threshold": -0.10 }
    },
    "confirmation": {
      "volume_min_ratio": 1.2,
      "mtf_min_adx": 20,
      "sr_max_distance_pct": 1.5,
      "strong_min_confirms": 2,
      "weak_min_confirms": 1
    },
    "confidence": {
      "strong_base": 0.6,
      "strong_per_confirm": 0.1,
      "weak": 0.45,
      "min_gate_score_for_weak": 5
    },
    "zones": {
      "entry_atr_multiplier": 1.5,
      "invalidation_atr_multiplier": 2.0,
      "target_atr_multiplier": 3.0
    },
    "ttl": {
      "15m": 60,
      "1h": 120,
      "4h": 240
    }
  }
}
```

---

## Output

```typescript
interface Prediction {
  symbol: string;
  direction: 'LONG' | 'SHORT';
  confidence: number;           // ∈ [0,1]
  entryZone: { high: number; low: number };
  invalidationLevel: number;
  targetPrice: number;
  thesisTtl: string;            // Minutes: "60", "120", "240"
  reasoning: string;
}
```

## Used By

- **Entry Domain** — Input: Prediction[] for 5-Tier cascade
- **Learning Domain** — Entry context stored with trade record
