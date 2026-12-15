# Entry Workflow — Từ Prediction đến Order trên Sàn

> **Question:** "Làm sao từ prediction变成 lệnh thực tế trên exchange?"
> **Scope:** Prediction PENDING → Cascade + Dynamic Adjustments → Order Placed → Position Created

---

## Flow Overview

```
┌──────────────────────────────────────────────────────────────────────┐
│                        ENTRY WORKFLOW                                 │
│                                                                       │
│  1. Fetch PENDING predictions from DB                                │
│     └─ WHERE user_id = ? AND status = 'PENDING' AND expires_at > now │
│                                                                       │
│  2. For each prediction:                                              │
│     ┌─────────────────────────────────────────────┐                  │
│     │  Tier 0: Market Trend Filter                │                  │
│     │  ├─ Fear & Greed < 15? → SKIP              │                  │
│     │  ├─ BTC 4h change < -5%? → SKIP            │                  │
│     │  └─ MFR = HIGH? → SKIP                     │                  │
│     └─────────────────┬───────────────────────────┘                  │
│                       ↓ PASS                                        │
│     ┌─────────────────────────────────────────────┐                  │
│     │  Tier 0.5: Learning Context                 │                  │
│     │  ├─ Load distilled rules from DB            │                  │
│     │  ├─ Match current setup against rules       │                  │
│     │  └─ Any "avoid" rule match (confidence>=0.6)→ SKIP             │
│     └─────────────────┬───────────────────────────┘                  │
│                       ↓ PASS                                        │
│     ┌─────────────────────────────────────────────┐                  │
│     │  Tier 1: Technical Entry                    │                  │
│     │  ├─ Gate score × 10 >= 50?                 │                  │
│     │  ├─ S/R proximity <= 15%?                  │                  │
│     │  ├─ RSI LONG>=50 / SHORT<=50?              │                  │
│     │  └─ Volume >= 1.0x?                        │                  │
│     │                                             │                  │
│     │  Dynamic Adjustments (applied to Tier 1):   │                  │
│     │  ├─ Performance tier scoreBoost             │                  │
│     │  ├─ Gate score threshold adjustment         │                  │
│     │  ├─ Symbol winrate boost (cooldown)         │                  │
│     │  └─ Time-based adjustment (21-23h VN)       │                  │
│     └─────────────────┬───────────────────────────┘                  │
│                       ↓ PASS                                        │
│     ┌─────────────────────────────────────────────┐                  │
│     │  Tier 2: Risk Filter                        │                  │
│     │  ├─ Min volume $1M?                        │                  │
│     │  ├─ ATR >= 1%?                             │                  │
│     │  ├─ < max concurrent positions?            │                  │
│     │  └─ Symbol not in cooldown?                │                  │
│     └─────────────────┬───────────────────────────┘                  │
│                       ↓ PASS                                        │
│     ┌─────────────────────────────────────────────┐                  │
│     │  Tier 2.5: Leverage Validation              │                  │
│     │  ├─ maxLev = exchange.markets[symbol].max   │                  │
│     │  ├─ safeLev = min(calcLev, maxLev)          │                  │
│     │  └─ safeLev >= 3x?                         │                  │
│     └─────────────────┬───────────────────────────┘                  │
│                       ↓ PASS                                        │
│     ┌─────────────────────────────────────────────┐                  │
│     │  Tier 3: Thesis Validation                  │                  │
│     │  ├─ TTL not expired?                        │                  │
│     │  ├─ Price in entry zone?                    │                  │
│     │  └─ Direction still valid?                  │                  │
│     └─────────────────┬───────────────────────────┘                  │
│                       ↓ PASS → OrderReady                           │
│                                                                       │
│  3. Place Order:                                                     │
│     ├─ ConnectionManager.getAdapter(userId, exchange)                │
│     ├─ Decrypt API key, inject proxy                                 │
│     ├─ Normalize OrderReady → exchange-specific format               │
│     ├─ Pre-flight: Check balance sufficient?                        │
│     ├─ placeOrder(OrderParams)                                       │
│     ├─ If success → Order filled                                    │
│     └─ If reject/fail → Handle error (retry/skip)                   │
│                                                                       │
│  4. Post-Order:                                                      │
│     ├─ UPDATE predictions SET status = 'FILLED'                     │
│     ├─ INSERT positions row (state = 'NEW')                         │
│     ├─ INSERT audit_log (action = 'entry')                          │
│     ├─ INSERT trade_details (action_type = 'ENTRY')                 │
│     ├─ Send Telegram notification (trade entry alert)               │
│     └─ Reset symbol cooldown (cancel_streak = 0)                    │
│                                                                       │
│  5. If SKIP (any tier failed):                                       │
│     ├─ UPDATE predictions SET status = 'CANCELLED'                  │
│     ├─ Increment symbol cancel_streak                               │
│     └─ If cancel_streak >= 3 → set cooldown_until = now + 2h        │
└──────────────────────────────────────────────────────────────────────┘
```

---

## Pre-Cycle Checks (before processing predictions)

runCycle() now runs these checks before processing any predictions:

```
runCycle():
  0. Daily Loss Guard — check today's cumulative PnL%
     ├─ PnL ≤ -8% → STOP TRADING (return, skip entire cycle)
     ├─ PnL ≤ -5% → WARNING (continue but log)
     └─ PnL > -5% → OK

  0.1 Performance Tier — query real-time stats from DB
      ├─ 24h rolling WR, 4h rolling WR
      ├─ Daily PnL%, consecutive loss count
      ├─ Match tier: excellent → critical
      ├─ blockEntry=true → STOP TRADING (return)
      └─ Otherwise → cache {scoreBoost, sizeMultiplier, leverageMultiplier}

  0.2 Cleanup expired predictions (expiresAt < now)
  0.3 Reconcile stuck PENDING predictions
  0.4 Cache market regime (per cycle)

  Then: process each prediction through tiers...
```

---

## OrderReady → Exchange Execution

### Step 1: Get Connection

```
Input: userId, exchange
Output: ExchangeAdapter instance

ConnectionManager.getAdapter(userId, exchange)
  → Check pool cache
  → If miss: DB query → decrypt API key → create adapter → cache
  → If exchange health = 'down' → throw Error
```

### Step 2: Pre-Flight Check

```
Input: OrderReady, ExchangeAdapter
Checks:
  ├─ Balance check: available_usdt >= order.size × order.entryPrice / leverage
  ├─ Symbol check: symbol exists on this exchange
  ├─ Min order size: order.size >= exchange.capabilities.minOrderSize
  └─ Leverage check: order.leverage <= maxLeverageForSymbol (xem Tier 2.5 bên dưới)

If any check fails → SKIP, log reason to audit_log
```

---

### Tier 2.5: Leverage Validation — BẮT BUỘC

**KHÔNG bao giờ đặt leverage mà không check exchange limits trước.** Mỗi symbol trên Binance có max leverage khác nhau (từ 1x đến 125x).

```
Input: symbol, calculatedLeverage (từ SL distance formula)

1. maxLeverage = exchange.markets[symbol].limits?.leverage?.max
   → Nếu không lấy được từ markets → query /fapi/v1/leverageBracket
   → Nếu vẫn fail → default maxLeverage = 20 (safe fallback)

2. safeLeverage = min(calculatedLeverage, maxLeverage)

3. minLeverage = 3x (hard minimum — dưới này không có edge)
   If safeLeverage < minLeverage → SKIP entry
     Reason: "No safe leverage available for {symbol} (max={maxLeverage}x, required >= {minLeverage}x)"

4. If safeLeverage != calculatedLeverage:
     Log warning: "Leverage capped for {symbol}: {calculatedLeverage}x → {safeLeverage}x (max allowed)"

5. Use safeLeverage for order placement
```

**Ví dụ:**
| Symbol | Calculated | Max on Binance | Result |
|--------|-----------|----------------|--------|
| BTCUSDT | 49x | 125x | ✅ Use 49x |
| BSBUSDT | 49x | 20x | ⚠️ Cap to 20x |
| MemecoinXYZ | 66x | 5x | ⚠️ Cap to 5x → still >= 3x → OK |
| LowLiqToken | 10x | 2x | ❌ SKIP (2x < 3x min) |

### Step 3: Place Order

```typescript
// Normalize OrderReady → exchange format
const orderParams: OrderParams = {
  symbol: order.symbol,
  side: order.side,              // 'BUY' (LONG) or 'SELL' (SHORT)
  type: 'MARKET',                // Entry uses market order
  size: order.size,
  stopLoss: order.stopLoss,
  takeProfit: order.takeProfit,
};

// Place order via adapter
const result = await adapter.placeOrder(orderParams);

// Result:
{
  orderId: 'binance_order_123',
  status: 'FILLED' | 'PARTIALLY_FILLED' | 'REJECTED',
  filledPrice: 65000,
  filledSize: 0.1,
  fee: 0.5,  // USDT
  timestamp: '2026-05-01T10:00:00Z'
}
```

### Step 4: Error Handling

| Error Type | Retry? | Action |
|------------|--------|--------|
| `RATE_LIMIT` | Yes (after wait) | Wait for `rate_limit_reset_at`, retry once |
| `NETWORK_ERROR` | Yes (3 attempts) | Retry with exponential backoff (1s, 2s, 4s) |
| `PROXY_ERROR` | Yes (failover) | Retry with different proxy |
| `INSUFFICIENT_BALANCE` | No | SKIP prediction, notify user |
| `INVALID_ORDER` | No | SKIP prediction, log error to audit |
| `SYMBOL_NOT_FOUND` | No | SKIP prediction, check symbol mapping |

### Step 5: Database Updates (After Fill)

```sql
-- 1. Update prediction
UPDATE predictions
SET status = 'FILLED'
WHERE id = :prediction_id;

-- 2. Create position
INSERT INTO positions (
  id, user_id, exchange, prediction_id, symbol, side,
  size, entry_price, leverage, stop_loss, take_profit,
  state, peak_price, unrealized_pnl_pct, peak_pnl_pct,
  drawdown_from_peak, breakeven_set, time_in_position_min,
  exchange_position_id, created_at, updated_at
) VALUES (
  :uuid, :user_id, :exchange, :prediction_id, :symbol, :side,
  :size, :filled_price, :leverage, :stop_loss, :take_profit,
  'NEW', :filled_price, 0, 0,
  0, false, 0,
  :exchange_order_id, NOW(), NOW()
);

-- 3. Log state transition
INSERT INTO position_state_log (
  id, position_id, user_id, from_state, to_state,
  trigger_reason, pnl_at_transition, stop_loss_at_transition, created_at
) VALUES (
  :uuid, :position_id, :user_id, NULL, 'NEW',
  'Order filled', 0, :stop_loss, NOW()
);

-- 4. Audit log
INSERT INTO audit_logs (
  id, user_id, action, entity_type, entity_id,
  old_value, new_value, source, created_at
) VALUES (
  :uuid, :user_id, 'entry', 'position', :position_id,
  NULL, :position_json, 'system', NOW()
);

-- 5. Trade details
INSERT INTO trade_details (
  id, trade_id, action_type, action_detail, executed_at
) VALUES (
  -- trade_id will be set when trade closes, use NULL for now
  -- Actually: this is for CLOSED trades only. For entry, log to cycle_summary
  -- Skip here, will be added when position closes
);

-- 6. Reset symbol cooldown
UPDATE symbol_cooldowns
SET cancel_streak = 0, cooldown_until = NULL
WHERE exchange = :exchange AND symbol = :symbol;
```

### Step 6: Notification

```
If user_preferences.notification_telegram = true AND user_preferences.alert_trade_entry = true:
  → Send Telegram message:
    "🟢 Entry: {symbol} {side}
     Size: {size} | Price: {price}
     SL: {stopLoss} | TP: {takeProfit}
     Leverage: {leverage}x
     Reason: {reasoning}"
```

---

## Multi-User Flow

```
runCycle():
  1. Fetch ALL pending predictions across all users:
     SELECT p.*, e.api_key_encrypted, e.api_secret_encrypted, e.proxy_id
     FROM predictions p
     JOIN user_exchanges e ON p.user_id = e.user_id AND p.exchange = e.exchange
     WHERE p.status = 'PENDING'
       AND p.expires_at > NOW()
       AND e.enabled = true

  2. Group by (user_id, exchange)

  3. For each (user_id, exchange) group:
     a. Check exchange_health — skip if 'down'
     b. Load user config for entry thresholds
     c. Load user preferences for notification
     d. Run 5-tier cascade for each prediction in group
     e. For each PASS → getAdapter → place order → update DB
     f. Track success/fail per group

  4. Summary:
     Total predictions: X
     Passed all tiers: Y
     Orders placed: Z
     Orders failed: W
```

---

## Evidence Saved at Entry

Khi order được placed, hệ thống lưu đủ context để debug sau:

| Data | Where | Purpose |
|------|-------|---------|
| `prediction.reasoning` | predictions.reasoning | Tại sao Decision Domain chọn direction này |
| `prediction.confidence` | predictions.confidence | Confidence score (0-1) |
| `prediction.mfr_score` | trades.mfr_score_at_entry | Market regime lúc entry |
| `prediction.mfr_label` | trades.mfr_label_at_entry | Market regime label lúc entry |
| `prediction.net_direction` | trades.market_direction_at_entry | L2 market direction lúc entry |
| `gate_score` | trades.gate_score_at_entry | Signal quality score (L3) |
| `funding_rate` | trades.funding_rate_at_entry | Funding rate lúc entry (L1) |
| `entry RSI` | trades.rsi_at_entry | RSI lúc entry |
| `entry volume_ratio` | trades.volume_ratio_at_entry | Volume surge lúc entry |
| `entry signal_type` | trades.signal_type_at_entry | Signal type (OVERSOLD, BREAKOUT...) |
| `SL price` | trades.sl_price, trades.final_sl_price | Stop loss tại entry + final SL at exit |
| `TP price` | trades.take_profit | Take profit tại entry |
| `Entry zone` | predictions.entry_zone_low/high | Zone mà Decision Domain dự đoán |
| `expected_entry` | trades.expected_entry_price | Entry zone midpoint — tính slippage |
| `slippage` | positions.slippage_pct | Execution quality |
| `fill_latency` | positions.fill_latency_ms | Order → fill time (ms) |
| `Leverage` | positions.leverage | Leverage settings lúc entry |
| `Tier passed` | (from cascade output) | Tier cuối cùng passed (0-3) |
| `entry_fee` | trades.entry_fee_usdt | Fee khi mở position |

---

## Database Dependencies

| Table | Operation | Purpose |
|-------|-----------|---------|
| `predictions` | READ (PENDING), UPDATE (FILLED/CANCELLED) | Fetch pending, update status |
| `positions` | INSERT | New position from filled order |
| `position_state_log` | INSERT | Log NEW state transition |
| `audit_logs` | INSERT | Audit entry action |
| `user_exchanges` | READ | Get encrypted API keys |
| `user_configs` | READ | Get entry thresholds |
| `user_preferences` | READ | Notification settings |
| `exchange_health` | READ | Check exchange status |
| `symbol_cooldowns` | READ, UPDATE | Check/reset cooldown |
| `market_data_cache` | READ | Get current price, RSI, volume |
| `global_market_context` | READ | Fear & Greed, BTC summary |
| `distilled_rules` | READ | L7 rules for Tier 0.5 |

---

## Files

- `backend/src/workers/entryWorker.ts` — Cascade + dynamic adjustments
- `backend/src/config/dynamicPerformanceAdjuster.ts` — Performance tier loader (4h/24h WR, daily PnL, consec losses)
- `backend/src/config/consecutiveLossTracker.ts` — Auto-cooldown per symbol after SL
- `backend/src/config/dailyLossGuard.ts` — Daily PnL guard (-5% pause, -8% stop)
- `backend/src/config/entryThresholdResolver.ts` — Gate score threshold adjustment
- `backend/src/config/score-config.json` — All dynamic adjustment configs
- `backend/src/exchange/connectionManager.ts` — API key management
- `backend/src/exchange/orderExecutor.ts` — Order placement + post-processing
- `backend/src/bot/notifications/tradeAlert.ts` — Telegram notifications

---

## Used By

- **ScannerWorker** — Calls entry workflow after Decision Domain output
- **PositionWorker** — Receives positions created here
- **Learning Domain** — Uses entry context for post-trade analysis
