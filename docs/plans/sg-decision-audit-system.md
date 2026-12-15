# Decision Audit Logging System — Plan

**Created:** 2026-06-29
**Status:** Draft
**Priority:** High
**Goal:** Structured, replayable decision trail for every symbol through the full pipeline

---

## 1. Problem Statement

Hiện tại score system log dạng text lines rải rác qua nhiều module. Khi cần debug 1 trade:
- Phải grep qua 20+ log lines
- Không reconstruct được adjustment chain
- Không thể A/B test weight changes
- Không biết evidence nào đóng góp bao nhiêu vào score

**Win rate 24% hôm nay** là ví dụ: không thể trả lời "TACUSDT sao lại vào lệnh?" mà không đọc toàn bộ logs.

---

## 2. Schema Definition

### 2.1 DecisionAuditRecord

```typescript
interface DecisionAuditRecord {
  // Metadata
  symbol: string;
  timestamp: string;           // ISO8601
  cycleId: number;             // ScannerWorkerV3._cycleCount
  userId: string;
  exchange: string;

  // Layer 1: Gate Scoring
  gate: {
    rawScore: number;          // trước MFR adjustment
    mfrLabel: string;          // 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH'
    mfrAdjustment: number;     // số cộng thêm từ MFR
    finalScore: number;        // raw + mfrAdj
    threshold: number;         // minScore (≥7 floor)
    passed: boolean;
    signalType: string;        // 'OVERSOLD' | 'OVERBOUGHT' | 'VOLUME_SPIKE' | 'NONE'
    marketDirectionBias: string; // 'ONLY_LONG' | 'ONLY_SHORT' | 'SIDEWAYS'
    evidenceBreakdown: Array<{
      type: string;            // 'rsi', 'adx', 'volume', 'triggers', 'btc_trend', 'fear_greed'
      rawValue: number;        // input value (e.g., RSI=28)
      score: number;           // contribution 0-10
      points: number;          // actual points added
    }>;
  };

  // Layer 2: Decision Tree
  decision: {
    alignment: string;         // 'LONG'|'SHORT'|'WEAK'|'CONFLICT'|'SKIP'
    netDirection: number;      // from MarketDirectionDetector
    regimeResult: string;      // 'PROCEED' | 'SKIP'
    confirmations: {
      volume: boolean;         // volumeRatio > 1.2?
      mtf: boolean;            // 1h+4h aligned + ADX > 20?
      sr: boolean;             // price within 1.5% EMA50/EMA200?
      total: number;           // 0-3
    };
    confidence: number;        // 0.45 - 0.95
    skipped: boolean;
    skipReason?: string;
  };

  // Layer 3: Entry Tier 1-3
  entry: {
    tier1: {
      baseScore: number;       // from v2EntryLogic.computeEntryScore
      requiredScore: number;   // base threshold
      adjustments: Array<{
        name: string;          // 'symbol_winrate', 'time_based', 'performance_tier', 'gate_threshold', 'threshold_agent'
        value: number;
        reason: string;
      }>;
      finalRequiredScore: number; // after adjustments
      entryScore: number;
      passed: boolean;
      atSR: boolean;
      invalidationOk: boolean;
    };
    tier2: {
      riskLevel: string;       // 'LOW' | 'MEDIUM' | 'HIGH'
      riskScore: number;
      factors: Array<{
        name: string;          // 'volume_24h', 'atr_percent', 'position_size', 'daily_pnl', 'open_positions'
        level: string;
        value: string;
        riskPoints: number;
      }>;
    };
    tier3?: {
      confirmed: boolean;
      leadVote: string;
      timeout: boolean;
      reasoning: string;
    };
  };

  // Layer 4: Edge Evaluation
  edge: {
    baseEdge: number;          // from prediction confidence
    hardCancel: {
      triggered: boolean;
      reason?: string;         // 'ttl_expired' | 'invalidation_broken'
    };
    factors: Array<{
      name: string;            // 'btc_rsi_4h', 'btc_rsi_1h', 'btc_rsi_15m', 'price_zone', 'invalidation_proximity', 'mfr'
      retention: number;       // 0.0 - 1.0
      reason: string;
    }>;
    edgeRetention: number;     // product of all factors
    computedEdge: number;      // baseEdge × edgeRetention
    minEdge: number;           // regime-dependent minimum
    decision: string;          // 'ENTER' | 'SKIP'
  };

  // Final outcome
  final: {
    shouldEnter: boolean;
    direction: 'LONG' | 'SHORT' | 'SKIP';
    confidence: string;        // 'HIGH' | 'MEDIUM' | 'LOW'
    targetPrice: number;
    invalidationLevel: number;
    reason: string;
  };
}
```

### 2.2 DB Schema

```sql
CREATE TABLE decision_audits (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL,
  cycle_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  exchange TEXT NOT NULL,
  timestamp TEXT NOT NULL,

  -- Layer summaries (queryable)
  gate_score REAL,
  gate_passed INTEGER,
  signal_type TEXT,
  alignment TEXT,
  decision_confidence REAL,
  entry_score REAL,
  entry_passed INTEGER,
  edge_computed REAL,
  edge_decision TEXT,
  final_enter INTEGER,
  final_direction TEXT,

  -- Full JSON (replayable)
  audit_json TEXT NOT NULL,

  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX idx_decision_audits_symbol ON decision_audits(symbol);
CREATE INDEX idx_decision_audits_cycle ON decision_audits(cycle_id);
CREATE INDEX idx_decision_audits_timestamp ON decision_audits(timestamp);
CREATE INDEX idx_decision_audits_enter ON decision_audits(final_enter);
```

### 2.3 JSONL File (backup)

File: `data/audit/decisions-YYYY-MM-DD.jsonl`
- 1 line = 1 DecisionAuditRecord (JSON stringified)
- Append-only, rotate daily
- Dùng cho replay tooling, không cần DB

---

## 3. Integration Points

### 3.1 Layer 1 — Gate Scoring
**File:** `scannerWorkerV3.ts`
**Inject ở:** `calculateGateScore()` + `fallbackGateBatch()`

**Thay đổi:**
```typescript
// calculateGateScore() → trả về breakdown thay vì chỉ number
private calculateGateScoreWithBreakdown(brief, btcTrend, marketBias, fearGreed): {
  score: number;
  evidenceBreakdown: GateEvidenceBreakdown[];
}

// fallbackGateBatch() → build audit record
const auditRecord = buildAuditRecord({
  symbol: brief.symbol,
  gate: { rawScore, mfrLabel, mfrAdjustment, finalScore, threshold, passed, signalType, evidenceBreakdown },
  // ... fill later layers
});
```

### 3.2 Layer 2 — Decision Tree
**File:** `scannerWorkerV3.ts`
**Inject ở:** `runDecisionTree()`

**Thay đổi:**
```typescript
// runDecisionTree() → trả về decision breakdown
private runDecisionTreeWithAudit(gate, price, netDir, mfrLabel): {
  result: LeadResult | null;
  audit: DecisionAuditDecision;
}

// Trong đó:
audit = {
  alignment, netDirection, regimeResult,
  confirmations: { volume: volOk, mtf: mtfAligned, sr: srOk, total: confirms },
  confidence,
  skipped: result === null,
  skipReason: result === null ? 'alignment=CONFLICT' : undefined,
}
```

### 3.3 Layer 3 — Entry Tier 1-3
**File:** `entryWorker.ts`
**Inject ở:** `runHybridGate()` → `runTier1CodeFilter()`, `runTier2RiskFilter()`, `runTier3AiConfirm()`

**Thay đổi:**
```typescript
// runTier1CodeFilter() → trả về adjustment chain
private runTier1CodeFilter(prediction, currentPrice): Tier1Result & {
  audit: {
    baseScore: entryScore.totalScore,
    requiredScore: this.config.weightedEntryThreshold,
    adjustments: [
      { name: 'symbol_winrate', value: wrAdjustment, reason: '...' },
      { name: 'time_based', value: timeAdjustment, reason: '...' },
      { name: 'performance_tier', value: perfBoost, reason: '...' },
      { name: 'gate_threshold', value: thresholdResult.adjustment, reason: thresholdResult.reason },
    ],
    finalRequiredScore: requiredScore,
    entryScore: entryScore.totalScore,
    passed,
    atSR,
    invalidationOk,
  };
}

// Tương tự cho tier2, tier3
```

### 3.4 Layer 4 — Edge Evaluation
**File:** `entryWorker.ts`
**Inject ở:** `evaluateEdgeAtEntry()`

**Thay đổi:**
```typescript
// EdgeResult đã có factors → chỉ cần map sang audit format
private evaluateEdgeAtEntry(prediction, currentPrice): EdgeResult & {
  audit: {
    baseEdge,
    hardCancel: { triggered, reason },
    factors: edgeResult.factors.map(f => ({
      name: f.name,
      retention: f.retention,
      reason: f.reason,
    })),
    edgeRetention,
    computedEdge,
    minEdge,
    decision,
  };
}
```

### 3.5 Audit Collector
**New file:** `src/audit/decisionAuditCollector.ts`

```typescript
// Collector pattern: các layer push partial data, flush khi complete
class DecisionAuditCollector {
  private records: Map<string, Partial<DecisionAuditRecord>>;

  // Scanner pushes gate + decision data
  pushGateData(symbol: string, data: GateAuditData): void;
  pushDecisionData(symbol: string, data: DecisionAuditData): void;

  // EntryWorker pushes entry + edge data
  pushEntryData(symbol: string, data: EntryAuditData): void;
  pushEdgeData(symbol: string, data: EdgeAuditData): void;

  // Finalize: merge all layers, write to DB + JSONL
  finalize(symbol: string, final: FinalAuditData): void;

  // Flush skipped symbols (chỉ có gate data)
  flushSkipped(symbol: string, reason: string): void;
}
```

### 3.6 Repository
**New file:** `src/db/repositories/decisionAuditRepository.ts`

```typescript
class DecisionAuditRepository {
  async create(record: DecisionAuditRecord): Promise<void>;
  async findBySymbol(symbol: string, limit?: number): Promise<DecisionAuditRecord[]>;
  async findByCycle(cycleId: number): Promise<DecisionAuditRecord[]>;
  async findByTimeRange(from: string, to: string): Promise<DecisionAuditRecord[]>;
  async getWinRateBySignalType(signalType: string, days: number): Promise<number>;
  async getScoreDistribution(days: number): Promise<{ score: number; count: number; wins: number }[]>;
}
```

---

## 4. Scoring Engine Unification

### 4.1 Problem
`domains/signal/scoringEngine.ts` có 10 evidence types với proper weighted sum.
`scannerWorkerV3.ts` dùng `calculateGateScore()` simplified (6 factors, add-up).

→ Hai hệ song song, không liên thông.

### 4.2 Plan: Bridge scoringEngine vào scanner

**Phase 1 (this plan):** Giữ nguyên scannerWorkerV3.calculateGateScore() cho gate decision, NHƯNG thêm parallel call đến scoringEngine.scoreSymbol() để log comparison.

```typescript
// Trong fallbackGateBatch(), sau khi tính gate score:
if (this.auditCollector) {
  const engineResult = scoreSymbol({
    symbol: brief.symbol,
    signalData: extractSignalData(brief),
    mfrResult: { label: mfrLabel },
    config: getSignalConfig(),
  });

  this.auditCollector.pushEngineComparison(brief.symbol, {
    simplifiedScore: adjustedScore,
    engineScore: engineResult.score,
    delta: engineResult.score - adjustedScore,
  });
}
```

**Phase 2 (future):** Migrate scanner sang dùng scoringEngine hoàn toàn khi evidence data đầy đủ (cần BTC correlation, ATR, funding rate data trong MarketBrief).

---

## 5. Replay / Debug Tooling

### 5.1 CLI Tool
**New file:** `scripts/replay-decision.ts`

```bash
# Replay 1 symbol qua pipeline với custom weights
npx ts-node scripts/replay-decision.ts \
  --symbol TACUSDT \
  --date 2026-06-29 \
  --gate-weights '{"rsi":0.15,"volume":0.20}' \
  --entry-threshold 55
```

Output: So sánh old vs new decision, show "nếu threshold 55 thay vì 45 thì trade này SKIP"

### 5.2 Debug API endpoint
**New route:** `GET /api/audit/decision/:symbol?cycle=X&date=Y`

Response: Full DecisionAuditRecord JSON

### 5.3 Summary report
**New route:** `GET /api/audit/summary?days=7`

Response:
```json
{
  "totalDecisions": 45,
  "entered": 12,
  "skipped": 33,
  "winRate": 0.58,
  "scoreDistribution": { "5-6": 8, "7-8": 15, "9-10": 22 },
  "topSkipReasons": { "alignment": 12, "tier1_failed": 8, "edge_below_min": 7, "tier2_high_risk": 6 },
  "evidenceContribution": {
    "rsi": { "avg_score": 6.2, "correlation_with_win": 0.35 },
    "volume": { "avg_score": 5.1, "correlation_with_win": 0.42 },
  }
}
```

---

## 6. Tasks

### Phase 1: Core Infrastructure
- [ ] **Task 1.1** — Create `DecisionAuditRecord` type definition
  - File: `src/audit/types.ts`
  - Unit test: type validation, optional fields, enum values

- [ ] **Task 1.2** — Create `DecisionAuditCollector`
  - File: `src/audit/decisionAuditCollector.ts`
  - Unit test: push/partial merge, finalize, flush skipped, concurrent symbols

- [ ] **Task 1.3** — Create DB migration `add_decision_audits_table.ts`
  - File: `src/db/migrations/add_decision_audits_table.ts`
  - Unit test: table creation, indexes, column types

- [ ] **Task 1.4** — Create `DecisionAuditRepository`
  - File: `src/db/repositories/decisionAuditRepository.ts`
  - Unit test: create, findBySymbol, findByCycle, findByTimeRange

- [ ] **Task 1.5** — Create JSONL file writer
  - File: `src/audit/auditFileWriter.ts`
  - Unit test: append, daily rotation, corrupt line handling

### Phase 2: Layer Integration
- [ ] **Task 2.1** — Refactor `calculateGateScore()` → `calculateGateScoreWithBreakdown()`
  - File: `src/workers/scannerWorkerV3.ts`
  - Unit test: mỗi evidence type → correct score + points, tổng = original score
  - Edge cases: missing indicators, zero volume, no BTC data

- [ ] **Task 2.2** — Inject audit vào `fallbackGateBatch()`
  - File: `src/workers/scannerWorkerV3.ts`
  - Unit test: audit record contains all gate fields

- [ ] **Task 2.3** — Refactor `runDecisionTree()` → add audit data
  - File: `src/workers/scannerWorkerV3.ts`
  - Unit test: mỗi alignment type, mỗi confirmation combo, skip reasons

- [ ] **Task 2.4** — Inject audit vào `runTier1CodeFilter()`
  - File: `src/workers/entryWorker.ts`
  - Unit test: adjustment chain captured correctly, final score matches

- [ ] **Task 2.5** — Inject audit vào `runTier2RiskFilter()`
  - File: `src/workers/entryWorker.ts`
  - Unit test: risk factors captured with levels and points

- [ ] **Task 2.6** — Inject audit vào `evaluateEdgeAtEntry()`
  - File: `src/workers/entryWorker.ts`
  - Unit test: hard cancel reason, factor retentions, computed edge

- [ ] **Task 2.7** — Wire `DecisionAuditCollector` vào scanner + entry workers
  - File: `src/bootstrap.ts` hoặc equivalent
  - Unit test: full pipeline produces complete audit record

### Phase 3: Unification (Bridge)
- [ ] **Task 3.1** — Extract `SignalDataContext` from `MarketBrief`
  - File: `src/workers/scannerWorkerV3.ts`
  - Unit test: mapping completeness (all fields populated)

- [ ] **Task 3.2** — Parallel scoring engine call + comparison log
  - File: `src/workers/scannerWorkerV3.ts`
  - Unit test: engine score vs simplified score delta recorded

### Phase 4: Tooling
- [ ] **Task 4.1** — Replay CLI script
  - File: `scripts/replay-decision.ts`
  - Unit test: load audit record, re-run with modified params, compare output

- [ ] **Task 4.2** — Debug API endpoint
  - File: `src/api/auditRoutes.ts`
  - Unit test: query by symbol, cycle, date range

- [ ] **Task 4.3** — Summary report endpoint
  - File: `src/api/auditRoutes.ts`
  - Unit test: aggregation accuracy, empty data handling

### Phase 5: Testing & Review
- [ ] **Task 5.1** — Integration test: full pipeline audit
  - Mock market data → run scanner + entry → verify audit record completeness
  - Test scenarios: ENTER, SKIP at gate, SKIP at decision, SKIP at tier1, SKIP at edge

- [ ] **Task 5.2** — Performance test: audit overhead
  - Measure cycle time with/without audit
  - Target: < 5% overhead

- [ ] **Task 5.3** — Code review (via code-reviewer sub-agent)
  - Checklist:
    - [ ] Schema covers all decision points
    - [ ] No PII/secrets in audit data
    - [ ] JSONL rotation doesn't lose data
    - [ ] DB writes don't block pipeline
    - [ ] Audit collector handles worker restart gracefully
    - [ ] Evidence breakdown matches actual score computation
    - [ ] Replay tool produces correct comparisons

- [ ] **Task 5.4** — Address code review feedback

- [ ] **Task 5.5** — Merge

---

## 7. Non-Goals (out of scope)

- Migration scanner sang scoringEngine hoàn toàn (Phase 2 future)
- Real-time dashboard (chỉ CLI + API)
- Auto-tuning weights based on audit data (future)
- Audit cho exit decisions (separate plan)

---

## 8. Risk Assessment

| Risk | Impact | Mitigation |
|------|--------|------------|
| Audit overhead làm chậm cycle | High | Async writes, batch DB inserts |
| JSONL file quá lớn | Low | Daily rotation, auto-cleanup sau 30 ngày |
| Schema thay đổi | Medium | Versioned records (schema_version field) |
| Audit collector crash mất data | Medium | Flush-on-error, JSONL as backup |

---

## 9. Success Criteria

1. ✅ Mọi symbol qua pipeline đều có DecisionAuditRecord
2. ✅ Có thể trả lời "tại sao trade này vào?" bằng 1 API call
3. ✅ Replay tool cho phép test weight changes trước khi apply
4. ✅ Overhead < 5% cycle time
5. ✅ Evidence breakdown cho biết contribution từng factor
