# Plan: L8 Outcome Tracking

> Signal context + outcome capture → data sẵn sàng cho manual audit

---

## Problem

Không có cách nào trace ngược signal quality → actual outcome. Score 7.5 có thực sự tốt hơn score 5? Evidence nào (RSI, MACD, Volume) đang predictive? Khi nào anh muốn audit weights/thresholds, không có data để look at.

## Solution

Passive capture: ghi nhận signal context khi emit + outcome khi trade close. Lưu vào DB để query khi cần audit. Không auto-trigger, không auto-adjust.

---

## Scope

| In scope | Out of scope |
|----------|-------------|
| Capture signal context at Decision Domain output | Auto weight adjustment |
| Capture trade outcome at Position Domain close | Auto trigger / notification |
| Roll-up stats (component performance per regime) | Backtest engine |
| Manual audit query (Telegram command) | Score recalibration |
| 2 DB tables + outcomeTracker module | UI dashboard |

---

## Implementation Phases

### Phase 1: Database Schema

**Files:**
- `backend/src/db/schema/signalOutcomes.ts` — Drizzle schema
- `backend/src/db/schema/componentStats.ts` — Drizzle schema
- `backend/src/db/migrations/034_signal_outcomes.ts` — Migration
- `backend/src/db/migrations/035_component_stats.ts` — Migration

**Tables:**
- `signal_outcomes` — ~1KB/record, 30-day rolling, archive after 30 days
- `component_stats` — roll-up cache, 54 rows/user/exchange, rebuild daily

---

### Phase 2: Outcome Tracker Module

**File:** `backend/src/learning/outcomeTracker.ts`

**Methods:**
```typescript
interface IOutcomeTracker {
  // Capture signal context (call từ Decision Domain)
  captureSignalContext(context: ISignalContext): Promise<CaptureResult>;

  // Fill outcome (call từ Position Domain)
  fillOutcome(signalId: string, outcome: TradeOutcome): Promise<CaptureResult>;

  // Roll-up stats (call từ cron job hoặc manual trigger)
  rebuildComponentStats(userId: string, exchange: string): Promise<void>;

  // Query cho manual audit
  getScoreCalibration(userId: string, exchange: string, windowDays: number): Promise<ScoreBucket[]>;
  getComponentPerformance(userId: string, exchange: string, windowDays: number): Promise<ComponentPerf[]>;
  getSignalTypeEffectiveness(userId: string, exchange: string, windowDays: number): Promise<SignalTypePerf[]>;

  // Full audit report
  generateAuditReport(userId: string, exchange: string): Promise<AuditReport>;
}
```

**Design:** Pure data capture. Không side effects, không gọi LLM. Query trả raw data → caller decide format. Sử dụng Result pattern cho expected failures (Coding Conventions Section 2).

---

### Phase 3: Integration Points

**Files to modify:**
- `backend/src/workers/scannerWorker.ts` — INSERT signal_outcomes sau `determineBatchDirections()`
- `backend/src/workers/positionWorker.ts` — UPDATE signal_outcomes khi trade closed

**Integration pattern:**
```typescript
// scannerWorker.ts — sau Decision Domain output
for (const prediction of predictions) {
  const result = await outcomeTracker.captureSignalContext({
    symbol: prediction.symbol,
    userId: prediction.userId,
    exchange: prediction.exchange,
    cycleNumber: cycle.number,
    gateScore: prediction.gateScore,
    signalType: prediction.signalType,
    evidenceScores: prediction.evidenceScores,
    mfrLabel: marketState.mfrLabel,
    marketDirection: marketState.netDirection,
    decisionDirection: prediction.direction,
    decisionConfidence: prediction.confidence,
    timestamp: new Date().toISOString(),
  });
  if (!result.ok) {
    logger.warn('Signal context capture failed', {
      userId: prediction.userId,
      exchange: prediction.exchange,
      cycleNumber: cycle.number,
      error: result.error.code,
    });
  }
}

// positionWorker.ts — khi trade close
const result = await outcomeTracker.fillOutcome(signalId, {
  entryPrice: trade.entryPrice,
  exitPrice: trade.exitPrice,
  closedPnlUsdt: trade.pnlUsdt,
  netPnlUsdt: trade.netPnlUsdt,
  holdTimeMin: trade.durationMinutes,
  exitReason: trade.exitReason,
  peakPnlPct: trade.peakPnlPct,
  maxDrawdownPct: trade.maxDrawdownPct,
  wasWin: trade.netPnlUsdt > 0,
});
```

---

### Phase 4: Archive Integration

**File:** `backend/src/workers/archiveWorker.ts` (nếu đã có)

- Thêm rule: `signal_outcomes` → archive sau 30 ngày
- Tạo `signal_outcomes_archive` table (cùng schema + `archived_at` column)

---

## AI Implementation Workflow (5 Phases)

### Phase 1: PRE-CODE
1. Đọc `layer8-outcome-tracking.md` (spec) + `plan-outcome-tracking.md` (này)
2. Đọc `coding-conventions.md` — Sections 1 (naming), 2 (error handling), 3 (testing), 5 (logging), 6 (repository), 7 (events), 8 (domain interface)
3. Đọc `design-patterns.md` — Repository pattern
4. Đọc `layer3-signal-quality.md` — evidence score field names
5. Đọc `database/index.md` — existing schema
6. Viết plan này (đã xong)

### Phase 2: CODE
1. Tạo Drizzle schema (`signalOutcomes.ts`, `componentStats.ts`)
2. Tạo migration (`034_signal_outcomes.ts`, `035_component_stats.ts`)
3. Tạo `OutcomeTrackingError` class (`errors/outcomeTracking.ts`)
4. Tạo `ISignalOutcomeRepository`, `IComponentStatsRepository` interfaces
5. Implement `outcomeTracker.ts` với `IOutcomeTracker`
6. Modify `scannerWorker.ts` — INSERT signal context
7. Modify `positionWorker.ts` — UPDATE outcome
8. Viết tests (Given/When/Then)
9. `npx tsc --noEmit` → 0 errors

### Phase 3: SELF-VERIFY
1. **Code quality** — TypeScript strict, naming (I prefix), return types, no `any`
2. **Pattern compliance** — Repository pattern, Result pattern, domain:action events
3. **Business logic alignment** — evidence_scores match L3 names, DECIMAL for money, user_id filter
4. **Data flow review** — scannerWorker → capture → DB → positionWorker → fill → roll-up
5. **Integration check** — userId ở mọi query, structured log context, event emit
6. **Output verification summary** (bảng 5 steps ✅/❌)

### Phase 4: REVIEW
1. `git diff` review
2. `npm test` — pass
3. Business logic cross-check: formula, thresholds, evidence count vs spec

### Phase 5: COMMIT
Commit message có verification summary. Commit trong `signal-gate-ai/` folder.

---

## Test Coverage Requirements

| Component | Target | Reason |
|-----------|--------|--------|
| OutcomeTracker core logic | ≥ 60% | Domain logic |
| Error handling paths | 100% | All error branches |
| Repository methods | 100% | Data access |
| Worker integration | No requirement | Wiring code |

---

## Dependencies

| Dependency | Status |
|------------|--------|
| Decision Domain (L4) output structure | ✅ Đã có |
| Position Domain (L6) close flow | ✅ Đã có |
| Archive Worker | ✅ Đã có |
| PostgreSQL + Drizzle ORM | ✅ Đã có |

Không có external dependencies mới.

---

## Risk Assessment

| Risk | Impact | Mitigation |
|------|--------|-----------|
| signal_outcomes không match được với prediction (missing link) | Medium | Dùng prediction_id làm foreign key |
| Performance impact (INSERT mỗi signal) | Low | ~50 inserts/cycle, negligible |
| Data volume growth | Low | 1.5 MB/30 ngày, auto archive |
| Evidence scores format không consistent | Medium | Define strict interface, validate at capture |

---

## Effort Estimate

| Phase | Effort | Notes |
|-------|--------|-------|
| Phase 1: DB Schema | 0.5 ngày | Drizzle schema + migration |
| Phase 2: Outcome Tracker | 1 ngày | Module + queries |
| Phase 3: Integration | 0.5 ngày | 2 files modify |
| Phase 4: Archive | 0.25 ngày | Add archive rule |
| **Total** | **~2.25 ngày** | |

---

## Success Criteria

1. ✅ Mỗi signal có signal_outcomes row với đầy đủ context
2. ✅ Mỗi trade closed fill outcome vào signal_outcomes row tương ứng
3. ✅ component_stats rebuild thành công mỗi 24h
4. ✅ Query score calibration trả về kết quả có ý nghĩa
5. ✅ Query component performance per regime trả về kết quả
6. ✅ Archive worker move signal_outcomes cũ sang archive table

---

**Context Used:**
- `docs/architecture/scoring-system/index.md` — Scoring system overview
- `docs/architecture/domains/learning.md` — Learning Domain spec
- `docs/database/index.md` — Database schema reference
- `docs/architecture/scoring-system/layer3-signal-quality.md` — L3 evidence structure
- `docs/architecture/scoring-system/layer4-direction-decision.md` — L4 decision output
- `docs/architecture/domains/position.md` — Position state machine
