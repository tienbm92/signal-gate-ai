# Market Forward Risk (MFR) — Implementation Plan

## Overview

Replace hardcoded `minScore=7` for SIDEWAYS mode with evidence-based probabilistic threshold system.

## Step-by-Step Implementation

### Step 1: Add Market Risk Score Calculator to MarketRegimeDetector

**File**: `backend/src/market/marketRegimeDetector.ts`

**What to add**:
- New method `calculateMarketRisk(candles: CandleData[], brief: MarketBrief): MarketRiskResult`
- New interface `MarketRiskResult` with:
  - `totalRisk: number` (0-1 probability)
  - `evidenceResults: EvidenceResult[]` (debug/audit trail)
  - `label: 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH'`
  - `thresholdAdjustment: number` (-1, 0, +1, +2)

**Evidence implementations**:
1. `evidence1_regime()` — check if regime is SIDEWAYS (uses existing regime detection)
2. `evidence2_atrVelocity()` — calculate ATR over two windows (recent 12h vs previous 12h)
3. `evidence3_adxMomentum()` — calculate ADX over two windows and compare
4. `evidence4_priceAcceleration()` — calculate price change over two 6h windows
5. `evidence5_fearGreed()` — use F&G value from brief + check if extreme
6. `evidence6_fundingRate()` — use marketContext.fundingRate from brief
7. `evidence7_btcDominance()` — use marketContext.btcCorrelation from brief

**Noisy-OR combination**:
```typescript
let product = 1.0;
for (const evidence of evidenceResults) {
    product *= (1 - evidence.weight * evidence.probability);
}
const totalRisk = 1 - product;
```

**New interfaces** (add to file):
```typescript
export interface EvidenceResult {
    id: number;
    name: string;
    weight: number;
    probability: number;
    rawValue: number;  // For debugging
    description: string;
}

export interface MarketRiskResult {
    totalRisk: number;           // 0-1
    label: 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH';
    thresholdAdjustment: number; // -1, 0, +1, +2
    evidenceResults: EvidenceResult[];
}
```

### Step 2: Update scannerWorker.ts — Replace minScore logic

**File**: `backend/src/workers/scannerWorker.ts`

**Current code (line ~864)**:
```typescript
let effectiveMinScore = effectiveBias === 'SIDEWAYS' ? Math.max(minScore, 7) : minScore;
```

**Replace with**:
```typescript
// Calculate Market Forward Risk using evidence-based approach
let mfrAdjustment = 0;
if (this.regimeDetector) {
    const mfrResult = this.regimeDetector.calculateMarketRisk(candles, brief);
    mfrAdjustment = mfrResult.thresholdAdjustment;
    logInfo(`[BatchGate] MFR: ${mfrResult.label} (P=${mfrResult.totalRisk.toFixed(3)}) → adjustment ${mfrAdjustment >= 0 ? '+' : ''}${mfrAdjustment}`);
}

let effectiveMinScore = minScore + mfrAdjustment;
effectiveMinScore = Math.max(3, Math.min(9, effectiveMinScore)); // Clamp 3-9
```

**Also update**: Line ~902-905 (second SIDEWAYS check) — remove or update to use MFR label:
```typescript
// OLD: Remove this hardcoded check
// if (effectiveBias === 'SIDEWAYS' && signalType && score < 7) { ... }

// NEW: Use MFR result if available
// (Already handled by effectiveMinScore calculation above)
```

### Step 3: Update tests (if any)

**Check**: `backend/src/market/marketRegimeDetector.test.ts` (if exists)
- Add test cases for `calculateMarketRisk()`
- Test noisy-OR combination math
- Test edge cases (missing data, extreme values)

### Step 4: TypeScript check + verify

```bash
cd backend
npx tsc --noEmit
```

### Step 5: Update documentation

- Update `docs/architecture/v2/v2-mfr-threshold.md` with final implementation details
- Update `docs/index.md` — add MFR reference in section 2.4 (Dynamic Threshold)

## Testing Strategy

### Unit Tests (can run immediately)
- Mock candles data → verify ATR velocity calculation
- Mock F&G values → verify evidence5 probability
- Test noisy-OR formula with known inputs

### Integration Tests (need live system)
- Run scanner cycle → check MFR log output
- Verify threshold adjustments match expected values
- Compare with previous hardcoded behavior

## Rollback Plan

If MFR causes issues:
1. Revert line 864 in `scannerWorker.ts` to original hardcoded logic
2. Keep `calculateMarketRisk()` method (useful for logging/debugging)
3. Investigate and fix issues before re-enabling

## Risk Assessment

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|-----------|
| Wrong ATR/ADX calculation | Low | Medium | Unit tests, compare with existing calculateAdxAtr |
| Noisy-OR gives unexpected values | Low | Low | Log intermediate values for debugging |
| Missing data (F&G API down) | Medium | Low | Graceful fallback to default probability |
| Performance impact | Low | Low | Reuses existing 50 candles, no new API calls |

## Success Criteria

- [ ] `npx tsc --noEmit` passes with 0 errors
- [ ] Scanner cycle runs without errors
- [ ] MFR log output shows reasonable values
- [ ] More symbols pass Gate filter (vs. 2/375 with hardcoded 7)
- [ ] No increase in failed trades due to lower threshold
