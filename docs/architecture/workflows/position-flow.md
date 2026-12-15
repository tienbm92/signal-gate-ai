# Position Management Workflow — Chi Tiết Từ Entry Đến Exit

> **Question:** "Position này trải qua những gì từ lúc vào đến lúc ra? Lưu gì để debug sau?"
> **Scope:** Position NEW → State Machine → SL/TP/Close → Trade Closed → Learning

---

## Core Principle

**MỌI thứ xảy ra với position PHẢI được lưu lại.** Không chỉ "vào giá nào, ra giá nào" — mà còn:
- Market context lúc entry (MFR, direction, RSI, volume)
- Từng state transition (khi nào, tại sao, PnL lúc đó là bao nhiêu)
- Từng lần điều chỉnh SL (cũ → mới, lý do)
- Từng lần scale out (bao nhiêu, giá nào, còn lại bao nhiêu)
- Peak PnL đạt được lúc nào
- Drawdown từ peak bao nhiêu
- Lý do cuối cùng đóng lệnh

→ **Mục tiêu:** Mở trade history lên, query 1 row, biết CHÍNH XÁC tại sao trade đó thắng/thua.

---

## 1. POSITION CREATED (Entry → NEW)

```
Trigger: EntryWorker place order thành công
```

### Data Lưu

| Data | Table | Column | Source |
|------|-------|--------|--------|
| Position ID | positions | id | UUID generate |
| User ID | positions | user_id | From prediction |
| Exchange | positions | exchange | From prediction |
| Symbol | positions | symbol | From prediction |
| Side | positions | side | LONG/SHORT |
| Size | positions | size | From order fill |
| Entry Price | positions | entry_price | From order fill |
| Leverage | positions | leverage | From user_exchanges |
| Initial SL | positions | stop_loss | From Entry Tier 3 invalidation |
| Initial TP | positions | take_profit | From Entry Tier 3 target |
| State | positions | state | 'NEW' |
| Peak Price | positions | peak_price | = entry_price |
| Exchange Order ID | positions | exchange_position_id | From exchange response |
| Prediction ID | positions | prediction_id | FK to prediction |

### Evidence Lưu (cho analysis sau)

| Evidence | Table | Column | Source |
|----------|-------|--------|--------|
| MFR Score | trades | mfr_score_at_entry | From Market Domain lúc entry |
| MFR Label | trades | mfr_label_at_entry | LOW/MODERATE/ELEVATED/HIGH |
| Market Direction | trades | market_direction_at_entry | BULLISH/BEARISH/NEUTRAL |
| RSI at Entry | trades | rsi_at_entry | RSI value lúc entry |
| Volume Ratio | trades | volume_ratio_at_entry | Volume / average volume |
| Signal Type | trades | signal_type_at_entry | OVERSOLID/OVERBOUGHT/VOLUME_SPIKE/BREAKOUT/NONE |
| Gate Score | trades | gate_score_at_entry | L3 gate score × 10 |
| Funding Rate | trades | funding_rate_at_entry | From exchange lúc entry |
| Prediction Confidence | predictions | confidence | From Decision Domain |
| Prediction Reasoning | predictions | reasoning | Decision Domain explanation |
| Entry Zone | predictions | entry_zone_low/high | Từ Prediction |
| Expected Entry Price | trades | expected_entry_price | Entry zone midpoint |
| Fill Latency | positions | fill_latency_ms | Order placement → fill time |
| Slippage % | positions | slippage_pct | (actual - expected) / expected |

### State Transition Log

```sql
INSERT INTO position_state_log (
  position_id, user_id, from_state, to_state,
  trigger_reason, pnl_at_transition, stop_loss_at_transition
) VALUES (
  :position_id, :user_id, NULL, 'NEW',
  'Order filled on {exchange}', 0, :stop_loss
);
```

### Notification

```
🟢 Entry: {symbol} {side}
   Exchange: {exchange}
   Size: {size} | Price: {price}
   SL: {stop_loss} | TP: {take_profit}
   Leverage: {leverage}x
   MFR: {mfr_label} ({mfr_score})
   Direction: {market_direction}
   Signal: {signal_type} (RSI: {rsi})
   Reason: {prediction_reasoning}
```

---

## 2. POSITION MONITORING (Mỗi Cycle)

```
Trigger: PositionWorkerV3 runCycle()
Frequency: Mỗi cycle (5-15 phút tùy số positions)
```

### Flow

```
For each open position (WHERE state != 'CLOSED' AND state != 'EMERGENCY_CLOSE'):

  1. Fetch current price from exchange (via ConnectionManager)
  2. Calculate current PnL %
  3. Update unrealized_pnl_pct
  4. Check peak: if currentPnl > peakPnl → update peak_price, peak_pnl_pct
  5. Calculate drawdown_from_peak
  6. Update time_in_position_min
  7. [Score Re-Evaluation] Re-evaluate gate score via positionScoreReEvaluator
  8. [Resolve Thresholds] Load score-driven thresholds via exitThresholdResolver
  9. Run State Machine → determine action
  10. Delegate exit decision to exitManagerV3
  11. Execute action (if any) via slGuardianV3
  12. Update DB
```

### Score-Driven Exit Thresholds (Step 7-8)

```
Before running state machine, exitThresholdResolver maps gate score → dynamic thresholds:

Input: gateScore (from position or re-evaluated)
Output: {
  emergencySlPct,        // -4% to -8% (score-driven)
  drawdownExitPct,       // 3% to 8% (score-driven)
  positionAgeGuardMin,   // 5 to 15 min grace
  lockBeMinPct,          // 3% to 7%
  lockBeMinTimeMin,      // 20 to 45 min
  scaleOutMinPct,        // 8% to 12%
  scaleOutMinTimeMin,    // 30 to 90 min
  scaleOutClosePct,      // 30% to 50% (trust-based inversion)
  staleTimeStopHours,    // 1 to 3 hours
  tightenSlTimeMin       // 1 to 4 hours
}

ALL subsequent decisions use these dynamic values — NO hardcoded thresholds.
```

### PnL Calculation

```typescript
// LONG
pnlPct = (currentPrice - entryPrice) / entryPrice * 100 * leverage

// SHORT
pnlPct = (entryPrice - currentPrice) / entryPrice * 100 * leverage

// Unrealized PnL in USDT
unrealizedPnlUsdt = pnlPct / 100 * size * entryPrice
```

### Exit Reason Classification (updated)

```
TIME_EXPIRED:
  Trigger: elapsed > calculateTimeStop(timeframeHours, winRate7d, confidence, isContra, trendBias, side)
  Evidence: duration_minutes > timeStop limit, trendBias was against → factor ×0.7
  Action: close position, log reason = "Time-based exit: held {elapsed}min > {timeStop}min limit"

RECOVERY_CLOSE:
  Trigger: distanceToSL < recovery_mode_distance_pct (default 1.5%) AND recovery mode active
  Evidence: SL order existed but price approached SL zone, recovery mode multiplier ×0.7 applied
  Action: emergency close to prevent SL hit, log reason = "Recovery close: {distanceToSL}% from SL"
```

### Exit Manager V3 — Central Exit Decision

```
exitManagerV3.ts handles ALL exit decisions and dedup:

1. Receives state machine decision + score-driven thresholds
2. Applies exit lock (5-min dedup per reason)
3. Score-based scale-out close %: trust-based inversion
   - Score 7-10: close 30% (keep 70% running — high trust)
   - Score 5-6.9: close 40%
   - Score <5: close 50% (less trust, lock in more)
4. Delegates execution to slGuardianV3
5. Logs exit to audit + trade_details
```

### State Machine Decision

```
Input: { pnlPct, peakPnlPct, drawdownFromPeak, timeInPosition, slDistance }
        + score-driven thresholds from exitThresholdResolver
Output: { state, action, newStopLoss? }

Decision Matrix:
┌──────────────┬──────────┬────────┬──────────┬────────────────────┐
│ PnL Zone     │ Drawdown │ Time   │ SL Dist  │ → State + Action   │
├──────────────┼──────────┼────────┼──────────┼────────────────────┤
│ < emergency  │ any      │ >guard │ any      │ EMERGENCY_CLOSE    │
│ < 0%         │ any      │ >2h    │ any      │ TIGHTEN_SL         │
│ 0% → 2%      │ >50%     │ any    │ <1%      │ BREAKEVEN          │
│ 2% → 5%      │ >drawdown│ any    │ any      │ TRAIL_ACTIVE       │
│ 2% → 5%      │ <drawdown│ any   │ any      │ HOLD               │
│ > lockBe     │ any      │ >lockBe│ any      │ LOCK_BE            │
│ > scaleOut   │ <20%     │ >scale │ >2%      │ SCALE_OUT (30-50%) │
└──────────────┴──────────┴────────┴──────────┴────────────────────┘

All thresholds are SCORE-DRIVEN from exitThresholdResolver.
```

### ⚠️ Exit Lock + Dedup — BẮT BUỘC

**Vấn đề:** Cùng một exit reason (SCALE_OUT, DRAWDOWN_EXIT) có thể trigger liên tục cho cùng position qua nhiều cycles — tạo ra exit loop (12-17 lần cho cùng position).

**Rule:**

```
Exit Lock Mechanism (in exitManagerV3.ts):
  Sau khi position được execute 1 exit action:
    1. Lưu last_exit_reason + last_exit_at (trong memory hoặc DB)
    2. Trước khi execute exit action mới:
       elapsed = now - last_exit_at
       if elapsed < 5 minutes AND exit_reason == last_exit_reason:
         → SKIP (exit lock active)
         → Log: "Exit lock: {reason} for {symbol} — last fired {elapsed}m ago"

    3. Nếu exit_reason KHÁC với last_exit_reason → ALLOW (new reason)

Position Size Check:
  Sau mỗi SCALE_OUT:
    remaining_size = position.size - closed_size
    If remaining_size <= 0.0001 (effectively zero):
      → MUST transition to CLOSED ngay
      → Log: "Position fully exited: {symbol} {side} — closing"
      → KHÔNG để position ở state active với size = 0
```

### Pre-SL Protection Checks (Mỗi cycle — trước decision matrix)

```
For each open position:

  1. [SIZE CHECK] If remaining_size <= 0.0001 → CLOSE ngay, skip rest
  2. [EXIT LOCK] Check last_exit_reason + last_exit_at → skip if locked
  3. [SL CHECK] Verify SL order exists on exchange
     → If missing: recreate via slGuardianV3.calculateMtfChandelierStop()

  4. [THESIS CHECK] Run ThesisValidator
     → If weakening: log warning, alert Discord (recovered positions: synthetic thesis)

  5. [TIME CHECK] Calculate timeStop = calculateTimeStop(...)
     → If elapsed > timeStop: mark TIME_EXPIRED, close position

  6. [RECOVERY CHECK] distanceToSL = |currentPrice - SL| / SL
     → If distanceToSL < 1.5%: activate recovery mode
       → tighten SL multiplier ×0.7
       → increase monitoring frequency
       → prepare emergency close

  7. [SCALE-OUT CHECK] If position was scaled out
     → Recalculate SL via MTF Chandelier (NOT hardcoded)

  8. [CIRCUIT BREAKER] Count entries in last hour
     → If >= max_per_hour: pause new entries
```

---

## 3. STATE TRANSITIONS — Lưu Chi Tiết

**MỖI lần state thay đổi → PHẢI log vào `position_state_log`.**

### Fields Ghi Lại

| Field | Ý Nghĩa | Ví dụ |
|-------|---------|-------|
| `from_state` | State trước | `'HOLD'` |
| `to_state` | State sau | `'PROFIT_ZONE'` |
| `trigger_reason` | Tại sao transition | `'PnL reached +2.5%'` |
| `pnl_at_transition` | PnL % tại thời điểm | `2.5` |
| `stop_loss_at_transition` | SL price tại thời điểm | `64000` |
| `created_at` | Thời điểm transition | `'2026-05-01T10:15:00Z'` |

### Transition Scenarios

#### Scenario A: HOLD → PROFIT_ZONE

```
Trigger: PnL crosses +2%
Log:
  from_state: 'HOLD'
  to_state: 'PROFIT_ZONE'
  trigger_reason: 'PnL reached +2.1%'
  pnl_at_transition: 2.1
  stop_loss_at_transition: 64000 (unchanged)
```

#### Scenario B: PROFIT_ZONE → TRAIL_ACTIVE

```
Trigger: PnL 2-5% + drawdown from peak crosses score-driven drawdownExitPct
Action: Calculate MTF Chandelier SL via slGuardianV3
Log:
  from_state: 'PROFIT_ZONE'
  to_state: 'TRAIL_ACTIVE'
  trigger_reason: 'PnL 3.5%, DD 35% from peak — trail via Chandelier'
  pnl_at_transition: 3.5
  stop_loss_at_transition: 64200 (new Chandelier SL)

Also: UPDATE positions.stop_loss = 64200
Also: INSERT audit_log (action='sl_adjust', old_value={sl:64000}, new_value={sl:64200})
Also: INSERT trade_details (action_type='TRAIL_SL', action_detail={old_sl:64000, new_sl:64200, atr_used:150, chandelier_price:64200})
```

#### Scenario C: LOCK_BE (Breakeven)

```
Trigger: PnL > lockBeMinPct (score-driven) AND time > lockBeMinTimeMin
Action: Move SL to entry + fee
Log:
  from_state: 'TRAIL_ACTIVE'
  to_state: 'LOCK_BE'
  trigger_reason: 'PnL 5.8%, >30min — lock breakeven'
  pnl_at_transition: 5.8
  stop_loss_at_transition: 65065 (entry 65000 + fee 65)

Also: UPDATE positions.stop_loss = 65065, positions.breakeven_set = true
Also: INSERT audit_log (action='sl_adjust')
Also: INSERT trade_details (action_type='BREAKEVEN')
Also: Send notification: "🔒 Breakeven locked: BTCUSDT SL moved to entry"
```

#### Scenario D: SCALE_OUT (Trust-Based Inversion)

```
Trigger: PnL > scaleOutMinPct (score-driven) + DD < 20% + time > scaleOutMinTimeMin
Action: Close score-driven % via exitManagerV3 (trust-based inversion)
Log:
  from_state: 'LOCK_BE'
  to_state: 'SCALE_OUT'
  trigger_reason: 'PnL 12.3%, DD 15%, >1h — scale out 30% (score 8.2 = high trust)'
  pnl_at_transition: 12.3
  stop_loss_at_transition: 65065

Also: exitManagerV3 determines close %: 30% (high score) vs 50% (low score)
Also: Call exchange: closePosition(symbol, size * 0.3)
Also: UPDATE positions.size = size * 0.7
Also: INSERT trade_details (action_type='SCALE_OUT', action_detail={closed_pct:30, closed_size:0.03, remaining_size:0.07, pnl_usdt:40})
Also: Realized PnL for closed portion → save to trade_details
Also: Send notification: "📊 Scale out 30%: BTCUSDT at $65,800 (+$40)"
```

#### Scenario E: EMERGENCY_CLOSE

```
Trigger: PnL < emergencySlPct (score-driven) AND age > positionAgeGuardMin
Action: Force close entire position
Log:
  from_state: 'HOLD' (hoặc state hiện tại)
  to_state: 'EMERGENCY_CLOSE'
  trigger_reason: 'PnL -3.2% — emergency close'
  pnl_at_transition: -3.2
  stop_loss_at_transition: 64000 (SL price trước khi hit)

Also: Call exchange: closePosition(symbol, full_size)
Also: Transition to CLOSED state → create trade record
Also: INSERT audit_log (action='emergency_close')
Also: Send notification: "🚨 Emergency close: BTCUSDT at -3.2% (-$20)"
```

---

## 4. SL ADJUSTMENT — Chi Tiết

### MTF Chandelier Calculation (via slGuardianV3.ts)

```typescript
// Fetch ATR from 3 timeframes
const atr15m = calculateATR(klines_15m, 14);
const atr1h  = calculateATR(klines_1h, 14);
const atr4h  = calculateATR(klines_4h, 14);

// Use tightest (most protective) ATR
const effectiveATR = Math.min(atr15m, atr1h, atr4h);

// Calculate Chandelier level
if (side === 'LONG') {
  const highestHigh = max(high_since_entry);
  newSL = highestHigh - effectiveATR * chandelier_multiplier;
} else {
  const lowestLow = min(low_since_entry);
  newSL = lowestLow + effectiveATR * chandelier_multiplier;
}

// Only move SL if improvement > threshold
if (side === 'LONG' && newSL > currentSL + trail_min_move_pct * entryPrice) {
  // Move SL up
}
// For SHORT: newSL < currentSL - threshold
```

### SL Adjustment Log

MỖI lần SL thay đổi → lưu vào `trade_details`:

```sql
INSERT INTO trade_details (
  trade_id,  -- Will be set when trade closes (FK to trades)
  action_type,
  action_detail,
  executed_at
) VALUES (
  NULL,  -- Temporary NULL, update when trade closes
  'TRAIL_SL',
  '{
    "old_sl": 64000,
    "new_sl": 64200,
    "atr_used": 150,
    "atr_timeframe": "1h",
    "chandelier_price": 64200,
    "highest_high": 65500,
    "multiplier": 2.5,
    "reason": "Trail via MTF Chandelier"
  }',
  NOW()
);
```

**Note:** `trade_id` sẽ được update sau khi trade đóng. Trong lúc position đang mở, lưu SL adjustments vào `position_state_log` hoặc temp storage, sau đó batch update khi trade closes.

---

## 5. POSITION CLOSED — Lưu Trade Record

```
Trigger: Position đóng (SL hit, TP hit, emergency, manual, scale out 100%)
```

### Trade Record (IMMUTABLE — không update sau khi tạo)

```sql
INSERT INTO trades (
  id, user_id, exchange, position_id, prediction_id, symbol, side,
  entry_price, expected_entry_price, exit_price, sl_price, final_sl_price, take_profit,
  size, closed_size, leverage,
  pnl_usdt, pnl_pct, raw_pnl_pct,
  entry_fee_usdt, exit_fee_usdt, total_funding_usdt, total_fees_usdt, net_pnl_usdt,
  exit_reason, is_partial, parent_trade_id, scale_out_count, scale_out_total_pnl_usdt,
  duration_minutes,
  peak_pnl_pct, max_drawdown_pct,
  gate_score_at_entry, funding_rate_at_entry,
  mfr_score_at_entry, mfr_label_at_entry,
  market_direction_at_entry,
  volume_ratio_at_entry, rsi_at_entry, signal_type_at_entry,
  slippage_usdt, fill_latency_ms,
  created_at, closed_at
) VALUES (
  :uuid, :user_id, :exchange, :position_id, :prediction_id, :symbol, :side,
  :entry_price, :expected_entry_price, :exit_price, :final_sl_price, :final_sl_price, :take_profit,
  :size, :closed_size, :leverage,
  :pnl_usdt, :pnl_pct, :raw_pnl_pct,
  :entry_fee, :exit_fee, :total_funding, :total_fees, :net_pnl,
  :exit_reason, false, NULL, :scale_out_count, :scale_out_total_pnl,
  :duration_minutes,
  :peak_pnl_pct, :max_drawdown_pct,
  :gate_score, :funding_rate,
  :mfr_score, :mfr_label,
  :market_direction,
  :volume_ratio, :rsi, :signal_type,
  :slippage, :fill_latency,
  :created_at, NOW()
);
```

### Exit Reason Classification

| Exit Reason | Trigger | Evidence |
|-------------|---------|----------|
| `STOP_LOSS` | SL price hit | `sl_price`, `exit_price ≈ sl_price` |
| `TAKE_PROFIT` | TP price hit | `take_profit`, `exit_price ≈ tp_price` |
| `EMERGENCY_CLOSE` | PnL < emergencySlPct (score-driven) | `pnl_pct < emergencySlPct`, `state = EMERGENCY_CLOSE` |
| `TRAILING_STOP` | Trailing SL hit | `exit_reason = STOP_LOSS` + `state was TRAIL_ACTIVE` |
| `SCALE_OUT` | Partial close (score-driven %) | `close_size < full_size`, PnL > scaleOutMinPct |
| `TIME_EXPIRED` | Time-based exit triggered | `duration > calculateTimeStop()`, `state = CLOSED` |
| `RECOVERY_CLOSE` | Recovery mode → emergency close | `distanceToSL < threshold`, `recoveryMode = true` |
| `MANUAL` | User command | `source = 'telegram'` hoặc `'api'` |

### Post-Close Actions

```sql
-- 1. Update position status
UPDATE positions SET state = 'CLOSED', updated_at = NOW() WHERE id = :position_id;

-- 2. Update remaining state transitions → set trade_id
UPDATE trade_details SET trade_id = :trade_id WHERE position_id = :position_id AND trade_id IS NULL;

-- 3. Log final state transition
INSERT INTO position_state_log (
  position_id, user_id, from_state, to_state,
  trigger_reason, pnl_at_transition, stop_loss_at_transition
) VALUES (
  :position_id, :user_id, :last_state, 'CLOSED',
  :exit_reason, :final_pnl, :final_sl
);

-- 4. Audit log
INSERT INTO audit_logs (
  id, user_id, action, entity_type, entity_id,
  old_value, new_value, source, created_at
) VALUES (
  :uuid, :user_id, 'exit', 'trade', :trade_id,
  :position_json, :trade_json, 'system', NOW()
);

-- 5. Update symbol profile
UPDATE symbol_profiles
SET total_trades = total_trades + 1,
    total_wins = total_wins + CASE WHEN :pnl_usdt > 0 THEN 1 ELSE 0 END,
    total_losses = total_losses + CASE WHEN :pnl_usdt <= 0 THEN 1 ELSE 0 END,
    total_pnl_usdt = total_pnl_usdt + :pnl_usdt,
    last_trade_at = NOW()
WHERE user_id = :user_id AND exchange = :exchange AND symbol = :symbol;

-- 6. Reset symbol cooldown (successful trade)
UPDATE symbol_cooldowns
SET cancel_streak = 0, cooldown_until = NULL
WHERE exchange = :exchange AND symbol = :symbol;

-- 7. Trigger Learning Domain
→ Learning Domain reads closed trade → analyzeClosedTrade() → update pattern_stats → distill rules
```

---

## 6. EVIDENCE STORE — Đầy Đủ Cho Analysis

### Evidence Lưu Tại Entry (1 lần)

| Evidence | Column | Dùng Cho |
|----------|--------|----------|
| MFR Score | `trades.mfr_score_at_entry` | L7 mfr_reject_win pattern |
| MFR Label | `trades.mfr_label_at_entry` | L7 regime_mismatch pattern |
| Market Direction | `trades.market_direction_at_entry` | L7 counter_trend_win pattern |
| RSI | `trades.rsi_at_entry` | Analysis, learning context |
| Volume Ratio | `trades.volume_ratio_at_entry` | L7 volume_confirm_win pattern |
| Signal Type | `trades.signal_type_at_entry` | Analysis, pattern matching |
| SL Price | `trades.sl_price` | L7 sl_proximity_fail pattern |
| Entry Zone | `predictions.entry_zone_low/high` | Thesis validation |
| Gate Score | (embed in trade_details) | Entry quality analysis |

### Evidence Tích Lũy Trong Position (nhiều lần)

| Evidence | Table | Cách Lưu |
|----------|-------|----------|
| Peak PnL | `positions.peak_pnl_pct` | Update mỗi cycle |
| Peak Price | `positions.peak_price` | Update mỗi cycle |
| Max Drawdown | `positions.drawdown_from_peak` | Update mỗi cycle |
| State History | `position_state_log` | Append mỗi transition |
| SL Adjustments | `trade_details` (TRAIL_SL, BREAKEVEN) | Append mỗi adjustment |
| Scale Outs | `trade_details` (SCALE_OUT) | Append mỗi partial close |

### Evidence Tại Exit (1 lần)

| Evidence | Column | Dùng Cho |
|----------|--------|----------|
| Exit Price | `trades.exit_price` | PnL calculation |
| Final SL Price | `trades.final_sl_price` | Phân biệt entry SL vs trailed SL |
| Take Profit | `trades.take_profit` | TP proximity analysis |
| Exit Reason | `trades.exit_reason` | Analysis (SL hit vs TP hit) |
| Duration | `trades.duration_minutes` | Hold time analysis |
| Gross PnL | `trades.pnl_usdt`, `trades.pnl_pct` | Performance tracking |
| Net PnL | `trades.net_pnl_usdt` | Real profit (after fees) |
| Entry Fee | `trades.entry_fee_usdt` | Fee analysis |
| Exit Fee | `trades.exit_fee_usdt` | Fee analysis |
| Total Funding | `trades.total_funding_usdt` | Funding impact analysis |
| Total Fees | `trades.total_fees_usdt` | Total cost of trade |
| Peak vs Final | `trades.peak_pnl_pct` vs `trades.pnl_pct` | "Could have been more" analysis |
| Max Drawdown | `trades.max_drawdown_pct` | Risk analysis |
| Gate Score | `trades.gate_score_at_entry` | Entry quality analysis |
| Funding Rate | `trades.funding_rate_at_entry` | L1 evidence context |
| Slippage | `trades.slippage_usdt` | Execution quality |
| Fill Latency | `trades.fill_latency_ms` | Execution speed |
| Scale Out Info | `trades.scale_out_count`, `trades.scale_out_total_pnl_usdt` | Partial close impact |
| Is Partial | `trades.is_partial` | Distinguish partial vs final |

---

## 7. QUERY EXAMPLES — Debug Trade History

### "Tại sao trade này thua?"

```sql
SELECT
  t.symbol, t.side, t.exit_reason,
  t.pnl_pct, t.net_pnl_usdt, t.total_fees_usdt, t.total_funding_usdt,
  t.peak_pnl_pct, t.max_drawdown_pct,
  t.gate_score_at_entry, t.funding_rate_at_entry,
  t.mfr_label_at_entry, t.market_direction_at_entry,
  t.rsi_at_entry, t.signal_type_at_entry,
  t.slippage_usdt, t.fill_latency_ms,
  t.duration_minutes,
  t.sl_price, t.final_sl_price, t.entry_price, t.exit_price,
  t.scale_out_count, t.scale_out_total_pnl_usdt,
  -- State transition timeline
  json_agg(
    json_build_object(
      'from', psl.from_state,
      'to', psl.to_state,
      'reason', psl.trigger_reason,
      'price', psl.price_at_transition,
      'pnl', psl.pnl_at_transition,
      'pnl_usdt', psl.unrealized_pnl_usdt,
      'sl', psl.stop_loss_at_transition,
      'time', psl.created_at
      ORDER BY psl.created_at
    )
  ) AS state_timeline,
  -- SL adjustments
  json_agg(
    json_build_object(
      'action', td.action_type,
      'detail', td.action_detail,
      'time', td.executed_at
    )
    FILTER (WHERE td.action_type IN ('TRAIL_SL', 'BREAKEVEN', 'SCALE_OUT'))
  ) AS sl_adjustments
FROM trades t
JOIN position_state_log psl ON psl.position_id = t.position_id
LEFT JOIN trade_details td ON td.position_id = t.position_id
WHERE t.id = :trade_id AND t.is_partial = false
GROUP BY t.id;
```

**Output example:**
```json
{
  "symbol": "BTCUSDT",
  "side": "LONG",
  "exit_reason": "STOP_LOSS",
  "pnl_pct": -2.5,
  "net_pnl_usdt": -18.50,
  "total_fees_usdt": 3.25,
  "total_funding_usdt": -1.75,
  "peak_pnl_pct": 4.2,
  "max_drawdown_pct": 67,
  "gate_score_at_entry": 7.5,
  "funding_rate_at_entry": 0.0052,
  "mfr_label_at_entry": "MODERATE",
  "market_direction_at_entry": "BULLISH",
  "rsi_at_entry": 55,
  "signal_type_at_entry": "OVERSOLD",
  "slippage_usdt": 12.50,
  "fill_latency_ms": 340,
  "duration_minutes": 120,
  "sl_price": 64000,
  "final_sl_price": 65100,
  "scale_out_count": 1,
  "scale_out_total_pnl_usdt": 40.00,
  "state_timeline": [
    {"from": null, "to": "NEW", "reason": "Order filled", "price": 65000, "pnl": 0, "pnl_usdt": 0, "sl": 64000},
    {"from": "NEW", "to": "HOLD", "reason": "PnL +0.1%", "price": 65065, "pnl": 0.1, "pnl_usdt": 0.65, "sl": 64000},
    {"from": "HOLD", "to": "PROFIT_ZONE", "reason": "PnL +2.5%", "price": 66625, "pnl": 2.5, "pnl_usdt": 16.25, "sl": 64000},
    {"from": "PROFIT_ZONE", "to": "TRAIL_ACTIVE", "reason": "DD 35%", "price": 67200, "pnl": 3.5, "pnl_usdt": 22.75, "sl": 64200},
    {"from": "TRAIL_ACTIVE", "to": "CLOSED", "reason": "STOP_LOSS hit", "price": 65100, "pnl": -2.5, "pnl_usdt": -16.25, "sl": 65100}
  ],
  "sl_adjustments": [
    {"action": "TRAIL_SL", "detail": {"old_sl": 64000, "new_sl": 64200, "atr_used": 150, "highest_high": 65500, "multiplier": 2.5}},
    {"action": "TRAIL_SL", "detail": {"old_sl": 64200, "new_sl": 64500, "atr_used": 120, "highest_high": 66000, "multiplier": 2.5}},
    {"action": "SCALE_OUT", "detail": {"closed_size": 0.05, "closed_price": 65800, "pnl_usdt": 40, "net_pnl_usdt": 39.50}}
  ]
}
```

→ **Phân tích:** Trade này vào đúng (OVERSOLD + BULLISH, gate 7.5), đạt +4.2% peak nhưng DD 67% từ peak → trailing SL không đủ tight → hit trailed SL (65100) thay vì entry SL (64000). Net PnL = -$18.50 sau fees + funding. Scale out trước đó đã chốt +$40 → total trade vẫn có lãi. **Bài học:** Chandelier multiplier có thể cần giảm từ 2.5x → 2.0x cho symbol này. Scale out đúng timing — giữ phần còn lại quá lâu.

### "Pattern nào thua nhiều nhất?"

```sql
SELECT
  t.mfr_label_at_entry,
  t.market_direction_at_entry,
  t.signal_type_at_entry,
  COUNT(*) as trades,
  SUM(CASE WHEN t.pnl_usdt > 0 THEN 1 ELSE 0 END) as wins,
  ROUND(AVG(t.pnl_pct), 2) as avg_pnl,
  ROUND(AVG(t.peak_pnl_pct), 2) as avg_peak_pnl,
  ROUND(AVG(t.max_drawdown_pct), 2) as avg_drawdown
FROM trades t
WHERE t.user_id = :user_id
GROUP BY t.mfr_label_at_entry, t.market_direction_at_entry, t.signal_type_at_entry
ORDER BY avg_pnl ASC;
```

### "SL có được trail đúng không?"

```sql
SELECT
  p.symbol,
  t.exit_reason,
  t.pnl_pct,
  t.peak_pnl_pct,
  -- Số lần SL được điều chỉnh
  COUNT(td.id) FILTER (WHERE td.action_type = 'TRAIL_SL') as trail_count,
  -- SL di chuyển bao nhiêu từ entry đến exit
  MIN((td.action_detail->>'new_sl')::float) as min_sl,
  MAX((td.action_detail->>'new_sl')::float) as max_sl
FROM positions p
JOIN trades t ON t.position_id = p.id
LEFT JOIN trade_details td ON td.trade_id = t.id
WHERE p.user_id = :user_id
GROUP BY p.id, t.id;
```

---

## 8. MULTI-USER API KEY USAGE

### PositionWorkerV3 — Per-User API Calls

```
PositionWorkerV3 runCycle():
  1. Fetch open positions:
     SELECT p.*, e.api_key_encrypted, e.api_secret_encrypted, e.proxy_id
     FROM positions p
     JOIN user_exchanges e ON p.user_id = e.user_id AND p.exchange = e.exchange
     WHERE p.state NOT IN ('CLOSED', 'EMERGENCY_CLOSE')
       AND e.enabled = true

  2. Group by (user_id, exchange)

  3. For each (user_id, exchange) group:
     a. Check exchange_health — skip if 'down'
     b. ConnectionManager.getAdapter(userId, exchange)
        → Decrypt API keys for THIS user
        → Inject proxy for THIS user
     c. For each position in group:
        - Fetch current price (1 API call)
        - Re-evaluate gate score via positionScoreReEvaluator
        - Resolve thresholds via exitThresholdResolver
        - Run state machine (local computation)
        - If action requires API:
          → setStopLoss via slGuardianV3 (1 API call)
          → closePosition via exitManagerV3 (1 API call)
     d. Batch SL updates if possible (some exchanges support batch)

  4. Rate limit awareness:
     - Track API calls per exchange
     - If approaching limit → skip non-critical checks
     - Emergency calls (EMERGENCY_CLOSE) always execute
```

### API Call Budget Per Cycle

| Action | API Calls | Per Position |
|--------|-----------|--------------|
| Fetch current price | 1 | ✅ Always |
| Fetch ATR (3 timeframes) | 3 (cached from market_data_cache) | ✅ From cache |
| setStopLoss | 0-1 | Only if SL changed > threshold |
| closePosition | 0-1 | Only if exit triggered |

**Optimization:** Price + ATR lấy từ `market_data_cache` (fetch once per exchange, fan-out). Chỉ call API khi cần execute action (SL adjust, close).

---

## 9. DATABASE TABLES USED

| Table | Operation | Purpose |
|-------|-----------|---------|
| `positions` | READ, UPDATE | Current position state, PnL, SL |
| `position_state_log` | INSERT | Every state transition |
| `trades` | INSERT | Closed trade record (immutable) |
| `trade_details` | INSERT | SL adjustments, scale outs, entry/exit details |
| `predictions` | UPDATE | Set status = FILLED when position created |
| `audit_logs` | INSERT | Every significant action |
| `user_exchanges` | READ | Get API keys for exchange calls |
| `user_configs` | READ | Position management thresholds |
| `user_preferences` | READ | Notification settings |
| `exchange_health` | READ, UPDATE | Check + update exchange status |
| `market_data_cache` | READ | Current price, ATR (shared cache) |
| `symbol_profiles` | UPDATE | Update win/loss stats |
| `symbol_cooldowns` | UPDATE | Reset on successful trade |
| `balance_snapshots` | INSERT | Periodic balance tracking |
| `income_records` | INSERT | Funding fees, commissions |

---

## Files

- `backend/src/workers/positionWorkerV3.ts` — Position monitoring + state machine (V3)
- `backend/src/execution/slGuardianV3.ts` — MTF Chandelier, trailing, breakeven (V3)
- `backend/src/execution/exitManagerV3.ts` — Central exit orchestration + dedup + score-driven close %
- `backend/src/config/exitThresholdResolver.ts` — Score → dynamic threshold resolution
- `backend/src/position/positionScoreReEvaluator.ts` — Mid-position score re-evaluation
- `backend/src/exchange/connectionManager.ts` — API key per user
- `backend/src/domains/position/` — State machine, PnL calculator, drawdown tracker

---

## Used By

- **EntryWorker** — Creates positions that enter this workflow
- **Learning Domain** — Reads closed trades for pattern analysis
- **API Gateway** — Query position status, manual close
- **Telegram Bot** — Position alerts, manual commands
- **SOC Monitor** — Drawdown alerts, emergency detection
