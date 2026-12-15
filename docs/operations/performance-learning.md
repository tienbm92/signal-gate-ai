# Performance & Learning — Phase 4

> Trade recording → close detection → PnL tracking → agent accuracy → feedback loop

## Tổng quan

Phase 4 đóng vòng feedback loop:
1. **Record trade** khi execution thành công → database
2. **TradeReconciler** phát hiện trade đã đóng trên exchange
3. **Exit price** lấy chính xác từ `fetchMyTrades()` API
4. **Agent correctness** cập nhật theo PnL outcome
5. **Performance injection** — AI nhận trade history trong prompt

## Flow

```
Execute trade → DB: status=OPEN
        ↓
    Mỗi scan cycle
        ↓
Reconciler: DB open trades vs exchange positions
        ↓
Trade mất trên exchange → fetch closed orders
        ↓
DB: closeTrade(exitPrice, pnlPct) + status=CLOSED
        ↓
DB: updateAgentCorrectness(tradeId, side, isPnlPositive)
        ↓
Next cycle: AI prompt nhận performance context
```

## Files

| File | Vai trò |
|------|---------|
| `src/execution/tradeReconciler.ts` | Reconcile DB ↔ exchange positions |
| `src/execution/executor.ts` | Market order + SL retry + emergency close |
| `src/memory/database.ts` | SQLite CRUD: trades, agent_performance |
| `src/memory/longTerm.ts` | App-level wrapper cho trade CRUD |
| `src/controller.ts` | Wire reconciler, record trade, `/performance` |
| `src/dataFilter/scanner.ts` | Position cache (10s TTL) |

## TradeReconciler

### Logic
1. `database.getOpenTrades()` → trades có `status='OPEN'`
2. So sánh vs `exchangePositions` (cached, truyền từ caller)
3. Trade không còn position → **trade đã đóng**
4. `fetchMyTrades()` → weighted average exit price
5. `database.closeTrade(id, exitPrice, pnlPct)`
6. `database.updateAgentCorrectness(tradeId, side, isPnlPositive)`

### Symbol Normalization
```
BTC/USDT:USDT → strip :USDT → BTC/USDT → strip / → BTCUSDT
BTCUSDT → already BTCUSDT
```

### Exit Price Strategy
1. **Primary**: `exchange.fetchMyTrades(symbol)` → filter closing trades sau open time → weighted avg price
2. **Fallback**: entry price (PnL = 0%) — khi API call fail

## Agent Correctness Logic

```sql
was_correct = CASE
  WHEN vote = tradeSide AND pnlPositive  → 1  -- Đúng hướng, trade thắng
  WHEN vote ≠ tradeSide AND vote ≠ 'SKIP' AND NOT pnlPositive → 1  -- Cảnh báo đúng
  WHEN vote = 'SKIP' AND NOT pnlPositive → 1  -- Đúng khi từ chối
  ELSE 0
END
```

## Rate Limit Protection

| Mechanism | Chi tiết |
|-----------|---------|
| Position cache | 10s TTL trong Scanner, shared toàn pipeline |
| Cache invalidation | Sau khi trade mới thành công |
| Reconciler delay | 300ms giữa mỗi closed trade reconcile |
| ccxt enableRateLimit | Tự động quản lý rate limit |
| Stale cache fallback | Trả data cũ nếu API call fail |

## SL Safety (Golden Rule #1)

```
SL đặt thất bại → retry 3 lần (delay 1s giữa retries)
  → Vẫn fail → emergency close position bằng market order
  → return { success: false, error: "SL failed" }
  → Trade KHÔNG được record (không có SL = không trade)
```

## `/performance` Command

Hiển thị:
- **Trade stats**: total, win/loss, win rate, avg PnL, total PnL
- **Open trades**: symbol, side, entry, gate score
- **Agent accuracy**: per-agent votes, correct/wrong/pending, win rate
- **Daily stats**: trade count, PnL

## Performance Injection

Mỗi MarketBrief được inject `performanceContext` string trước khi AI analyze:
- Overall stats (win rate, avg PnL)
- Symbol-specific stats
- Best/worst agent by accuracy
- Recent 3 trades for symbol

Token overhead: ~200-300 tokens/symbol (chấp nhận được).

## Trade ID Convention

`trade.id = sessionId` (e.g. `sg_1707000000000_abc`)
- Dùng chung cho `trades.id` VÀ `agent_performance.trade_id`
- Đảm bảo FK integrity cho JOIN queries
