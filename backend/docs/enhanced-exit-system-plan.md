# Enhanced Exit System — Master Plan

> **Version**: 2.0
> **Created**: 2026-04-10
> **Author**: @lisa
> **Status**: PLANNING — Review before implementation

---

## CURRENT STATE AUDIT (2026-04-10)

### What's Already Working

| Component | Status | Notes |
|-----------|--------|-------|
| ThesisTracker | ✅ Implemented + Integrated | entryWorker saves thesis on entry |
| ThesisBuilder | ✅ Implemented | Builds thesis from prediction + candles |
| ThesisValidator | ✅ Implemented | Real-time validation |
| ExitManager (3-Tier) | ✅ Implemented | Scale Out / Early Exit / Drawdown Exit |
| PnLTracker | ✅ Implemented | Peak tracking + drawdown detection |
| Tiered Trailing Stop | ✅ Working | slGuardian: 1%/2%/3% tiers |
| Breakeven | ✅ Working | +2% → move SL to entry |
| Recovery Specialist | ✅ Working | AI deep-loss management |
| DCA Specialist | ✅ Working | Multi-tier DCA exits |
| Contra Handler | ✅ Implemented | 4-quadrant decision matrix |
| SL Guardian | ✅ Working | SL/TP verification + recovery |

### Integration Status (Updated)

| Gap | Status | Details |
|-----|--------|---------|
| EntryWorker → saveThesis | ✅ DONE | Integrated, saves on position creation |
| PositionWorker → thesis validation | ⚠️ PARTIAL | Thesis monitoring loop exists but may have issues |
| PnLTracker → drawdown exit | ⚠️ PARTIAL | Tracking works, exit trigger needs verification |
| Unit tests | ❌ MISSING | No unit tests for exit components |

---

## IDENTIFIED ISSUES FROM MONITORING

### Issue 1: False Positive Drawdown Alert

**Symptom**: `PnL 0.30% < --1.5% threshold` — alert triggers for positive PnL

**Root Cause**: Monitor alert logic has comparison bug — comparing positive PnL against negative threshold

**Impact**: Noise in monitoring, desensitization to real alerts

**Fix**: Correct comparison logic in monitor alert handler

---

### Issue 2: Volume Divergence Alert Without Action

**Symptom**: `Volume ratio 0.06x — momentum yếu` alert fires but no exit action taken

**Root Cause**: ThesisValidator detects volume decline but ExitManager.executeScaleOut may not be wired to PositionWorker monitoring loop properly

**Impact**: Weak momentum positions held too long

**Fix**: Verify thesis monitoring → exit action pipeline is connected

---

### Issue 3: Multiple SL/TP Orders on Same Position

**Symptom**: BTC has 4 orders (2x stop_market + 2x take_profit_market)

**Root Cause**: SL Guardian recovers orders but doesn't cancel stale duplicates

**Impact**: Confusing state, potential double-execution risk on some exchanges

**Fix**: Add stale order cleanup in SL Guardian before recovery

---

### Issue 4: BTC Short Position — No Exit Action Despite AI Recommendation

**Symptom**: AI Eval says "KEEP [LOW]" with warning "nếu BTC突破 72k thì CLOSE ngay" but no automated threshold set

**Root Cause**: AI recommendation is advisory only, not converted to actionable invalidation level

**Impact**: Position relies on manual monitoring instead of automated exit

**Fix**: Convert AI "watch level" into temporary invalidation level in ThesisTracker

---

## PROPOSED ENHANCEMENTS

### Enhancement 1: Smart Exit Prioritization

**Problem**: Multiple exit systems can fire simultaneously (SL hit, thesis invalid, drawdown, contra). Need priority order.

**Proposed Priority Chain:**
```
1. STOP LOSS HIT (immediate, non-negotiable)
2. EMERGENCY CUT (recovery specialist emergency threshold)
3. THESIS INVALID (Tier 2 — thesis fundamentally wrong)
4. CONTRA CUT LOSS (prediction invalid + PnL negative)
5. DRAWDOWN EXIT (PnL drawdown from peak)
6. CONTRA TAKE PROFIT (prediction invalid + PnL positive)
7. THESIS SCALE OUT (Tier 1 — thesis weakening)
8. TRAILING STOP (price-based, automated)
9. TAKE PROFIT (target reached)
```

**Implementation**: Add `shouldBlockLowerPriorityExit(exitType)` guard in PositionWorker

---

### Enhancement 2: Dynamic Thesis Invalidation from AI Feedback

**Problem**: AI evaluation produces actionable levels ("close if BTC > 72k") but they're not used.

**Solution**:
1. Parse AI evaluation for price thresholds
2. Temporarily update `invalidationLevels.resistanceBreak` or `supportBreak`
3. Next PositionWorker cycle triggers exit automatically

**Data Flow**:
```
AI Eval → Parse threshold → Update thesis → ThesisValidator detects → ExitManager fires
```

---

### Enhancement 3: Exit Audit Dashboard

**Problem**: No visibility into why exits happened, success rate, avg PnL at exit.

**Proposed Metrics**:
- Total exits by type (SL, TP, thesis, drawdown, contra, emergency)
- Avg PnL at exit per type
- Win rate per exit type
- Avg hold time per exit type
- Thesis accuracy (how often thesis invalidation was correct)

**Implementation**: Simple API endpoint + CLI query using `exit_actions` table

---

### Enhancement 4: Cooldown After Exit ✅ DONE

**Problem**: System may re-enter same symbol immediately after exit, especially on volatile conditions.

**Solution**: Dual-layer cooldown system (in-memory + DB-persisted)

**Implementation** (`src/position/exitCooldowns.ts`):
```typescript
const DEFAULT_COOLDOWN_MS = 60 * 60 * 1000;      // 60 minutes (updated from 30 → 60)
const SL_EXIT_COOLDOWN_MS = 60 * 60 * 1000;       // 60 minutes (updated from 60 → 60)
const EMERGENCY_SL_COOLDOWN_MS = 120 * 60 * 1000; // 120 minutes (updated from 60 → 120)
```

**Cooldown triggers**:
- Any non-SL exit → 60 minutes
- STOP_LOSS exit → 60 minutes
- EMERGENCY_SL_GUARD exit → 120 minutes (high score positions)

**Consecutive Loss Tracker** (`src/config/consecutiveLossTracker.ts`):
- Config-driven cooldown based on loss count within 4-hour window
- Reads from `config/score-config.json` → `dynamicAdjustments.consecutiveLossCooldown`
- Example rules: 2 losses → 2h cooldown, 3 losses → 4h cooldown
- **KNOWN ISSUE (2026-06-16)**: Config file missing — tracker returns `blocked: false` always

**Shared between**: PositionWorker (sets cooldown on exit) and EntryWorker (checks cooldown before entry)

**⚠️ TODO**: Create `config/score-config.json` with proper cooldown rules

---

### Enhancement 5: Partial Take Profit on Contra Positions

**Problem**: Contra handler takes full profit on "prediction invalid + PnL positive" but might be leaving money on the table.

**Solution**: Scale out 50% first, trail remaining 50%

```typescript
if (pnlPercent > 0 && !predictionValid) {
  // Scale out 50% now
  await executeScaleOut(50, reason: 'Prediction invalid, taking partial profit');
  // Trail remaining 50%
  const newSL = calculateTrailingStop(position.side, currentPrice, 0.005);
  await updateStopLoss(newSL);
}
```

---

## IMPLEMENTATION PLAN

### Phase 1: Critical Fixes (Priority: HIGH) — ✅ DONE

| Task | File(s) | Status |
|------|---------|--------|
| Fix false positive drawdown alert | monitor.yaml, loader.ts | ✅ Verified — no false alerts |
| Fix duplicate SL/TP orders | slGuardian.ts | ✅ Verified — cancelled duplicate SL @ 74992, TP @ 69224 |
| Verify thesis → exit pipeline | positionWorker.ts, exitManager.ts | ✅ Working — thesis monitoring active |

### Phase 2: Exit Enhancements (Priority: MEDIUM)

| Task | File(s) | Status |
|------|---------|--------|
| Exit prioritization chain | positionWorker.ts | ✅ DONE — 9-level priority chain with guard |
| AI feedback → invalidation levels | thesisTracker.ts, positionWorker.ts | TODO |
| Exit cooldown system | exitCooldowns.ts, entryWorker.ts, positionWorker.ts | ✅ DONE — 30min non-SL, 60min SL |

### Phase 3: Observability (Priority: MEDIUM)

| Task | File(s) | Status |
|------|---------|--------|
| Exit audit endpoint (DB methods) | database.ts | ✅ DONE — getExitActions, getExitMetrics, getExitWinRates |
| Exit metrics dashboard | Monitor integration | TODO — cần khi có data thực tế |
| Update SOC monitoring doc | SIGNAL_GATE_EXIT_SYSTEM.md | TODO |

### Phase 4: Testing (Priority: LOW)

| Task | File(s) | Est. Effort |
|------|---------|-------------|
| Unit tests for ExitManager | exitManager.test.ts | 2 hours |
| Unit tests for ThesisValidator | thesisValidator.test.ts | 1.5 hours |
| Unit tests for PnLTracker | pnlTracker.test.ts | 1 hour |
| Integration test: full exit flow | test-integration-exit-system.ts | 2 hours |

---

## RISK ASSESSMENT

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| Exit prioritization blocks legitimate exits | Medium | High | Add force-exit override |
| AI threshold parsing produces wrong levels | Low | Medium | Validate against current price |
| Cooldown prevents good re-entry | Medium | Low | Make cooldown configurable per symbol |
| Partial TP leaves losing position | Low | Low | Tight trail on remaining 50% |

---

## SUCCESS CRITERIA

- [ ] No false positive alerts in 24h monitoring
- [ ] Zero duplicate SL/TP orders per position
- [ ] Thesis invalidation triggers exit within 1 cycle
- [ ] Exit audit shows breakdown by type
- [ ] All exit components have unit tests
- [ ] AI "watch levels" converted to automated triggers

---

**Last Updated:** 2026-04-10
**Next Review:** After Phase 1 implementation
