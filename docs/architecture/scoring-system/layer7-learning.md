# Layer 7 — Learning Engine

> **Question:** "Trade này dạy pattern gì?"
> **Method:** Pattern Frequency Counting — thống kê thuần túy

---

## Problem hiện tại

- LLM post-mortem (glm-5) qua `learningEngine.ts`
- Output generic: "avoid high volatility trades", "follow the trend"
- Chậm, tốn resource, không reproducible
- Rules không actionable — quá chung chung để áp dụng

## Why Pattern Counting (không phải LLM)?

- Pattern frequency = **thống kê thuần túy**, không cần "understanding"
- LLM distillation tạo rules **generic** ("avoid high volatility")
- Pattern counting tạo rules **specific** ("OVERSOLD + MFR HIGH + RSI < 30 → 25% win rate, 8 trades")
- Specific rules **actionable** hơn generic rules

---

## Patterns Definition

> **⚠️ Implementation note:** PatternExtractor is NOT a standalone class. Pattern definitions live as `PATTERN_DEFINITIONS` constant in `backend/src/learning/patterns.ts`, and extraction logic is processed by `PatternCounter` in `backend/src/learning/patternCounter.ts`. No separate "PatternExtractor" class exists.

| Pattern ID | Condition | Metric Tracked | Usage |
|------------|-----------|----------------|-------|
| `regime_mismatch` | Entry direction vs regime opposite (LONG + MFR HIGH/ELEVATED, hoặc SHORT + MFR HIGH/ELEVATED) | Win rate, avg PnL | L5 Tier 0.5 filter |
| `quick_loss` | Exit < 15min AND PnL < 0 (bất kỳ mức nào) | Count, avg loss | Early exit warning |
| `strong_entry` | PnL > 2% within 30min | Win rate, avg hold time | Entry confidence boost |
| `sl_proximity_fail` | SL hit within 0.5% of entry | Count, avg distance | SL distance tuning |
| `counter_trend_win` | Direction opposite to net_direction (LONG khi BEARISH, SHORT khi BULLISH), PnL > 0 | Win rate | Counter-trend viability |
| `volume_confirm_win` | Volume ratio > 2x at entry, PnL > 0 | Win rate | Volume threshold tuning |
| `mfr_reject_win` | MFR HIGH but signal passed, PnL < 0 | Count (false reject rate) | MFR threshold tuning |

---

## Pattern Tracking

Mỗi pattern có counters:

```typescript
{
  pattern: 'regime_mismatch',
  occurrences: 8,
  wins: 2,
  losses: 6,
  winRate: 0.25,
  avgPnl: -1.8,
  lastSeen: '2026-04-28T14:30:00Z',
  isActive: true  // winRate > 0.4 AND occurrences >= 3
}
```

---

## Distillation Rules (no LLM)

Pattern stats → distilled rules qua simple rules:

```
IF occurrences >= 5 AND winRate < 0.3
  → "Avoid {pattern} — {winRate}% win rate over {occurrences} trades"

IF occurrences >= 5 AND winRate > 0.7
  → "Prioritize {pattern} — {winRate}% win rate over {occurrences} trades"

IF occurrences >= 3 AND avgPnl < -1.5
  → "Early exit for {pattern} — avg loss {avgPnl}%"
```

### Distilled Rule Format

```typescript
{
  rule: 'Avoid regime_mismatch — 25% win rate over 8 trades',
  confidence: 0.7,              // = min(occurrences / 10, 1.0) × consistency
  source: 'regime_mismatch',    // Pattern ID
  action: 'filter'              // filter | boost | warning
}
```

### Confidence Formula

```
confidence = min(occurrences / 10, 1.0) × consistency

consistency = |winRate - 0.5| × 2  // 0 = 50/50 (no signal), 1 = 0% or 100% (perfect)

// Ví dụ: 8 trades, 25% win rate
// confidence = min(8/10, 1.0) × |0.25 - 0.5| × 2 = 0.8 × 0.5 = 0.40

// Rule action thresholds:
// confidence >= 0.6 → filter (strong reject/boost)
// confidence >= 0.3 → warning (caution note)
// confidence < 0.3  → ignore (insufficient signal)
```

---

## Trigger: When Learning Runs

Learning chạy khi **trade đóng** (không phải real-time):

```
Trade Closed
    ↓
analyzeClosedTrade() — Extract patterns from trade record
    ↓
updatePatternCounters() — Increment pattern stats
    ↓
distillLessons() — Extract rules from pattern stats
    ↓
saveToDB() — Store lessons + rules
    ↓
Inject into L5 Tier 0.5 — Next entry uses these rules
```

> **Orchestration:** The full learning pipeline is coordinated by `LearningOrchestrator` in `backend/src/domains/learning/index.ts`. This handles trigger dispatch, outcome recording via `outcomeTracker.ts`, and forwarding distilled rules to the Entry Gate Tier 0.5.

---

## analyzeClosedTrade() — Rule-based Post-Mortem

```typescript
private analyzeClosedTrade(trade): string[] {
  const pnl = trade.pnlPct;
  const holdTimeMs = trade.closed_at - trade.opened_at;
  const patterns: string[] = [];

  // quick_loss: hold < 15min AND any loss (merged — không double-count)
  if (holdTimeMs < 15 * 60 * 1000 && pnl < 0) patterns.push('quick_loss');

  if (pnl > 2 && holdTimeMs < 30 * 60 * 1000) patterns.push('strong_entry');
  if (trade.exit_reason === 'STOP_LOSS') {
    const dist = Math.abs(trade.sl_price - trade.entry_price) / trade.entry_price;
    if (dist < 0.005) patterns.push('sl_proximity_fail');
  }
  if (trade.mfr_score > 0.65 && pnl < 0) patterns.push('mfr_reject_win');
  if (trade.direction !== trade.market_direction_sign && pnl > 0) {
    patterns.push('counter_trend_win');
  }
  if (trade.volume_ratio > 2 && pnl > 0) patterns.push('volume_confirm_win');

  return patterns;
}
```

---

## Output

```typescript
{
  activePatterns: [
    {
      pattern: 'regime_mismatch',
      occurrences: 8,
      winRate: 0.25,
      avgPnl: -1.8,
      lastSeen: '2026-04-28T14:30:00Z',
      isActive: true
    }
  ],
  distilledRules: [
    {
      rule: 'Avoid regime_mismatch — 25% win rate over 8 trades',
      confidence: 0.7,
      source: 'regime_mismatch'
    }
  ]
}
```

## Files cần sửa

- `backend/src/evolution/learningEngine.ts` — Replace LLM methods, remove `llmProvider`
- `backend/src/learning/patterns.ts` — `PATTERN_DEFINITIONS` constant (pattern conditions, not a standalone PatternExtractor class)
- `backend/src/learning/patternCounter.ts` — `PatternCounter` (uses PATTERN_DEFINITIONS for extraction)
- `backend/src/learning/outcomeTracker.ts` — Trade outcome recording for pattern analysis
- `backend/src/domains/learning/index.ts` — `LearningOrchestrator` (entry point coordinating full learning pipeline)
- `backend/src/evolution/` — Evolution directory files (distillation, rule generation)
- Remove: `chat()` calls trong `analyzeClosedTrade`, `lightPostMortem`, `winPatternExtract`
- Remove: `llmProvider` field + constructor param, `LLMProvider`/`LLMMessage` imports

## Keep (không thay đổi)

- `formatForPrompt()` — Gate Agent skill loading
- `formatDistilledRulesForPrompt()` — Rule formatting
- `buildLearningContext()` — Context builder
- `InsightCollector` integration
- DB read/write for lessons, rules

## Usage

- Distilled rules → L5 Entry Gate Tier 0.5 (learning context filter)
- Active patterns → SOC monitor dashboard
- Trade statistics → Performance analysis
