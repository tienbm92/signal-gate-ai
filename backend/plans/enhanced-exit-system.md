# 🧠 Enhanced Exit System — Plan

> **Version**: 1.0
> **Created**: 2026-04-09
> **Status**: Planning — Pending Review
>
> **Problem Statement**: Case BTC SHORT (entry 71608.8, PnL +0.69% → +0.52% giảm dần) expose 3 điểm yếu:
> 1. Không có "thesis invalidation" — system không biết khi nào entry thesis sai
> 2. Exit quá muộn — phải đợi SL hit, không có early exit
> 3. Alert có rồi nhưng không trigger action — volume_divergence, pnl_drawdown được log nhưng ignore

---

## 🎯 MỤC TIÊU

### Current System (Problem)
```
Entry → Wait SL/TP → Exit (passive)
```

### Target System (Solution)
```
Entry → Monitor Thesis → Detect Weakness → Scale Out → Early Exit → (OR) Hold → Trail
```

### Key Metrics Improvement

| Metric | Before | Target |
|--------|--------|--------|
| Win rate | ~50% | 60-65% |
| Avg profit/trade | Variable | Protected via scale-out |
| Max drawdown/trade | Up to SL (-2%) | Often exit early (-0.5% to +1%) |
| User intervention | Every case | Zero (fully automated) |

---

## 🔍 ROOT CAUSE ANALYSIS

### Case Study: BTC SHORT @ 71608.8

**Timeline:**
```
Entry: 71608.8 (SHORT)
PnL Peak: +0.69%
PnL Current: +0.52% (⬇ -0.17% drawdown)
Signal: volume_divergence (0.05x momentum yếu)
Alert: pnl_drawdown 0.59% < --1.5% threshold
```

**System Behavior:**
- ✅ Alert logged correctly
- ❌ No action taken — alert chỉ để log, không trigger exit logic
- ❌ SL vẫn ở 73068.5 (+2.04%) — quá xa, không protect profit
- ❌ Trailing SL chưa active (need +4%) — sẽ không kịp hit

**Root Causes:**

| Cause | Category | Fix Priority |
|-------|----------|--------------|
| No thesis attached at entry | Architecture | P0 |
| Alert → Action gap | Logic flow | P0 |
| Trailing threshold quá cao (+4%) | Config | P1 |
| No partial exit logic | Feature | P1 |
| No drawdown-based early exit | Feature | P0 |

---

## 📋 SOLUTION COMPONENTS

### Component 1: Thesis Tracking (NEW)

**Purpose:** Mỗi entry phải có "lý do" — để sau này check thesis còn đúng không

**Data Model:**
```typescript
interface PositionThesis {
    predictionId: string;
    symbol: string;
    direction: 'LONG' | 'SHORT';
    entryPrice: number;
    
    // Entry conditions — reason WHY we entered
    entrySignals: {
        rsi?: { value: number; signal: 'overbought' | 'oversold' };
        macd?: { crossover: 'bullish' | 'bearish'; value: number };
        priceAction?: 'rejected_at_resistance' | 'bounced_at_support';
        volume?: 'spike' | 'decline' | 'normal';
    };
    
    // Invalidation conditions — what makes thesis WRONG
    invalidationLevels: {
        resistanceBreak?: number;  // Nếu giá > level này → thesis sai
        supportBreak?: number;     // Nếu giá < level này → thesis sai
        rsiReversal?: number;      // Nếu RSI reverse → thesis yếu
    };
    
    createdAt: string;
}
```

**Implementation:**
- File mới: `backend/src/position/thesisTracker.ts`
- Modify: `backend/src/workers/entryWorker.ts` — lưu thesis khi entry
- DB Migration: Thêm `thesis_json` column vào `open_positions`

---

### Component 2: Thesis Invalidation Detection (NEW)

**Purpose:** Check real-time xem thesis còn đúng không — nếu sai → exit sớm

**Check Loop (mỗi 30s):**
```typescript
async checkThesisValidity(position: OpenPosition): Promise<ThesisStatus> {
    const thesis = await thesisTracker.get(position.predictionId);
    const currentData = await fetchRealtimeData(thesis.symbol);
    
    const status: ThesisStatus = {
        // Tier 1: Thesis weakening (yếu đi, chưa sai hẳn)
        weakening: {
            rsiDivergence: currentData.rsi < 70 && thesis.entrySignals.rsi?.signal === 'overbought',
            volumeDecline: currentData.volumeRatio < 0.3,
            momentumLoss: currentData.macd < thesis.entrySignals.macd?.value,
        },
        
        // Tier 2: Thesis invalid (sai hẳn — phải exit)
        invalid: {
            resistanceBroke: currentData.price > thesis.invalidationLevels.resistanceBreak,
            supportBroke: currentData.price < thesis.invalidationLevels.supportBreak,
        },
        
        // Tier 3: PnL drawdown (profit giảm — nên exit sớm)
        drawdown: {
            fromPeak: currentData.pnl < (position.peakPnl - 0.3), // -0.3% từ peak
        },
    };
    
    return status;
}
```

**Implementation:**
- Modify: `backend/src/workers/positionWorker.ts` — thêm check loop
- File mới: `backend/src/utils/technicalIndicators.ts` — calc RSI, MACD, volume ratio

---

### Component 3: 3-Tier Exit System (NEW)

**Purpose:**分级 exit — không phải all-or-nothing

#### Tier 1: Scale Out (giảm risk)
```typescript
trigger: ThesisStatus.weakening === true (1 trong 3 signals)
action: Close 50% position
reason: "Thesis weakening — reducing exposure"
```

#### Tier 2: Early Exit (thesis invalid)
```typescript
trigger: ThesisStatus.invalid === true (1 trong 2 signals)
action: Close 100% position
reason: "Thesis invalidated — exiting early"
```

#### Tier 3: PnL Drawdown Exit (profit protection)
```typescript
trigger: ThesisStatus.drawdown.fromPeak >= 0.3%
action: Close 50-100% position
reason: "PnL drawdown from peak — protecting profit"
```

**Implementation:**
- File mới: `backend/src/position/exitManager.ts`
- Modify: `backend/src/execution/executor.ts` — thêm `executePartialClose()`

---

### Component 4: Early Trailing Stop (Enhancement)

**Current Problem:** Phải đợi +4% mới trail — quá muộn

**Proposed Tiers:**
```typescript
// Tier 1: Initial trail
if (pnl > 1.0) {
    trailDistance = 0.5%;  // Trail 0.5% khi PnL > +1%
}

// Tier 2: Breakeven
if (pnl > 2.0) {
    moveStopLossToBreakeven();  // Dời SL về entry
}

// Tier 3: Aggressive trail
if (pnl > 3.0) {
    trailDistance = 1.0%;  // Trail 1% khi PnL > +3%
}
```

**Config Changes:**
```typescript
// backend/src/config/protectiveConfig.ts
trailing: {
    enabled: true,
    tiers: [
        { pnlThreshold: 1.0, distance: 0.5 },
        { pnlThreshold: 2.0, action: 'breakeven' },
        { pnlThreshold: 3.0, distance: 1.0 },
    ]
}
```

**Implementation:**
- Modify: `backend/src/execution/slGuardian.ts` — thêm tiered trailing logic
- Modify: `backend/src/config/protectiveConfig.ts` — thêm tier config

---

### Component 5: PnL Drawdown Alert → Action (Enhancement)

**Current:** Alert log chỉ để log, không action

**Proposed:** Alert trigger auto action
```typescript
// Trong positionWorker.ts
if (pnlDrawdown >= 0.3) {
    // Auto trigger scale out
    await exitManager.executeScaleOut(position, 0.5);
    
    // Log alert
    logWarn(`[PositionWorker] Scale out triggered: ${position.symbol} PnL drawdown ${pnlDrawdown}%`);
}
```

**Implementation:**
- Modify: `backend/src/workers/positionWorker.ts` — drawdown check → action
- No new files needed

---

## 🗺️ IMPLEMENTATION ROADMAP

### Phase 1: Foundation (Days 1-2)

| Task | File | Effort | Priority |
|------|------|--------|----------|
| Create ThesisTracker class | `src/position/thesisTracker.ts` | 2h | P0 |
| Define PositionThesis interface | `src/position/types.ts` | 0.5h | P0 |
| DB migration: thesis_json column | `src/db/migrations/` | 0.5h | P0 |
| Inject thesis at entry | `src/workers/entryWorker.ts` | 1h | P0 |
| Unit tests | `src/position/thesisTracker.test.ts` | 1h | P0 |

**Deliverable:** System lưu thesis khi entry

---

### Phase 2: Monitoring (Days 2-3)

| Task | File | Effort | Priority |
|------|------|--------|----------|
| checkThesisValidity logic | `src/workers/positionWorker.ts` | 3h | P0 |
| RSI divergence detection | `src/utils/technicalIndicators.ts` | 1h | P0 |
| Volume decline detection | `src/utils/volumeAnalyzer.ts` | 1h | P0 |
| MACD cross detection | `src/utils/technicalIndicators.ts` | 1h | P0 |
| PnL drawdown tracker | `src/position/pnlTracker.ts` | 1h | P0 |

**Deliverable:** System detect thesis weakening/invalid

---

### Phase 3: Exit Actions (Days 3-4)

| Task | File | Effort | Priority |
|------|------|--------|----------|
| Create ExitManager class | `src/position/exitManager.ts` | 2h | P0 |
| executeScaleOut (partial close) | `src/execution/executor.ts` | 1h | P0 |
| executeEarlyExit (thesis invalid) | `src/execution/executor.ts` | 1h | P0 |
| executeDrawdownExit (profit protect) | `src/execution/executor.ts` | 1h | P0 |
| Integration vào positionWorker | `src/workers/positionWorker.ts` | 1h | P0 |

**Deliverable:** System tự động exit khi thesis yếu/sai

---

### Phase 4: Enhanced Trailing (Day 4-5)

| Task | File | Effort | Priority |
|------|------|--------|----------|
| Tiered trailing config | `src/config/protectiveConfig.ts` | 0.5h | P1 |
| Implement tiered trailing | `src/execution/slGuardian.ts` | 2h | P1 |
| Test trailing tiers | `src/execution/slGuardian.test.ts` | 1h | P1 |

**Deliverable:** Trailing sớm hơn, protect profit tốt hơn

---

### Phase 5: Testing & QA (Day 5)

| Task | File | Effort | Priority |
|------|------|--------|----------|
| Unit tests all components | Various `.test.ts` | 2h | P0 |
| Integration test (paper trading) | - | 2h | P0 |
| Backtest với historical data | - | 2h | P1 |

**Deliverable:** System ready for production

---

## 📊 EXPECTED OUTCOMES

### Before vs After

| Scenario | Before | After |
|----------|--------|-------|
| **BTC SHORT, PnL +0.69% → +0.52%** | Wait SL, profit có thể turn loss | Scale out 50% at +0.6%, hold 50% |
| **Thesis invalid (resistance break)** | Wait SL hit | Early exit at small profit |
| **PnL drawdown from peak** | No action | Auto exit 50-100% |
| **Trending position (PnL > +4%)** | Trailing activates late | Trailing starts at +1%, protected earlier |

### Projected Metrics

| Metric | Current | Projected |
|--------|---------|-----------|
| Win rate | ~50% | 60-65% |
| Avg winner | Variable | +1.5% (protected via scale-out) |
| Avg loser | -2% (SL) | -0.8% (early exit) |
| Profit factor | ~1.2 | ~2.0 |

---

## ⚠️ RISKS & MITIGATION

| Risk | Impact | Mitigation |
|------|--------|------------|
| Exit quá sớm, miss profit | Medium | Scale out chỉ 50%, giữ 50% cho upside |
| False positive signals | Medium | Require 2/3 signals cùng lúc để trigger |
| Over-trading (fees) | Low | Only exit when thesis invalid, not noise |
| Complexity increase | Medium | Comprehensive testing, paper trading first |

---

## 🧪 TESTING STRATEGY

### Pre-Deploy Testing

```bash
# 1. Unit tests
npm run test:position   # ThesisTracker, ExitManager
npm run test:slGuardian # Tiered trailing

# 2. Integration test (paper trading)
npm run test:integration -- --mode=paper

# 3. Backtest
npm run backtest -- --from=2026-01-01 --to=2026-04-09
```

### Post-Deploy Monitoring

```typescript
// Metrics to track first 24h:
- Number of scale-out triggers
- Number of early exits
- Number of thesis invalid detections
- PnL distribution (winners vs losers)
- False positive rate
```

---

## 📝 SUCCESS CRITERIA

Phase 1-5 được xem là successful khi:

| Criterion | Target | Measured |
|-----------|--------|----------|
| Unit test coverage | > 80% | TBD |
| Integration test pass | 100% | TBD |
| Paper trading profit factor | > 1.5 | TBD |
| No critical bugs in 24h | Zero | TBD |
| Win rate improvement | +10% | TBD |

---

## 🔧 FILES TO CREATE/MODIFY

### New Files
```
backend/src/position/thesisTracker.ts
backend/src/position/thesisTracker.test.ts
backend/src/position/exitManager.ts
backend/src/position/exitManager.test.ts
backend/src/position/pnlTracker.ts
backend/src/utils/technicalIndicators.ts
backend/src/utils/volumeAnalyzer.ts
backend/src/db/migrations/add_thesis_json_to_positions.ts
```

### Modified Files
```
backend/src/workers/entryWorker.ts      // Inject thesis
backend/src/workers/positionWorker.ts   // Check thesis, trigger exit
backend/src/execution/executor.ts       // Partial close methods
backend/src/execution/slGuardian.ts     // Tiered trailing
backend/src/config/protectiveConfig.ts  // Tier config
backend/src/types/market.ts             // Thesis types
backend/src/memory/database.ts          // New queries
```

---

## 📅 TIMELINE SUMMARY

| Phase | Duration | Deliverable |
|-------|----------|-------------|
| 1: Foundation | 2 days | Thesis tracking working |
| 2: Monitoring | 1.5 days | Thesis validation logic |
| 3: Exit Actions | 1.5 days | Auto exit system |
| 4: Enhanced Trailing | 1 day | Tiered trailing |
| 5: Testing & QA | 1 day | Production ready |
| **Total** | **7 days** | Full system deployed |

---

## 🚀 DEPLOYMENT STRATEGY

### Rolling Deploy (Recommended)

```
Day 1-2: Deploy Phase 1 (thesis tracking) → Monitor 24h
Day 3-4: Deploy Phase 2-3 (monitoring + exit) → Monitor 24h
Day 5: Deploy Phase 4 (trailing) → Monitor 24h
Day 6: Full system running
```

### Rollback Plan

```bash
# 1. Stop backend
./scripts/stop.sh

# 2. Revert last deployment
git revert HEAD~5..HEAD

# 3. Restore DB backup (if needed)
cp data/backups/signal-gate-before-exit-enhancement.db data/signal-gate.db

# 4. Restart
./scripts/start.sh
```

---

## ✅ APPROVAL CHECKLIST

Trước khi begin implementation:

- [ ] Plan reviewed by user
- [ ] Architecture approved
- [ ] Config parameters confirmed
- [ ] Testing strategy agreed
- [ ] Rollback plan understood
- [ ] Success criteria defined

---

## 📞 NEXT STEPS

1. **User review plan** — Anh xem plan, comment/adjust
2. **Confirm parameters** — RSI thresholds, volume ratios, drawdown %
3. **Begin Phase 1** — Thesis tracking foundation
4. **Daily progress update** — Report mỗi ngày

---

**Version History:**

| Version | Date | Changes |
|---------|------|---------|
| 1.0 | 2026-04-09 | Initial plan |
