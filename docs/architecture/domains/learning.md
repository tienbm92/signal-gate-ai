# Learning Domain — L7 Pattern Counting

> **Question:** "Trade này dạy pattern gì?"
> **Responsibility:** Extract patterns from closed trades → distill rules
> **Method:** Pattern frequency counting (no LLM)
> **Config scope:** Pattern definitions, distillation thresholds

---

## Sub-Components

### 1. PatternExtractor

> **⚠️ Implementation note:** PatternExtractor is NOT a standalone class. Pattern definitions live as `PATTERN_DEFINITIONS` constant in `backend/src/learning/patterns.ts`. Extraction logic is processed by `PatternCounter` in `backend/src/learning/patternCounter.ts`, which iterates over `PATTERN_DEFINITIONS` to match conditions against each closed trade. There is no separate "PatternExtractor" class file.

**Trigger:** On trade close
**Input:** Trade record + entry context + exit reason
**Output:** Detected pattern IDs

| Pattern ID | Condition |
|------------|-----------|
| `regime_mismatch` | Entry direction vs MFR regime opposite |
| `quick_loss` | Exit < 15min, PnL < 0 |
| `strong_entry` | PnL > 2% within 30min |
| `sl_proximity_fail` | SL hit within 0.5% of entry |
| `counter_trend_win` | Opposite direction to market, PnL > 0 |
| `volume_confirm_win` | Volume ratio > 2x at entry, PnL > 0 |
| `mfr_reject_win` | MFR HIGH but signal passed, PnL < 0 |

### 2. PatternCounter

**Purpose:** Track statistics per pattern

```typescript
interface PatternStats {
  pattern: string;
  occurrences: number;
  wins: number;
  losses: number;
  winRate: number;        // wins / occurrences
  avgPnl: number;
  lastSeen: string;       // ISO timestamp
  isActive: boolean;      // winRate > 0.4 AND occurrences >= 3
}
```

**File:** `backend/src/learning/patternCounter.ts` — Uses `PATTERN_DEFINITIONS` from `patterns.ts` for condition matching.

### 3. RuleDistiller

**Purpose:** Convert pattern stats → actionable rules

```
IF occurrences >= 5 AND winRate < 0.3
  → "Avoid {pattern} — {winRate}% win rate over {occurrences} trades"
  → action: 'filter'

IF occurrences >= 5 AND winRate > 0.7
  → "Prioritize {pattern} — {winRate}% win rate over {occurrences} trades"
  → action: 'boost'

IF occurrences >= 3 AND avgPnl < -1.5
  → "Early exit for {pattern} — avg loss {avgPnl}%"
  → action: 'warning'
```

```typescript
interface DistilledRule {
  rule: string;
  confidence: number;     // Based on sample size + consistency
  source: string;         // Pattern ID
  action: 'filter' | 'boost' | 'warning';
}
```

### 4. LearningOrchestrator (Entry Point)

**Purpose:** Coordinates the full learning pipeline. Triggered on trade close, dispatches to PatternCounter, RuleDistiller, and forwards distilled rules to the Entry Gate Tier 0.5.

**File:** `backend/src/domains/learning/index.ts`

```typescript
// Pipeline flow:
// Trade Closed → LearningOrchestrator → PatternCounter(patterns.ts PATTERN_DEFINITIONS)
//                                     → RuleDistiller
//                                     → outcomeTracker.record()
//                                     → Inject into L5 Tier 0.5
```

### 5. OutcomeTracker

**Purpose:** Records trade outcomes with full signal context for manual audit. Stores gate scores, pattern matches, exit reasons, and PnL for each closed trade — enabling score calibration analysis and component performance tracking.

**File:** `backend/src/learning/outcomeTracker.ts`

```typescript
interface TradeOutcome {
  tradeId: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  gateScore: number;
  patternMatches: string[];
  exitReason: string;
  pnlPct: number;
  holdTimeMin: number;
  timestamp: string;
}
```

---

## Config (per user)

```json
{
  "learning": {
    "patterns": {
      "regime_mismatch": { "enabled": true },
      "quick_loss": { "enabled": true, "max_hold_time_min": 15 },
      "strong_entry": { "enabled": true, "min_pnl_pct": 2.0, "max_time_min": 30 },
      "sl_proximity_fail": { "enabled": true, "max_sl_distance_pct": 0.5 },
      "counter_trend_win": { "enabled": true },
      "volume_confirm_win": { "enabled": true, "min_volume_ratio": 2.0 },
      "mfr_reject_win": { "enabled": true }
    },
    "distillation": {
      "avoid": { "min_occurrences": 5, "max_win_rate": 0.3 },
      "prioritize": { "min_occurrences": 5, "min_win_rate": 0.7 },
      "early_exit": { "min_occurrences": 3, "max_avg_pnl": -1.5 }
    },
    "retention": {
      "max_pattern_age_days": 30,
      "min_occurrences_to_keep": 3
    }
  }
}
```

---

## Output

```typescript
interface LearningOutput {
  activePatterns: PatternStats[];
  distilledRules: DistilledRule[];
}
```

## Used By

- **Entry Domain Tier 0.5** — Load distilled rules → filter setups
- **Monitoring** — Display active patterns in dashboard
- **Analysis** — Performance reports
- **L8 Outcome Tracking** — Outcome Tracker bổ sung signal context + outcome cho manual audit (score calibration, component performance)
