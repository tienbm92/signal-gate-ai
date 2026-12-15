# Signal Evidence Functions — Reference

> Updated: 2026-05-17 | Phase 2 evidence added (10 total)
> Source: `backend/src/domains/signal/evidence/index.ts`

---

## Evidence Registry (10 functions)

### Existing (6)

| # | Function | Type Key | Weight | Score Range | Trigger Logic |
|---|----------|----------|--------|-------------|---------------|
| 1 | `rsiEvidence()` | `rsi` | 0.12 | 0-10 | RSI < 30 → 10, < 40 → 7, > 70 → 10, > 60 → 5 |
| 2 | `macdEvidence()` | `macd` | 0.08 | 0-10 | histogram > 0.5 → 10, cross + > 0.1 → 7 |
| 3 | `volumeEvidence()` | `volume` | 0.15 | 0-10 | ratio > 3 → 10, > 2 → 7, > 1.5 → 4 |
| 4 | `srProximityEvidence()` | `sr_proximity` | 0.12 | 0-10 | dist < 2% → 10, < 5% → 7, < 10% → 4 |
| 5 | `patternEvidence()` | `pattern` | 0.08 | 0-10 | patterns ≥ 2 → 10, = 1 → 6 |
| 6 | `timeframeAlignmentEvidence()` | `tf_alignment` | 0.15 | 0-10 | 3/3 same → 10, 3/3 mixed → 5, 2/3 aligned → 7 |

### Phase 2 — New (4)

| # | Function | Type Key | Weight | Score Range | Trigger Logic |
|---|----------|----------|--------|-------------|---------------|
| 7 | `btcCorrelationEvidence()` | `btc_correlation` | 0.12 | 0-10 | BTC direction aligns + > 1% → 10, aligns + > 0.5% → 7, conflicts > 1% → 0 |
| 8 | `volatilityRegimeEvidence()` | `volatility_regime` | 0.08 | 0-10 | ATR% < 0.7× avg → 10, < 1.2× → 7, < 1.8× → 4, > 2.5× → 0 |
| 9 | `adxTrendStrengthEvidence()` | `adx_trend_strength` | 0.08 | 0-10 | ADX > 40 → 10, > 30 → 8, > 25 → 6, > 20 → 3 |
| 10 | `fundingRateEvidence()` | `funding_rate_signal` | 0.04 | 0-10 | |rate| < 0.005 → 8, < 0.01 → 6, < 0.03 → 4, > 0.05 → 0 |

---

## SignalDataContext Interface

```typescript
interface SignalDataContext {
    // Core indicators (existing)
    rsi: number;
    macdLine: number;
    macdSignal: number;
    macdHistogram: number;
    volume: number;
    volumeAvg20: number;
    price: number;
    ema50: number;
    ema200: number;
    supportLevel?: number;
    resistanceLevel?: number;
    patterns?: string[];
    tf15mSignal?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    tf1hSignal?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    tf4hSignal?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    // Phase 2 fields
    btcChange4h?: number;           // BTC 4h price change %
    symbolDirection?: 'BULLISH' | 'BEARISH';
    atr14?: number;
    atr14Pct?: number;              // ATR(14) / price * 100
    avgAtr14Pct20d?: number;        // 20-day average ATR%
    adx14?: number;
    fundingRate?: number;           // Current funding rate (per 8h)
}
```

---

## Scoring Flow

1. **ScannerWorkerV3** calls `scoringEngine.scoreSymbol()` (after R-1 integration)
2. **ScoringEngine** loops through enabled evidence from config
3. Each evidence function returns `{ score, triggered, value }`
4. `calculateWeightedSum()` → raw score ∈ [0,10]
5. `applyMFRAdjustment()` → adjusted score
6. Output: `GateResult { symbol, score, signalType, reasoning }`

---

## ⚠️ Known Issue: Phase 2 evidence NOT yet in production

The `scoringEngine.ts` has all 10 evidence functions registered, but `scannerWorkerV3.ts` still uses its own `calculateGateScore()` method (hardcoded, 6-indicator logic).

**To activate new evidence:** Complete Task R-1 — integrate `scoringEngine.scoreSymbol()` into `scannerWorkerV3.fallbackGateBatch()`.

See [`docs/plans/winrate-improvement-phase2.md`](../plans/winrate-improvement-phase2.md) for details.
