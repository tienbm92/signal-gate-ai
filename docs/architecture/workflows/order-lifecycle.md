# Order Lifecycle — Full State Journey

> **Question:** "Một prediction từ lúc sinh ra đến khi thành trade closed đi qua những state nào?"
> **Scope:** PENDING → FILLED → OPEN → CLOSED → TRADE record

---

## Full Lifecycle

```
┌─────────────────────────────────────────────────────────────────────┐
│                        ORDER LIFECYCLE                                │
│                                                                       │
│  ┌─────────┐    Decision     ┌─────────┐    Entry Worker             │
│  │ PENDING │ ──────────────► │ PENDING │ ─────────────────────────►  │
│  │         │  Domain says     │         │  5-Tier Cascade             │
│  │ Created │  "Go LONG"       │ Waiting │  PASS/ SKIP                 │
│  │ by AI   │                  │ for     │                             │
│  │ cycle   │                  │ entry   │                             │
│  └─────────┘                  └────┬────┘                             │
│                                    │                                   │
│              ┌─────────────────────┼─────────────────────┐            │
│              │ SKIP                │ PASS                │            │
│              ▼                     ▼                     │            │
│  ┌──────────────┐      ┌───────────────────┐            │            │
│  │ CANCELLED    │      │ ORDER_PLACING     │            │            │
│  │ Tier X failed│      │ → Pre-flight      │            │            │
│  │ skip entry   │      │ → Place order     │            │            │
│  │ increment    │      │ → Wait fill       │            │            │
│  │ cancel_streak│      └─────────┬─────────┘            │            │
│  │              │                │                       │            │
│  └──────────────┘                │ FILLED                │            │
│                                  ▼                       │            │
│                       ┌───────────────────┐              │            │
│                       │ FILLED            │              │            │
│                       │ prediction.status │              │            │
│                       │ = 'FILLED'        │              │            │
│                       │ position.state    │              │            │
│                       │ = 'NEW'           │              │            │
│                       └─────────┬─────────┘              │            │
│                                 │                        │            │
│                        PositionWorker picks up           │            │
│                                 ▼                        │            │
│                       ┌───────────────────┐              │            │
│                       │ OPEN (various)    │              │            │
│                       │ HOLD              │              │            │
│                       │ PROFIT_ZONE       │              │            │
│                       │ TRAIL_ACTIVE      │              │            │
│                       │ LOCK_BE           │              │            │
│                       │ SCALE_OUT         │              │            │
│                       │ TIGHTEN_SL        │              │            │
│                       │ EMERGENCY_CLOSE   │              │            │
│                       │                   │              │            │
│                       │ ← State machine   │              │            │
│                       │   transitions     │              │            │
│                       └─────────┬─────────┘              │            │
│                                 │                        │            │
│                        Position closed (SL/TP/           │            │
│                        emergency/manual/time)            │            │
│                                 ▼                        │            │
│                       ┌───────────────────┐              │            │
│                       │ CLOSED            │              │            │
│                       │ position.state    │              │            │
│                       │ = 'CLOSED'        │              │            │
│                       │ trades row        │              │            │
│                       │ = IMMUTABLE       │              │            │
│                       └─────────┬─────────┘              │            │
│                                 │                        │            │
│                        Learning Domain reads             │            │
│                        closed trade → analyze            │            │
│                        → distill rules                   │            │
│                                 ▼                        │            │
│                       ┌───────────────────┐              │            │
│                       │ LEARNED           │              │            │
│                       │ trade_insights    │              │            │
│                       │ pattern_stats     │              │            │
│                       │ distilled_rules   │              │            │
│                       └───────────────────┘              │            │
│                                                           │            │
│  If cancel_streak >= 3:                                   │            │
│  ┌─────────────────────────────────────────────┐         │            │
│  │ COOLDOWN → skip symbol for 2 hours          │         │            │
│  │ Next prediction for this symbol must pass   │◄────────┘            │
│  │ Tier 0.5 learning check against rules       │                     │
│  └─────────────────────────────────────────────┘                     │
└──────────────────────────────────────────────────────────────────────┘
```

---

## State Definitions

### Prediction States

| State | Meaning | Trigger |
|-------|---------|---------|
| `PENDING` | Waiting for entry check | Created by ScannerWorker/Decision Domain |
| `FILLED` | Order placed, position created | EntryWorker successfully placed order |
| `CANCELLED` | Skipped by entry cascade | Failed any tier in 5-Tier cascade |
| `EXPIRED` | Entry window passed | `expires_at < NOW()` while still PENDING |

### Position States

| State | Meaning | Trigger |
|-------|---------|---------|
| `NEW` | Just created from filled order | EntryWorker → position INSERT |
| `HOLD` | Normal monitoring, no action needed | State machine: PnL in safe range |
| `PROFIT_ZONE` | In profit, watching for trail | State machine: PnL > 2% |
| `TRAIL_ACTIVE` | SL being trailed | State machine: PnL 2-5% + drawdown 30-50% |
| `LOCK_BE` | Breakeven locked | State machine: PnL > 5% + time > 30min |
| `SCALE_OUT` | Partial close executed | State machine: PnL > 10% + DD < 20% |
| `TIGHTEN_SL` | SL tightened (time-based) | State machine: -3% → 0% + time > 2h |
| `EMERGENCY_CLOSE` | Force close triggered | State machine: PnL < -3% |
| `RECOVERED` | Recovered from exchange | ReconcileWorker: found on exchange, not in DB |
| `CLOSED` | Position fully closed | Trade completed (any exit reason) |

---

## Timeline: From AI to Trade

### Phase 1: Prediction Creation (ScannerWorker)

```
1. ScannerWorker fetches market data
2. MarketDirectionDetector → BULLISH/BEARISH/NEUTRAL
3. batchLeadAnalyze() → LONG/SHORT/SKIP per symbol
4. For each non-SKIP:
   INSERT INTO predictions (
     user_id, exchange, symbol, direction,
     confidence, reasoning, entry_zone_low, entry_zone_high,
     stop_loss, take_profit, expires_at,
     status = 'PENDING'
   )
```

**Evidence stored:**
- `predictions.reasoning` — Decision Domain explanation
- `predictions.confidence` — Confidence score
- `predictions.entry_zone_low/high` — Price range for entry
- `predictions.stop_loss` — Suggested SL
- `predictions.take_profit` — Suggested TP
- `predictions.expires_at` — Time window for entry

### Phase 2: Entry Check (EntryWorker)

```
1. Fetch PENDING predictions:
   WHERE status = 'PENDING' AND expires_at > NOW()

2. Run 5-Tier Cascade:
   Tier 0: Market Trend Filter (Fear & Greed, BTC 4h, MFR)
   Tier 0.5: Learning Context (distilled rules match)
   Tier 1: Technical Entry (gate score, S/R, RSI, volume)
   Tier 2: Risk Filter (min volume, ATR, cooldown, max positions)
   Tier 3: Thesis Validation (TTL, entry zone, direction)

3. If ALL pass → ORDER_PLACING
   If ANY fail → CANCELLED
```

**Evidence stored for SKIP:**
```sql
UPDATE predictions SET status = 'CANCELLED' WHERE id = :id;

INSERT INTO audit_logs (
  user_id, action, entity_type, entity_id,
  old_value, new_value, source
) VALUES (
  :user_id, 'cancel', 'prediction', :id,
  'PENDING', 'CANCELLED',
  'entry_worker:tier_2'  -- Which tier caused skip
);

-- Increment cancel streak
UPDATE symbol_cooldowns
SET cancel_streak = cancel_streak + 1,
    updated_at = NOW()
WHERE exchange = :exchange AND symbol = :symbol;

-- If streak >= 3 → cooldown
UPDATE symbol_cooldowns
SET cooldown_until = NOW() + INTERVAL '2 hours'
WHERE cancel_streak >= 3
  AND exchange = :exchange AND symbol = :symbol;
```

### Phase 3: Order Placement (EntryWorker)

```
1. ConnectionManager.getAdapter(userId, exchange)
2. Pre-flight: balance, leverage, symbol, min size
3. Place market order
4. Wait for fill response
5. If FILLED:
   a. UPDATE predictions SET status = 'FILLED'
   b. INSERT positions (state = 'NEW')
   c. INSERT position_state_log (NULL → NEW)
   d. INSERT audit_logs (entry)
   e. Send Telegram notification
```

**Evidence stored:**
- All entry context saved to trades columns (see entry-flow.md)
- Position created with full details

### Phase 4: Position Monitoring (PositionWorker)

```
Each cycle:
  1. Fetch current price
  2. Calculate PnL
  3. Update peak/drawdown
  4. Run state machine → new state?
  5. If state changed:
     a. INSERT position_state_log
     b. UPDATE positions.state
     c. If SL changed → UPDATE positions.stop_loss
     d. INSERT trade_details (action)
     e. Send notification (if configured)
  6. If closed:
     a. INSERT trades (immutable record)
     b. UPDATE positions.state = 'CLOSED'
     c. INSERT position_state_log (→ CLOSED)
     d. INSERT audit_logs (exit)
     e. UPDATE symbol_profiles
     f. Trigger Learning Domain
```

### Phase 5: Trade Closed → Learning

```
1. LearningEngine reads closed trade from trades table
2. analyzeClosedTrade():
   - Check win/loss
   - Check exit reason
   - Check market context at entry
   - Identify pattern
3. Update pattern_stats:
   - Win rate for this pattern
   - Avg PnL for this pattern
   - Symbol-specific stats
4. Distill rules (if pattern significant):
   - INSERT/UPDATE distilled_rules
   - conditions JSONB for Tier 0.5 matching
5. Next cycle: Tier 0.5 uses new rules
```

---

## Edge Cases

### Prediction Expires Before Entry

```
Condition: status = 'PENDING' AND expires_at < NOW()
Action:
  UPDATE predictions SET status = 'EXPIRED' WHERE ...
  (no cooldown increment — expiration is not a failure)
```

### Exchange Downtime During Entry

```
Condition: exchange_health.status = 'down'
Action:
  SKIP all predictions for this exchange
  UPDATE predictions SET status = 'CANCELLED'
  WHERE exchange = :down_exchange
  audit_log source: 'entry_worker:exchange_down'
  (no cooldown increment — external factor)
```

### Position Stale (No Price Update)

```
Condition: positions.updated_at < NOW() - INTERVAL '30 minutes'
           AND state NOT IN ('CLOSED', 'EMERGENCY_CLOSE')
Action:
  Trigger reconcile (see reconciliation.md)
  Check exchange for actual position status
  If closed on exchange → force close in DB
  If still open on exchange → continue monitoring
```

### Scale Out → Remaining Position

```
After scale out (50% closed):
  UPDATE positions SET size = size * 0.5
  Position continues with remaining 50%
  State transitions continue on remaining position
  trade_details logs: action_type = 'SCALE_OUT'

When remaining position closes:
  INSERT trades (with remaining size)
  Total trade PnL = scale_out_pnl + remaining_pnl
```

---

## Database Tables — Full Lifecycle

| Phase | Tables | Operations |
|-------|--------|------------|
| **Prediction** | `predictions` | INSERT (PENDING), UPDATE (FILLED/CANCELLED/EXPIRED) |
| **Entry** | `audit_logs`, `symbol_cooldowns` | INSERT, UPDATE |
| **Position** | `positions` | INSERT (NEW), UPDATE (state changes) |
| **Monitoring** | `position_state_log`, `trade_details` | INSERT (append only) |
| **Closure** | `trades`, `audit_logs` | INSERT (immutable) |
| **Learning** | `trade_insights`, `pattern_stats`, `distilled_rules`, `symbol_profiles` | INSERT, UPDATE |
| **Reconcile** | `positions`, `audit_logs`, `trades` | INSERT, UPDATE (recover/force close) |

---

## Files

- `backend/src/workers/scannerWorker.ts` — Prediction creation
- `backend/src/workers/entryWorker.ts` — 5-Tier cascade, order placement
- `backend/src/workers/positionWorker.ts` — Position monitoring, state machine
- `backend/src/workers/reconcileWorker.ts` — DB vs exchange reconcile (TODO)
- `backend/src/evolution/learningEngine.ts` — Post-trade analysis
- `backend/src/exchange/connectionManager.ts` — API key management

---

## Used By

- **EntryFlow** — Receives predictions, produces positions
- **PositionFlow** — Receives positions, produces trades
- **Reconciliation** — Validates lifecycle integrity
- **Learning Domain** — Consumes closed trades, produces rules
- **SOC Monitor** — Tracks lifecycle health, alerts on stuck states
