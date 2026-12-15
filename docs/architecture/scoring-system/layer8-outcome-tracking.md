# Layer 8 — Outcome Tracking

> **Question:** "Signal và trade này thực sự perform thế nào?"
> **Responsibility:** Track outcomes → data sẵn sàng cho manual audit
> **Method:** Record + roll-up — thuần túy data capture, không auto-adjust
> **Config scope:** Không có config — passive tracker
> **Domain interface:** `IOutcomeTracker`

---

## Problem

Hiện tại Signal Gate emit signals và execute trades nhưng **không có cách nào trace ngược lại**:

- Score 7.5 → actual win rate bao nhiêu? (calibration gap)
- Evidence RSI weight = 0.20 → RSI có thực sự predictive không?
- Component MACD → trong bear market win rate bao nhiêu?
- Threshold gate = 5 → false positive rate thực tế?

→ Khi anh muốn audit weights/thresholds, **không có data để look at**.

---

## Design Principles

1. **Passive capture** — Chỉ ghi nhận, không tự động điều chỉnh gì
2. **Low overhead** — ~1KB/record, không impact performance
3. **Per-user per-exchange** — Không cross-pollution
4. **Rolling window** — Giữ 30 ngày raw data, roll-up giữ vĩnh viễn
5. **On-demand query** — Anh hỏi mới trả lời, không auto-trigger

---

## Data Capture

### Capture point 1: Signal Emitted

Khi Decision Domain output prediction → ghi nhận signal context:

```typescript
interface ISignalContext {
  symbol: string;
  userId: string;
  exchange: string;
  cycleNumber: number;

  // L3 Gate output
  gateScore: number;              // 0-10
  signalType: string;             // OVERSOLD, OVERBOUGHT, VOLUME_SPIKE, BREAKOUT, NONE
  evidenceScores: Record<string, number>;  // rsi: 0.8, macd: 0.5, volume: 0.83...

  // L1/L2 context
  mfrLabel: string;               // LOW, MODERATE, ELEVATED, HIGH
  marketDirection: string;        // BULLISH, BEARISH, NEUTRAL

  // L4 output
  decisionDirection: string;      // LONG, SHORT, SKIP
  decisionConfidence: number;     // 0-1

  timestamp: string;
}
```

### Capture point 2: Trade Closed

Khi Position Domain close trade → enrich signal context với outcome:

```typescript
interface ISignalOutcome extends ISignalContext {
  // Outcome (filled khi trade close)
  entryPrice: number;
  exitPrice: number;
  closedPnlUsdt: number;
  closedPnlPct: number;
  netPnlUsdt: number;            // Sau fees
  holdTimeMin: number;
  exitReason: string;             // STOP_LOSS, TAKE_PROFIT, TRAILING_STOP...
  peakPnlPct: number;
  maxDrawdownPct: number;
  wasWin: boolean;                // netPnlUsdt > 0

  closedAt: string;
}
```

---

## Storage

### Table mới: `signal_outcomes`

| Column | Type | Nullable | Ý nghĩa |
|--------|------|----------|---------|
| `id` | TEXT (PK) | ❌ | UUID |
| `user_id` | TEXT (FK → users) | ❌ | Owner |
| `exchange` | TEXT | ❌ | Exchange |
| `cycle_number` | INTEGER | ❌ | Cycle tạo signal |
| `symbol` | TEXT | ❌ | `BTCUSDT` |
| `gate_score` | DECIMAL(4,2) | ❌ | L3 score 0-10 |
| `signal_type` | TEXT | ❌ | OVERSOLD/OVERBOUGHT/VOLUME_SPIKE/BREAKOUT/NONE |
| `evidence_scores` | JSONB | ❌ | `{"rsi": 0.8, "macd": 0.5, "volume": 0.83, "sr_proximity": 0.4, "pattern": 0, "tf_alignment": 0.67}` |
| `mfr_label` | TEXT | ❌ | LOW/MODERATE/ELEVATED/HIGH |
| `market_direction` | TEXT | ❌ | BULLISH/BEARISH/NEUTRAL |
| `decision_direction` | TEXT | ❌ | LONG/SHORT/SKIP |
| `decision_confidence` | DECIMAL(5,4) | ❌ | ∈ [0, 1] |
| `entry_price` | DECIMAL(18,8) | ✅ | NULL nếu SKIP hoặc chưa entry |
| `exit_price` | DECIMAL(18,8) | ✅ | NULL nếu chưa close |
| `closed_pnl_usdt` | DECIMAL(12,2) | ✅ | Gross PnL |
| `closed_pnl_pct` | DECIMAL(8,4) | ✅ | Gross PnL % |
| `net_pnl_usdt` | DECIMAL(12,2) | ✅ | Net PnL (sau fees) |
| `hold_time_min` | INTEGER | ✅ | Thời gian giữ position |
| `exit_reason` | TEXT | ✅ | Lý do exit |
| `peak_pnl_pct` | DECIMAL(8,4) | ✅ | Peak PnL đạt được |
| `max_drawdown_pct` | DECIMAL(8,4) | ✅ | Max drawdown từ peak |
| `was_win` | BOOLEAN | ✅ | Net PnL > 0 |
| `created_at` | TEXT | ❌ | NOW() — signal emit time |
| `closed_at` | TEXT | ✅ | Trade close time |

**Row lifecycle:**
1. INSERT khi Decision Domain output prediction (chưa có outcome fields)
2. UPDATE khi trade closed (fill outcome fields)
3. Archive sau 30 ngày (raw data → cold storage)
4. Không xóa — giữ để roll-up stats vẫn chính xác

**Indexes:** `INDEX(user_id, exchange, created_at)`, `INDEX(user_id, exchange, gate_score)`, `INDEX(user_id, exchange, signal_type)`, `INDEX(user_id, exchange, mfr_label)`, `INDEX(user_id, exchange, was_win)`

**Data volume:** ~1KB/record × 50 signals/ngày × 30 ngày = **~1.5 MB** active — negligible.

### Table mới: `component_stats` (roll-up cache)

Bảng này rebuild mỗi 24h từ `signal_outcomes`, dùng cho query nhanh khi audit.

| Column | Type | Nullable | Ý nghĩa |
|--------|------|----------|---------|
| `id` | TEXT (PK) | ❌ | UUID |
| `user_id` | TEXT (FK → users) | ❌ | Owner |
| `exchange` | TEXT | ❌ | Exchange |
| `component` | TEXT | ❌ | `rsi`, `macd`, `volume`, `sr_proximity`, `pattern`, `tf_alignment` |
| `regime` | TEXT | ❌ | MFR label tại entry time |
| `window_days` | INTEGER | ❌ | Rollup window (7, 14, 30) |
| `total_signals` | INTEGER | ❌ | Số signals trong window |
| `win_count` | INTEGER | ❌ | Số signals win |
| `loss_count` | INTEGER | ❌ | Số signals loss |
| `win_rate` | DECIMAL(5,4) | ❌ | Win rate |
| `avg_net_pnl` | DECIMAL(10,4) | ❌ | Avg net PnL |
| `avg_gate_score` | DECIMAL(5,2) | ❌ | Avg gate score của signals có component strong |
| `updated_at` | TEXT | ❌ | Last rebuild time |

**Row lifecycle:** Rebuild mỗi 24h (hoặc manual trigger). Không archive — roll-up giữ vĩnh viễn.

**Data volume:** 6 components × 3 regimes × 3 windows = **54 rows/user/exchange** — tiny.

---

## Usage

### Query 1: Score Calibration

```
"Score 8 thực sự win rate bao nhiêu?"

SELECT
  FLOOR(gate_score / 2) * 2 AS score_bucket,
  COUNT(*) AS signals,
  SUM(CASE WHEN was_win THEN 1 ELSE 0 END) AS wins,
  ROUND(AVG(CASE WHEN was_win THEN 1.0 ELSE 0.0 END), 3) AS actual_win_rate,
  ROUND(AVG(net_pnl_usdt), 2) AS avg_net_pnl
FROM signal_outcomes
WHERE user_id = ? AND exchange = ?
  AND closed_at IS NOT NULL
  AND created_at > NOW() - INTERVAL '30 days'
GROUP BY score_bucket
ORDER BY score_bucket;

Result:
  score_bucket | signals | wins | actual_win_rate | avg_net_pnl
  -------------|---------|------|-----------------|------------
  8-10         |    45   |  23  |     0.511       |    +$12.50
  6-8          |    82   |  38  |     0.463       |    +$5.20
  4-6          |   120   |  52  |     0.433       |    -$2.10
  2-4          |    65   |  25  |     0.385       |    -$8.30
```

### Query 2: Component Performance per Regime

```
"RSI có predictive trong bear market không?"

SELECT
  component,
  regime,
  total_signals,
  win_rate,
  avg_net_pnl
FROM component_stats
WHERE user_id = ? AND exchange = ?
  AND component = 'rsi'
  AND window_days = 30;

Result:
  component | regime    | total_signals | win_rate | avg_net_pnl
  ----------|-----------|---------------|----------|------------
  rsi       | LOW       |      28       |  0.643   |   +$18.20
  rsi       | MODERATE  |      35       |  0.514   |   +$4.50
  rsi       | ELEVATED  |      22       |  0.409   |   -$6.80
  rsi       | HIGH      |      15       |  0.333   |   -$12.40
```

### Query 3: Signal Type Effectiveness

```
"Signal type nào đang perform tốt nhất?"

SELECT
  signal_type,
  COUNT(*) AS signals,
  ROUND(AVG(CASE WHEN was_win THEN 1.0 ELSE 0.0 END), 3) AS win_rate,
  ROUND(AVG(net_pnl_usdt), 2) AS avg_net_pnl,
  ROUND(AVG(gate_score), 1) AS avg_gate_score
FROM signal_outcomes
WHERE user_id = ? AND exchange = ?
  AND closed_at IS NOT NULL
  AND created_at > NOW() - INTERVAL '30 days'
GROUP BY signal_type
ORDER BY avg_net_pnl DESC;
```

---

## Integration Points

### Where to capture

| Capture Point | File | Method |
|---------------|------|--------|
| Signal emitted | `scannerWorker.ts` | Sau khi `determineBatchDirections()` |
| Trade closed | `positionWorker.ts` | Sau khi close trade, trước Learning Domain |
| Roll-up rebuild | Cron job hoặc manual trigger | Query `signal_outcomes` → upsert `component_stats` |

### Flow

```
Decision Domain output
    │
    ▼
INSERT signal_outcomes (context only, no outcomes)
    │
    ▼
... trading happens ...
    │
    ▼
Trade closed
    │
    ▼
UPDATE signal_outcomes SET outcome fields WHERE id = ?
    │
    ▼
Learning Domain runs (pattern counting — không thay đổi)
```

---

## Manual Audit Flow (on-demand)

Khi anh muốn audit (Telegram command hoặc API call):

```
1. Query signal_outcomes + component_stats (30 ngày)
2. Roll-up: score calibration, component WR per regime, signal type effectiveness
3. Format thành report
4. Gọi 1 LLM call với data đã roll-up → weight/threshold recommendations
5. Trả về report cho anh
6. Anh decide có adjust weights không
```

**Không có:** auto-trigger, auto-adjust, notification. Chỉ có data → query → report → anh decide.

---

## Error Handling (Coding Conventions Section 2)

### Custom Error Class

```typescript
// backend/src/errors/outcomeTracking.ts
export class OutcomeTrackingError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly context?: Record<string, unknown>
  ) {
    super(message)
    this.name = 'OutcomeTrackingError'
  }
}
```

### Error Categories

| Scenario | Error Code | Retry? | Handling |
|----------|-----------|--------|----------|
| DB insert failed | `OUTCOME_CAPTURE_FAILED` | Yes (3x) | Log warn, retry, if still fail → skip silently |
| Signal not found for outcome fill | `SIGNAL_NOT_FOUND` | No | Log warn, cannot fill — orphan trade |
| Roll-up rebuild failed | `ROLLUP_REBUILD_FAILED` | Yes (1x) | Log error, retry on next cycle |
| Archive migration failed | `ARCHIVE_FAILED` | Yes (1x) | Log error, retry next archive run |

### Result Pattern (expected failures)

```typescript
type CaptureResult = { ok: true } | { ok: false; error: OutcomeTrackingError }

async function captureSignalContext(ctx: ISignalContext): Promise<CaptureResult> {
  try {
    await repo.create(ctx)
    return { ok: true }
  } catch (err) {
    return {
      ok: false,
      error: new OutcomeTrackingError('Failed to capture signal context', 'OUTCOME_CAPTURE_FAILED', {
        symbol: ctx.symbol,
        userId: ctx.userId,
      }),
    }
  }
}

// Caller:
const result = await captureSignalContext(ctx)
if (!result.ok) {
  logger.warn('Signal context capture failed', {
    userId: ctx.userId,
    exchange: ctx.exchange,
    cycleNumber: ctx.cycleNumber,
    error: result.error.code,
  })
  // Continue trading — capture is non-critical
}
```

---

## Repository Interface (Coding Conventions Section 6)

```typescript
// backend/src/learning/types.ts
interface ISignalOutcomeRepository extends IRepository<ISignalOutcome> {
  findByUserId(userId: string): Promise<ISignalOutcome[]>
  findByUserIdAndExchange(userId: string, exchange: string): Promise<ISignalOutcome[]>
  findUnfilledSignals(userId: string, exchange: string): Promise<ISignalContext[]>
  updateOutcome(id: string, outcome: Partial<ISignalOutcome>): Promise<ISignalOutcome>
  getScoreCalibration(userId: string, exchange: string, windowDays: number): Promise<ScoreBucket[]>
  getSignalTypeEffectiveness(userId: string, exchange: string, windowDays: number): Promise<SignalTypePerf[]>
}

interface IComponentStatsRepository extends IRepository<IComponentStats> {
  findByUserId(userId: string): Promise<IComponentStats[]>
  findByUserIdAndExchange(userId: string, exchange: string): Promise<IComponentStats[]>
  batchUpsert(stats: IComponentStats[]): Promise<void>
  rebuildFromOutcomes(userId: string, exchange: string): Promise<IComponentStats[]>
}
```

**User ID Rule:** Mọi query PHẢI có `userId` filter — không `findAll()`.

---

## Domain Interface (Coding Conventions Section 8)

```typescript
// backend/src/learning/types.ts
interface IOutcomeTracker {
  captureSignalContext(context: ISignalContext): Promise<CaptureResult>
  fillOutcome(signalId: string, outcome: TradeOutcome): Promise<CaptureResult>
  rebuildComponentStats(userId: string, exchange: string): Promise<void>
  getScoreCalibration(userId: string, exchange: string, windowDays: number): Promise<ScoreBucket[]>
  getComponentPerformance(userId: string, exchange: string, windowDays: number): Promise<ComponentPerf[]>
  getSignalTypeEffectiveness(userId: string, exchange: string, windowDays: number): Promise<SignalTypePerf[]>
  generateAuditReport(userId: string, exchange: string): Promise<AuditReport>
}
```

---

## Event Definitions (Coding Conventions Section 7)

| Event | Payload | Emitted By |
|-------|---------|-----------|
| `signal:captured` | `{ signalId, symbol, gateScore, signalType, userId, exchange }` | scannerWorker sau INSERT |
| `outcome:filled` | `{ signalId, symbol, wasWin, netPnlUsdt, exitReason, userId }` | positionWorker sau UPDATE |
| `component:stats_rebuilt` | `{ userId, exchange, rowCount, windowDays }` | outcomeTracker sau rebuild |

```typescript
// Emit pattern
this.eventEmitter.emit('signal:captured', {
  event: 'signal:captured',
  timestamp: new Date().toISOString(),
  userId: ctx.userId,
  exchange: ctx.exchange,
  data: { signalId, symbol: ctx.symbol, gateScore: ctx.gateScore, signalType: ctx.signalType },
})
```

---

## Logging (Coding Conventions Section 5)

Mọi log PHẢI có context: `userId`, `exchange`, `cycleNumber` (nếu có).

```typescript
// Signal capture
logger.info('Signal context captured', {
  userId: ctx.userId,
  exchange: ctx.exchange,
  cycleNumber: ctx.cycleNumber,
  symbol: ctx.symbol,
  gateScore: ctx.gateScore,
  signalType: ctx.signalType,
})

// Outcome fill
logger.info('Trade outcome filled', {
  userId,
  exchange,
  symbol,
  signalId,
  wasWin: outcome.wasWin,
  netPnlUsdt: outcome.netPnlUsdt,
  exitReason: outcome.exitReason,
})

// Capture failure (non-critical — trading continues)
logger.warn('Signal context capture failed', {
  userId: ctx.userId,
  exchange: ctx.exchange,
  cycleNumber: ctx.cycleNumber,
  error: result.error.code,
})

// Stats rebuild
logger.info('Component stats rebuilt', {
  userId,
  exchange,
  rowCount: stats.length,
  durationMs,
})
```

**What NOT to log:** `evidenceScores` full object (có thể lớn), raw PnL values nếu > 1000 chars.

---

## Test Strategy (Coding Conventions Section 3)

### File Structure

```
backend/src/learning/
├── outcomeTracker.ts
└── __tests__/
    └── outcomeTracker.test.ts
```

### Test Examples (Given/When/Then)

```typescript
describe('IOutcomeTracker', () => {
  describe('captureSignalContext', () => {
    it('should insert signal context and return ok', async () => {
      // Given
      const ctx = createMockSignalContext({ symbol: 'BTCUSDT', gateScore: 7.5 })
      const repo = createMockRepo()

      // When
      const result = await tracker.captureSignalContext(ctx)

      // Then
      expect(result.ok).toBe(true)
      expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({
        symbol: 'BTCUSDT',
        gateScore: 7.5,
        userId: ctx.userId,
      }))
    })

    it('should return error when DB insert fails', async () => {
      // Given
      const ctx = createMockSignalContext()
      const repo = createMockRepo({ create: jest.fn().mockRejectedValue(new Error('DB down')) })

      // When
      const result = await tracker.captureSignalContext(ctx)

      // Then
      expect(result.ok).toBe(false)
      expect(result.error.code).toBe('OUTCOME_CAPTURE_FAILED')
    })
  })

  describe('fillOutcome', () => {
    it('should update signal outcome with trade outcome', async () => {
      // Given
      const signalId = 'signal-uuid'
      const outcome = createMockTradeOutcome({ wasWin: true, netPnlUsdt: 12.50 })

      // When
      const result = await tracker.fillOutcome(signalId, outcome)

      // Then
      expect(result.ok).toBe(true)
      expect(repo.updateOutcome).toHaveBeenCalledWith(signalId, expect.objectContaining({
        wasWin: true,
        netPnlUsdt: 12.50,
      }))
    })

    it('should return error when signal not found', async () => {
      // Given
      const signalId = 'nonexistent-uuid'
      const outcome = createMockTradeOutcome()

      // When
      const result = await tracker.fillOutcome(signalId, outcome)

      // Then
      expect(result.ok).toBe(false)
      expect(result.error.code).toBe('SIGNAL_NOT_FOUND')
    })
  })

  describe('rebuildComponentStats', () => {
    it('should rebuild stats from outcomes and upsert', async () => {
      // Given
      const userId = 'user-uuid'
      const exchange = 'binance'

      // When
      await tracker.rebuildComponentStats(userId, exchange)

      // Then
      expect(repo.batchUpsert).toHaveBeenCalled()
      expect(repo.batchUpsert.mock.calls[0][0].length).toBeGreaterThan(0)
    })
  })
})
```

### Coverage Requirements

| Component | Target | Reason |
|-----------|--------|--------|
| OutcomeTracker core logic | ≥ 60% | Domain logic |
| Error handling paths | 100% | All error branches |
| Repository methods | 100% | Data access |
| Worker integration | No requirement | Wiring code |

---

## Evidence Score Field Names (Aligned with L3)

`evidenceScores` JSONB key PHẢI match với L3 evidence names:

| L3 Evidence | JSONB Key | Type |
|-------------|-----------|------|
| RSI Signal | `rsi` | number ∈ [0,1] |
| MACD Crossover | `macd` | number ∈ [0,1] |
| Volume Surge | `volume` | number ∈ [0,1] |
| S/R Proximity | `sr_proximity` | number ∈ [0,1] |
| Pattern Detection | `pattern` | number ∈ [0,1] |
| Timeframe Alignment | `tf_alignment` | number ∈ [0,1] |

Example: `{"rsi": 0.8, "macd": 0.5, "volume": 0.83, "sr_proximity": 0.4, "pattern": 0, "tf_alignment": 0.67}`

---

## Files cần tạo

| File | Content |
|------|---------|
| `backend/src/learning/outcomeTracker.ts` | Capture + roll-up logic |
| `backend/src/db/schema/signalOutcomes.ts` | Drizzle schema |
| `backend/src/db/schema/componentStats.ts` | Drizzle schema |

## Files cần sửa

| File | Change |
|------|--------|
| `backend/src/workers/scannerWorker.ts` | INSERT signal_outcomes sau Decision |
| `backend/src/workers/positionWorker.ts` | UPDATE signal_outcomes khi trade close |

## Database migration

| Migration | Content |
|-----------|---------|
| `034_signal_outcomes.ts` | CREATE TABLE signal_outcomes |
| `035_component_stats.ts` | CREATE TABLE component_stats |
