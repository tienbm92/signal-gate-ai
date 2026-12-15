# Trade History Sync — Exchange → DB

> **Question:** "Trên sàn có 50 trades đã đóng, nhưng DB chỉ ghi 30 — 20 trades kia từ đâu? Tại sao PnL tổng và win rate sai?"
> **Scope:** Sync closed trade history from exchange to local DB — covers startup sync + periodic sync

---

## Problem

Trong quá trình vận hành, có nhiều kịch bản khiến trade history trong DB **không đầy đủ**:

1. **User đóng lệnh thủ công:** Mở app Binance đóng lệnh → exchange có trade record, DB không có
2. **Trades từ nguồn khác:** API bên thứ 3, DCA bot, grid bot → vào/ra lệnh ngoài hệ thống
3. **Crash trước khi ghi:** System crash sau khi order filled nhưng trước khi INSERT trade → trade mất
4. **Reconcile chỉ cover open positions:** ReconcileWorker chỉ sync positions đang mở — trades đã đóng KHÔNG được sync

→ **Exchange là source of truth cho trade history.** Cần cơ chế định kỳ fetch trades từ exchange về DB.

---

## Why This Matters

Trade history là nền tảng cho nhiều tính năng quan trọng:

| Tính năng | Phụ thuộc vào trade history | Impact nếu thiếu |
|-----------|-----------------------------|------------------|
| BalanceMonitor | Realized PnL, win rate | PnL tổng sai, win rate sai |
| LearningEngine | Insight generation, pattern recognition | Không học được từ trades manual |
| SOC Monitoring | PnL alerts, balance checks | Alert sai hoặc không alert |
| Prompt Engineering | Recent trade context cho AI prompt | AI không biết lịch sử gần nhất |
| User Dashboard | Trade history display | User thấy thiếu trades |

---

## Multi-User + Multi-Exchange Architecture

Trade History Sync **PHẢI** hoạt động đúng trong môi trường multi-tenant:

```
Mỗi user có thể connect N exchanges:
  User A → Binance + Bybit
  User B → Binance
  User C → OKX + Binance + Bybit

→ Sync phải lặp qua từng (user_id, exchange) pair độc lập
→ Cursor riêng cho mỗi pair — không share state
→ Lỗi 1 exchange KHÔNG ảnh hưởng các exchange khác
```

### User-Exchange Discovery

```
Query: SELECT ue.user_id, ue.exchange, ue.enabled
       FROM user_exchanges ue
       WHERE ue.enabled = true
       ORDER BY ue.user_id, ue.exchange;

Returns: [
  { user_id: 'user_A', exchange: 'binance', enabled: true },
  { user_id: 'user_A', exchange: 'bybit',  enabled: true },
  { user_id: 'user_B', exchange: 'binance', enabled: true },
  { user_id: 'user_C', exchange: 'okx',    enabled: true },
]
```

### Cursor Format (Multi-User + Multi-Exchange)

```
Cursor key: "{user_id}_{exchange}"

File: backend/data/.trade_sync_cursor.json
{
  "user_A_binance":  { "lastTimestamp": 1714000000000, "updatedAt": "2026-05-03T..." },
  "user_A_bybit":    { "lastTimestamp": 1714000000000, "updatedAt": "2026-05-03T..." },
  "user_B_binance":  { "lastTimestamp": 1713900000000, "updatedAt": "2026-05-03T..." },
  "user_C_okx":      { "lastTimestamp": 1714000000000, "updatedAt": "2026-05-03T..." }
}
```

### Per-Exchange Adapter

```
For each (user_id, exchange) pair:
  adapter = createAdapter({ exchange, apiKey, apiSecret, testnet })
  → Mỗi exchange có adapter instance riêng với API keys riêng
  → Cursor riêng cho mỗi pair
```

### Isolation Guarantee

```
Sync flow:
  For each (user_id, exchange):
    try:
      syncCycle(user_id, exchange, adapter)
    catch:
      logError(`Failed: ${user_id}@${exchange}`)
      continue  → next pair, KHÔNG block

→ 1 exchange bị rate limit / down → các exchange khác vẫn sync bình thường
```

---

## Trade History Sync Flow

```
Trigger 1: System startup (sau khi startupReconcile hoàn thành)
Trigger 2: Periodic — mỗi 30 phút (WorkerScheduler riêng)

Flow:
  1. Query user_exchanges WHERE enabled = true → list of (user_id, exchange) pairs
  2. For each pair (parallel):
     a. Create adapter with user's API keys
     b. Read cursor for {user_id}_{exchange}
     c. Fetch trades from exchange
     d. Reconstruct + dedup + insert
     e. Update cursor
  3. Summary log
```

### Step 1: Read Sync Cursor

```
For each (user_id, exchange) pair:
  cursorKey = "{user_id}_{exchange}"
  Read cursor timestamp from storage
  Nếu chưa có cursor → default: 7 ngày trước (lookback window)

Cursor format: backend/data/.trade_sync_cursor.json
{
  "user_A_binance": { "lastTimestamp": 1714000000000, "updatedAt": "..." },
  "user_A_bybit":   { "lastTimestamp": 1713900000000, "updatedAt": "..." }
}
```

### Step 2: Discover USDT Symbols

```
Lấy danh sách symbols từ exchange (CCXT markets):
  markets = adapter.exchange.markets
  symbols = [s for s in markets if s includes 'USDT' AND active AND future]

Ví dụ: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', ...]
```

### Step 3: Fetch Trades From Exchange

```
For each symbol (batch 5 symbols parallel):
  trades = adapter.fetchMyTrades(symbol, since=cursor, limit=1000)

TradeInfo từ adapter:
{
  tradeId: '12345678',
  orderId: 'order_abc123',
  symbol: 'BTCUSDT',
  side: 'BUY' | 'SELL',       // BUY=entry, SELL=exit (cho LONG)
  price: 65000,
  quantity: 0.1,
  fee: 0.65,
  timestamp: 1714000000000,
}
```

### Step 4: Reconstruct Closed Positions

Exchange trả về **individual fills** (từng lệnh mua/bán riêng). Cần ghép thành **closed positions**:

```
For each symbol's trades (sorted by timestamp):
  entryTrades = []  // accumulating entry fills
  isLong = null

  For each trade:
    if entryTrades empty:
      isLong = (trade.side == 'BUY')
      entryTrades.append(trade)
    else if trade.side matches isLong direction:
      // Same direction → add to entry (DCA)
      entryTrades.append(trade)
    else:
      // Opposite direction → exit → complete round trip
      exitTrades = [trade]
      Build trade metrics from entryTrades + exitTrades
      Insert into DB if not exists
      entryTrades = []
      isLong = null
```

### Step 5: Build Trade Metrics

```
Input: entryTrades[], exitTrades[], isLong

Calculations:
  avgEntryPrice = weighted_avg(entryTrades, price, quantity)
  avgExitPrice = weighted_avg(exitTrades, price, quantity)
  totalEntryQty = sum(entryTrades.quantity)
  totalExitQty = sum(exitTrades.quantity)
  totalEntryFee = sum(entryTrades.fee)
  totalExitFee = sum(exitTrades.fee)

  rawPnlPct = isLong
    ? (avgExitPrice - avgEntryPrice) / avgEntryPrice * 100
    : (avgEntryPrice - avgExitPrice) / avgEntryPrice * 100

  leverage = exchange default hoặc fetch từ user_exchanges
  pnlPct = rawPnlPct * leverage
  pnlUsdt = (totalEntryQty * avgEntryPrice) * (pnlPct / 100)

  openedAt = entryTrades[0].timestamp
  closedAt = exitTrades[0].timestamp
  durationMinutes = (closedAt - openedAt) / 60000
```

### Step 6: Dedup & Insert

```
Trade ID (idempotent key):
  id = 'sync-{firstEntryOrderId}-{exitTimestamp}'

Dedup checks:
  1. tradeRepo.findById(id) → exact match
  2. tradeRepo.findProximate(symbol, side, entryPrice, closedAt)
     → time+price proximity match (±5 min, ±0.1%)

If either match → SKIP (already in DB)
If no match → INSERT into trades table
```

### Step 7: Handle Missing Position (Synthetic Position)

Nếu trade synced không có matching position trong DB (manual/external trade):

```sql
-- Create synthetic position
INSERT INTO positions (
  id, user_id, exchange, prediction_id, symbol, side,
  size, entry_price, leverage, state, created_at, updated_at
) VALUES (
  'syn-{user_id}-{symbol}-{side}-{timestamp}',  -- prefix syn- để dễ filter
  :user_id, :exchange, '',
  :symbol, :side,
  :totalEntryQty, :avgEntryPrice, :leverage,
  'CLOSED',  -- đã đóng rồi mới sync về
  :openedAt, NOW()
);

-- Then insert trade with this positionId
INSERT INTO trades (
  id, user_id, exchange, position_id, prediction_id,
  symbol, side, entry_price, exit_price, size, closed_size,
  leverage, pnl_usdt, pnl_pct, raw_pnl_pct, net_pnl_usdt,
  exit_reason, duration_minutes,
  entry_fee_usdt, exit_fee_usdt, total_fees_usdt,
  closed_at
) VALUES (
  :id, :user_id, :exchange, :synthetic_position_id, '',
  :symbol, :side, :avgEntryPrice, :avgExitPrice,
  :totalEntryQty, :totalExitQty,
  :leverage, :pnlUsdt, :pnlPct, :rawPnlPct, :pnlUsdt,
  'EXTERNAL',  -- exit reason cho manual/external trades
  :durationMinutes,
  :totalEntryFee, :totalExitFee, :totalEntryFee + :totalExitFee,
  :closedAt
);
```

### Step 8: Update Cursor

```
maxTimestamp = max(all fetched trades.timestamp)
cursorKey = "{user_id}_{exchange}"
Write to cursor file:
{ "user_A_binance": { "lastTimestamp": maxTimestamp + 1, "updatedAt": NOW() } }

+1 để tránh re-fetch trade cuối cùng trong cycle kế tiếp
```

---

## Discrepancy Scenarios

| Scenario | Exchange | DB | Action |
|----------|----------|-----|--------|
| **Trade synced OK** | Has trade | Has trade | Skip ✅ |
| **Missing in DB** | Has trade | Not found | INSERT + synthetic position |
| **Already synced** | Has trade | Has trade (same ID) | Skip ✅ |
| **Proximate match** | Has trade | Has trade (similar time+price) | Skip (duplicate) ✅ |
| **Adapter not supported** | Has trade | — | Skip + warn (adapter missing fetchMyTrades) |
| **API key invalid** | 401 error | — | Log error, skip this user+exchange, continue others |
| **Rate limited** | 429 error | — | Backoff 60s, retry once, skip if still limited |
| **Exchange down** | Timeout | — | Log error, cursor NOT advanced, retry next cycle |

---

## Data Management Strategy

### Core Principle: Active Window → Aggregate → Purge

**Pattern chuẩn trong production trading systems:**

```
ACTIVE TABLE (narrow window)
  → Rollup aggregates trước khi purge
  → Archive (long-term cold storage)
  → Purge archive sau 1-3 năm
```

**Không giữ raw data trong active table lâu hơn cần thiết.** Mỗi sync cycle phải clean up data cũ.

---

### Active Window — Data nào cần trong active table?

| Table | Active Window | Sau window → Action | Lý do |
|-------|--------------|---------------------|-------|
| `positions` (OPEN) | Vô hạn | Không purge — đang active | Cần để manage |
| `positions` (CLOSED — system) | 7 ngày | → Archive → PURGE | Closed rồi không cần trong active |
| `positions` (CLOSED — synced/synthetic) | **PURGE ngay** | → Aggregate → PURGE | Manual trade, không cần track |
| `trades` (system: `prediction_id != ''`) | 30 ngày | → Aggregate → Archive | Core analytics, cần 30 ngày gần nhất |
| `trades` (synced: `exit_reason = 'EXTERNAL'`) | **PURGE ngay** | → Aggregate → PURGE | Đã dùng để tính PnL → xóa |
| `position_state_log` | 7 ngày | → Archive → PURGE | Audit trail ngắn hạn |
| `trade_details` | 7 ngày | → Archive → PURGE | SL adjustments, trail logs — short-term |
| `balance_snapshots` | 24h | → Daily aggregate → PURGE | Cycle-level quá nhiều |
| `cycle_summaries` | 7 ngày | → Daily aggregate → PURGE | Performance tracking |
| `llm_usage_logs` | 7 ngày | → Daily aggregate → PURGE | Cost tracking |
| `audit_logs` | 30 ngày | → Archive → PURGE | Compliance |
| `income_records` | 30 ngày | → Archive → PURGE | Tax reporting |
| `market_data_cache` | TTL-based (10 phút) | Auto-expire | Self-cleaning |
| `predictions` | 7 ngày | → Archive → PURGE | Entry context ngắn hạn |

**Key insight**: Synced trades (manual/external) chỉ cần để **tính toán aggregates** (total PnL, win rate per symbol, etc.) — sau khi đã aggregate → **PURGE ngay khỏi active table**. Không cần giữ raw synced trades.

---

### Sync Flow với Cleanup

```
Mỗi sync cycle (30 phút):

1. Fetch trades từ exchange (since = cursor)
2. Filter: trades.timestamp >= sync_start_date (2025-05-02)
3. Dedup + Insert synced trades vào DB (tạm thời)
4. Compute aggregates từ synced trades:
   - Daily PnL summary per user
   - Win rate per symbol per user
   - Total realized PnL per user
   → Lưu aggregates vào summary tables
5. PURGE synced trades đã aggregate:
   DELETE FROM trades WHERE exit_reason = 'EXTERNAL' AND synced = true
   DELETE FROM positions WHERE id LIKE 'syn-%'
6. Update cursor → max timestamp
```

**Tại sao purge ngay sau khi aggregate?**
- Synced trades là **raw data từ exchange** — nếu cần xem lại, fetch lại từ exchange API được
- Aggregates đã giữ đủ thông tin cho analysis + learning
- Active table luôn nhẹ — chỉ giữ system-generated data
- Không bao giờ phải lo về DB bloat từ synced data

---

### Archive Strategy

| Data | Archive Sau | Archive Method | Purge Archive Sau |
|------|-------------|----------------|-------------------|
| System trades (>30 ngày) | 30 ngày | INSERT INTO trades_archive → DELETE | 1 năm |
| System positions CLOSED (>7 ngày) | 7 ngày | INSERT INTO positions_archive → DELETE | 1 năm |
| Position state log (>7 ngày) | 7 ngày | INSERT INTO position_state_log_archive → DELETE | 1 năm |
| Trade details (>7 ngày) | 7 ngày | INSERT INTO trade_details_archive → DELETE | 1 năm |
| Audit logs (>30 ngày) | 30 ngày | INSERT INTO audit_logs_archive → DELETE | 1 năm |
| Predictions (>7 ngày) | 7 ngày | INSERT INTO predictions_archive → DELETE | 1 năm |
| Balance snapshots (>24h) | 24h | Daily aggregate → archive, raw → PURGE | 1 năm |
| Cycle summaries (>7 ngày) | 7 ngày | Daily aggregate → archive, raw → PURGE | 1 năm |
| LLM usage logs (>7 ngày) | 7 ngày | Daily aggregate → archive, raw → PURGE | 1 năm |
| **Synced trades** | **KHÔNG archive** | Aggregate → PURGE ngay | N/A |
| **Synthetic positions** | **KHÔNG archive** | Aggregate → PURGE ngay | N/A |

**Synced trades KHÔNG archive** vì:
- Data đã có trên exchange — fetch lại được
- Aggregates đã giữ đủ cho analysis
- Archive synced trades = waste storage

---

### Cleanup Job — ArchiveWorker

```
ArchiveWorker runArchive():
  Schedule: Mỗi ngày lúc 3:00 AM (giờ server)

  // STEP 1: Purge synced trades + synthetic positions (IMMEDIATE)
  DELETE FROM trades
  WHERE exit_reason = 'EXTERNAL'
    AND created_at < NOW() - INTERVAL '1 hour';  // Giữ 1h để monitoring

  DELETE FROM positions
  WHERE id LIKE 'syn-%'
    AND created_at < NOW() - INTERVAL '1 hour';

  // STEP 2: Aggregate synced data trước khi purge
  INSERT INTO daily_trade_summary (user_id, exchange, symbol, date, total_trades, wins, losses, total_pnl, win_rate)
  SELECT user_id, exchange, symbol, DATE(closed_at), COUNT(*),
         SUM(CASE WHEN pnl_usdt > 0 THEN 1 ELSE 0 END),
         SUM(CASE WHEN pnl_usdt <= 0 THEN 1 ELSE 0 END),
         SUM(net_pnl_usdt),
         ROUND(100.0 * SUM(CASE WHEN pnl_usdt > 0 THEN 1 ELSE 0 END) / COUNT(*), 2)
  FROM trades
  WHERE exit_reason = 'EXTERNAL'
    AND closed_at < CURRENT_DATE
  GROUP BY user_id, exchange, symbol, DATE(closed_at)
  ON CONFLICT (user_id, exchange, symbol, date) DO UPDATE SET ...;

  // STEP 3: Archive + purge system trades > 30 ngày
  INSERT INTO trades_archive SELECT *, NOW() FROM trades
  WHERE prediction_id != '' AND closed_at < NOW() - INTERVAL '30 days';
  DELETE FROM trades
  WHERE prediction_id != '' AND closed_at < NOW() - INTERVAL '30 days';

  // STEP 4: Archive + purge CLOSED system positions > 7 ngày
  INSERT INTO positions_archive SELECT *, NOW() FROM positions
  WHERE state = 'CLOSED'
    AND id NOT LIKE 'syn-%'
    AND updated_at < NOW() - INTERVAL '7 days';
  DELETE FROM positions
  WHERE state = 'CLOSED'
    AND id NOT LIKE 'syn-%'
    AND updated_at < NOW() - INTERVAL '7 days';

  // STEP 5: Archive + purge other tables (state_log, trade_details, audit_logs, predictions)
  // ... similar pattern cho mỗi table
```

---

### Volume Estimate — Sau cleanup

| Table | Active Window | Max Rows (10 users) |
|-------|--------------|---------------------|
| `positions` (OPEN) | Vô hạn | ~30 (3 open/user) |
| `positions` (CLOSED) | 7 ngày | ~210 (3 closed/user/day × 10 × 7) |
| `trades` (system) | 30 ngày | ~900 (3 trades/user/day × 10 × 30) |
| `trades` (synced) | 1 giờ | ~5 (đang chờ aggregate) |
| `position_state_log` | 7 ngày | ~5,000 (20 transitions/position × 210) |
| `trade_details` | 7 ngày | ~2,000 (10 actions/position × 210) |
| `balance_snapshots` | 24h | ~960 (4 snapshots/hour × 10 users × 24h) |
| `cycle_summaries` | 7 ngày | ~1,680 (4 cycles/hour × 10 users × 24h × 7) |
| `predictions` | 7 ngày | ~10,000 (20 symbols × 4 cycles/hour × 10 × 24h × 7) |

**Tổng active rows**: ~20,000 — nhẹ, index tốt, query nhanh.

**So với cách cũ** (giữ synced trades 180 ngày): 27,000+ synced trades + 540 system trades = **27,540 rows** chỉ trong `trades` table.

→ Cleanup ngay sau sync giảm **~99%** active table size.

---

## ⚠️ Exchange API Limitations — BẮT BUỘC ĐỌC

### Binance `fetchMyTrades` History Limit

**Binance Futures API chỉ trả về trades trong vòng ~6 tháng gần nhất.** Nếu `since` parameter vượt quá giới hạn này, API sẽ trả về **empty array** hoặc error.

→ **KHÔNG bao giờ set `SYNC_START_DATE` quá 6 tháng trước ngày hiện tại.**

### Dynamic Sync Start Date

```
SYNC_START_DATE = max(
    Date.now() - 6 * 30 * 24 * 60 * 60 * 1000,  // 6 months ago (hard limit)
    userAccountCreatedDate(user_id),              // không sync trước khi user tạo account
    hardcoded_system_start_date                   // ngày hệ thống bắt đầu vận hành
)
```

**Rule:** Nếu hardcoded start date > 6 months ago → clamp to 6 months.

### Cursor Behavior — Zero Trades

**KHÔNG update cursor nếu fetch 0 trades.** Đây là critical rule:

| Scenario | Action |
|----------|--------|
| Fetch 0 trades, cursor exists | **Giữ nguyên cursor**, retry next cycle |
| Fetch 0 trades, NO cursor (first run) | **KHÔNG tạo cursor**, retry với since = 3 months ago |
| Fetch 0 trades 3 consecutive cycles | Log warning: "No trades found — check API key, symbol list, or exchange connection" |
| Fetch > 0 trades | Update cursor = max(trades.timestamp) + 1 |

**Lý do:** Nếu update cursor khi 0 trades → cursor bị stuck → không bao giờ fetch được trades thật.

### Retry Strategy cho First Run

Nếu first run (no cursor) trả về 0 trades:

```
Attempt 1: since = 6 months ago → 0 trades
Attempt 2: since = 3 months ago → 0 trades
Attempt 3: since = 1 month ago → 0 trades
→ Log warning, DO NOT create cursor
→ Next periodic cycle (30min later) will retry from 6 months ago
```

### Per-Symbol Fetch Limit

Binance `fetchMyTrades` có limit **1000 trades per call per symbol**. Với symbols có lịch sử giao dịch dày đặc, cần paginate:

```
lastTradeId = null
loop:
    trades = fetchMyTrades(symbol, since, limit=1000, params={fromId: lastTradeId})
    if trades.length < 1000: break
    lastTradeId = trades[-1].id
```

**Trong practice:** Với trade history sync (periodic 30min), không cần paginate vì số trades mới trong 30 phút rất nhỏ. Chỉ cần paginate cho **first run / startup sync**.

---

### Sync Window

| Parameter | Value | Lý do |
|-----------|-------|-------|
| **Sync start date** | `max(now - 6 months, system_start_date)` | Binance API giới hạn 6 tháng — KHÔNG set xa hơn |
| **Lookback (first run)** | Từ `max(now - 6 months, system_start_date)` đến now | Catch up toàn bộ history trong giới hạn API |
| **Lookback (subsequent runs)** | Từ cursor timestamp | Chỉ fetch trades mới |
| **Trades trước sync_start_date** | FILTER BỎ — fetch lại từ API không được | — |

### First Run Behavior

```
cursor = readCursor(user_id, exchange)
if cursor not exists:
    // First run — lookback từ sync_start_date
    since = max(
        parseTimestamp('2025-05-02T00:00:00Z'),  // sync_start_date
        userAccountCreatedDate(user_id)            // không sync trước khi user tạo account
    )
else:
    since = cursor

// Filter: bỏ trades có timestamp < sync_start_date
trades = trades.filter(t => t.timestamp >= since)
```

---

### Sync Cursor Storage

| Table | Operation | Purpose |
|-------|-----------|---------|
| `trades` | READ, INSERT | Check existing trades, insert synced trades |
| `positions` | READ, INSERT | Find matching position, create synthetic position |
| `user_exchanges` | READ | Get leverage config per user |

---

## Startup Integration

Trong `bootstrapV3.ts` — chạy SAU khi `startupReconcile` hoàn thành:

### User-Exchange Discovery

```sql
-- Lấy tất cả active user-exchange pairs cần sync
SELECT ue.user_id, ue.exchange, ue.enabled,
       u.telegram_user_id, u.status
FROM user_exchanges ue
JOIN users u ON u.id = ue.user_id
WHERE ue.enabled = true
  AND u.status = 'active'
ORDER BY ue.user_id, ue.exchange;

-- Returns:
-- user_id | exchange  | enabled | telegram_user_id | status
-- user_A  | binance   | true    | 123456           | active
-- user_A  | bybit     | true    | 123456           | active
-- user_B  | binance   | true    | 789012           | active
```

```
Bootstrap flow:
  1. PostgreSQL connect ✅
  2. Exchange adapter(s) ✅
  3. Repositories + Services ✅
  4. Workers created ✅
  5. startupReconcile (open positions, per user) ✅
  6. startupTradeSync (trade history, per user+exchange) ← MỚI
     → Query user_exchanges WHERE enabled = true
     → For each (user_id, exchange):
        a. Create adapter with user's API keys
        b. Read cursor — if missing, use sync_start_date = 2025-05-02
        c. Filter: trades.timestamp >= sync_start_date
        d. Fetch + reconstruct + dedup + insert
        e. Update cursor
     → Summary: "Synced N trades across M users, K exchanges"
  7. Start workers ✅
```

```typescript
// Sau startupReconcile:
const tradeSyncResult = await tradeHistorySync.startupSync();
logInfo(
    `[BootstrapV3] Startup trade sync: ` +
    `${tradeSyncResult.usersSynced} users, ` +
    `${tradeSyncResult.exchangesSynced} exchanges, ` +
    `${tradeSyncResult.fetchedFromExchange} fetched, ` +
    `${tradeSyncResult.inserted} inserted`
);
```

---

## Periodic Sync

Chạy mỗi 30 phút thông qua `WorkerScheduler`:

```typescript
const tradeSyncScheduler = new WorkerScheduler({
    name: 'TradeHistorySyncWorker',
    cycleInterval: 30 * 60 * 1000,
    maxConsecutiveFailures: 5,
    cycleTimeoutMinutes: 15,
}, async () => { await tradeHistorySync.runCycle(); });
```

**Frequency rationale**:

| Condition | Interval | Lý do |
|-----------|----------|-------|
| Normal operation | 30 phút | Đủ để catch manual trades |
| Startup | Immediate | Catch up ngay sau restart |
| After error | Retry next cycle | Không block các workers khác |

---

## Files

- `backend/src/workers/tradeHistorySyncV3.ts` — Main worker class (TODO)
- `backend/src/adapters/types.ts` — ExchangeAdapter interface (đã có `fetchMyTrades`)
- `backend/src/adapters/crypto/binanceAdapter.ts` — Binance implementation (đã có `fetchMyTrades`)
- `backend/src/adapters/factory.ts` — Adapter factory (create adapter per user+exchange)
- `backend/src/db/repositories/tradeRepository.ts` — Trade CRUD + `findProximate` (TODO)
- `backend/src/db/repositories/positionRepository.ts` — Position CRUD + `findAllByUserId`
- `backend/src/bootstrapV3.ts` — Integration point
- `backend/src/workers/scheduler.ts` — WorkerScheduler

---

## Used By

- **BalanceMonitor** — Realized PnL, win rate calculations (trở nên chính xác hơn)
- **LearningEngine** — Insight generation từ tất cả trades, kể cả manual
- **SOC Monitor** — PnL alerts, balance integrity checks
- **Prompt Engineering** — Recent trade context trong AI prompt
- **ReconcileWorkerV3** — Bổ sung: reconcile open positions, sync closed trade history
