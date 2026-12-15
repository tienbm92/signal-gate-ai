# Reconciliation Workflow — DB vs Exchange

> **Question:** "DB ghi có 2 positions, nhưng trên sàn có 3 — vị trí thừa từ đâu? DB có bị miss không?"
> **Scope:** Periodic reconcile between local DB state and actual exchange positions — **ONLY open positions**
>
> **Note:** Reconcile KHÔNG sync closed trade history. Để sync trade history từ exchange, xem [`trade-history-sync.md`](trade-history-sync.md).

---

## Problem

Trong multi-user, multi-exchange system, có nhiều kịch bản khiến DB và exchange bị lệch:

1. **Crash giữa chừng:** System crash sau khi order filled nhưng trước khi INSERT position → exchange có position, DB không có
2. **Network timeout:** API call thành công nhưng response không về → DB không update
3. **Manual user action:** User vào app exchange đóng lệnh thủ công → exchange không còn, DB vẫn open
4. **Exchange bug:** Exchange tự cancel order (liquidation, maintenance) → DB không biết

→ **Cần reconcile định kỳ để phát hiện và fix lệch.**

---

## Reconcile Flow

```
Trigger: ReconcileWorker runCycle() (mỗi 30 phút)
```

### Step 1: Fetch Open Positions From DB

```sql
SELECT p.id, p.user_id, p.exchange, p.symbol, p.side,
       p.size, p.entry_price, p.state, p.exchange_position_id
FROM positions p
WHERE p.state NOT IN ('CLOSED', 'EMERGENCY_CLOSE')
ORDER BY p.user_id, p.exchange;
```

### Step 2: Fetch Actual Positions From Each Exchange

```
For each (user_id, exchange) with open positions:
  adapter = ConnectionManager.getAdapter(user_id, exchange)
  exchangePositions = adapter.getPositions()

  Returns: [{
    symbol: 'BTCUSDT',
    side: 'LONG',
    size: 0.1,
    entryPrice: 65000,
    unrealizedPnl: 150,
    liquidationPrice: 32500,
    exchangeOrderId: 'binance_pos_123'
  }]
```

### ⚠️ API Reliability — Exchange API KHÔNG guarantee consistency

**Exchange API (đặc biệt Binance Futures) có thể trả về kết quả KHÔNG nhất quán giữa các calls liên tiếp.** Hiện tượng đã quan sát:
- Call 1: `fetchOpenPositions()` → returns 1 position
- Call 2 (10s sau): `fetchOpenPositions()` → returns 0 positions
- Call 3 (10s sau): `fetchOpenPositions()` → returns 1 position

→ **KHÔNG bao giờ action dựa trên 1 API call đơn lẻ khi kết quả là 0 positions.**

### Rule: Retry trước khi Force Close

| Scenario | Action |
|----------|--------|
| Exchange trả về 0 positions nhưng DB có positions | **Retry 3 lần**, mỗi lần cách 10s |
| Vẫn 0 sau 3 retries | Log error, **KHÔNG force close**, set flag `exchange_api_unstable` |
| Cycle sau + flag còn set | Skip force-close actions, retry fetch |
| Flag set qua 3 consecutive reconcile cycles | **FREEZE** → alert admin → manual investigation |
| Exchange trả về > 0 positions | OK → proceed với classify |

### Step 3: Compare & Classify

```
For each DB position:
  → Find matching exchange position (by symbol + side + size)
  → If match: OK ✅
  → If no match: MISSING ON EXCHANGE ❌

For each exchange position:
  → Find matching DB position (by symbol + side + size)
  → If match: OK ✅
  → If no match: MISSING IN DB ❌
```

### Step 4: Handle Discrepancies

| Scenario | DB State | Exchange State | Action |
|----------|----------|----------------|--------|
| **Match** | Open BTCUSDT LONG 0.1 | Open BTCUSDT LONG 0.1 | Nothing ✅ |
| **Missing on Exchange** | Open BTCUSDT LONG 0.1 | Not found | **Retry 3x (10s interval)** → nếu vẫn 0 → log error, NO force close. Nếu reconcile kế tiếp vẫn 0 → force close + alert |
| **Missing in DB** | Not found | Open BTCUSDT LONG 0.1 | **Retry 3x (10s interval)** để confirm → nếu vẫn có → INSERT position (recover), set state='RECOVERED', alert admin |
| **Size mismatch** | Open 0.1 BTC | Open 0.05 BTC | UPDATE position.size, log to audit (likely scale out not recorded) |
| **State mismatch** | HOLD | Position closed on exchange | Transition to CLOSED, exit_reason='EXCHANGE_CLOSED' |

---

## Recovery: Missing In DB

Khi phát hiện position trên exchange mà DB không có:

### Validation BẮT BUỘC trước khi INSERT

1. **entry_price > 0**: Nếu exchange trả về `entryPrice = 0` → fetch current ticker làm fallback
2. Nếu ticker cũng fail hoặc `lastPrice = 0` → **REJECT recovery**, log error, KHÔNG tạo position
3. Position với `entry_price = 0` sẽ khiến SLGuardian không thể tính SL (0 × multiplier = 0) → infinite retry FAILED

### INSERT SQL

```sql
-- 1. Recover position
INSERT INTO positions (
  id, user_id, exchange, prediction_id, symbol, side,
  size, entry_price, leverage, stop_loss, take_profit,
  state, peak_price, unrealized_pnl_pct, peak_pnl_pct,
  drawdown_from_peak, breakeven_set, time_in_position_min,
  exchange_position_id, created_at, updated_at
) VALUES (
  :uuid, :user_id, :exchange, NULL, :symbol, :side,
  :size, :entry_price, :leverage, NULL, NULL,
  'RECOVERED', :entry_price, 0, 0,
  0, false, 0,
  :exchange_order_id, NOW(), NOW()
);

-- 2. Audit log
INSERT INTO audit_logs (
  id, user_id, action, entity_type, entity_id,
  old_value, new_value, source, created_at
) VALUES (
  :uuid, :user_id, 'recover', 'position', :position_id,
  NULL, :position_json, 'reconcile', NOW()
);

-- 3. Alert admin via Telegram
"⚠️ Recovered position: {user} {symbol} {side}
 Size: {size} | Entry: {entry}
 Not found in DB — created from exchange data"
```

**Note:** Không có `prediction_id` vì không biết prediction gốc. Position được recover với `prediction_id = NULL`.

---

## Force Close: Missing On Exchange

Khi DB có position nhưng exchange không có:

```sql
-- 1. Force close
UPDATE positions
SET state = 'CLOSED',
    unrealized_pnl_pct = 0,
    updated_at = NOW()
WHERE id = :position_id;

-- 2. Create trade record (minimal)
INSERT INTO trades (
  id, user_id, exchange, position_id, symbol, side,
  entry_price, exit_price, pnl_usdt, pnl_pct,
  exit_reason, duration_minutes,
  created_at, closed_at
) VALUES (
  :uuid, :user_id, :exchange, :position_id, :symbol, :side,
  :entry_price, :entry_price, 0, 0,  -- Exit = entry, no PnL
  'MISSING_ON_EXCHANGE', 0,
  :created_at, NOW()
);

-- 3. Log state transition
INSERT INTO position_state_log (
  position_id, user_id, from_state, to_state,
  trigger_reason, pnl_at_transition, stop_loss_at_transition
) VALUES (
  :position_id, :user_id, :old_state, 'CLOSED',
  'Position not found on exchange during reconcile', 0, NULL
);

-- 4. Alert admin
"❌ Missing position on exchange: {user} {symbol} {side}
 DB state: {state} | Entry: {entry}
 Force closed in DB — possible liquidation or manual close"
```

---

## Startup Check

Khi system khởi động (sau crash, deploy, restart):

```
App startup:
  1. Wait for DB connection ready
  2. Run immediate reconcile (skip normal schedule)
  3. For each discrepancy → handle as above
  4. Log summary:
     "Reconcile at startup: 5 positions checked, 0 discrepancies"
     OR
     "Reconcile at startup: 5 positions checked, 1 recovered, 1 force closed"
  5. Start normal PositionWorker cycle
```

**Lý do:** Nếu system crash trước đó, có thể có positions bị stuck. Reconcile ngay khi startup đảm bảo system bắt đầu với state đúng.

---

## Reconcile Frequency

| Condition | Interval |
|-----------|----------|
| 0 open positions | Every 60 minutes |
| 1-3 open positions | Every 30 minutes |
| >3 open positions | Every 15 minutes |
| After any error (timeout, crash) | Immediate |
| System startup | Immediate |

---

## Database Tables Used

| Table | Operation | Purpose |
|-------|-----------|---------|
| `positions` | READ, UPDATE, INSERT | Compare + recover/force close |
| `user_exchanges` | READ | Get API keys for exchange calls |
| `audit_logs` | INSERT | Log every reconciliation action |
| `trades` | INSERT | Create trade for force-closed positions |
| `position_state_log` | INSERT | Log reconcile-triggered state changes |

---

## Files

- `backend/src/workers/reconcileWorker.ts` — Periodic reconcile (TODO)
- `backend/src/exchange/connectionManager.ts` — Get adapter per user
- `backend/src/execution/slGuardian.ts` — Could integrate reconcile checks

---

## Used By

- **PositionWorker** — Receives reconcile-corrected positions
- **Admin Dashboard** — View reconcile history, manual trigger
- **SOC Monitor** — Alert on persistent discrepancies
- **Trade History Sync** — Bổ sung reconcile: sync closed trades, xem [`trade-history-sync.md`](trade-history-sync.md)
