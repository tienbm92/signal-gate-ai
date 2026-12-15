# Exchange API Reliability Patterns

> **Question:** "Exchange API trả về kết quả khác nhau giữa các calls — làm sao đảm bảo system hoạt động đúng?"
> **Scope:** Patterns để handle exchange API inconsistency, rate limits, và network failures

---

## Problem

Exchange APIs (đặc biệt Binance Futures) **KHÔNG guarantee consistency** giữa các calls liên tiếp. Hiện tượng đã quan sát trong production:

| Hiện tượng | Impact |
|-----------|--------|
| `fetchOpenPositions()` → 1 position, 10s sau → 0 positions | PositionWorker báo "MISSING", force close sai |
| `fetchMyTrades(since=X)` → 0 trades (date quá xa) | TradeHistorySync không sync được gì |
| `setLeverage(49x)` → rejected (symbol max = 20x) | Entry fail, position không được tạo |
| `closePosition(reduceOnly)` → "ReduceOnly rejected" | Orphaned position không thể close |
| Rate limit 429 → retry ngay → lại 429 | Cascade failure |

---

## Pattern 1: Retry với Backoff cho Critical Operations

**Áp dụng cho:** Fetch positions, fetch trades, close positions

```typescript
async function withRetry<T>(
  operation: () => Promise<T>,
  options: { maxRetries: number; baseDelayMs: number; label: string }
): Promise<T | null> {
  const { maxRetries = 3, baseDelayMs = 10000, label } = options;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const result = await operation();
      return result;
    } catch (err) {
      if (attempt < maxRetries) {
        logWarn(`[Retry] ${label}: attempt ${attempt} failed, retrying in ${baseDelayMs / 1000}s...`);
        await sleep(baseDelayMs);
      } else {
        logError(`[Retry] ${label}: all ${maxRetries} attempts failed`);
        return null;
      }
    }
  }
  return null;
}

// Usage:
const positions = await withRetry(
  () => adapter.fetchOpenPositions(),
  { maxRetries: 3, baseDelayMs: 10000, label: 'fetchOpenPositions' }
);

if (positions === null) {
  // All retries failed — set flag, skip force-close actions
  exchangeApiUnstable = true;
  return;
}
```

**Delay recommendations:**
| Operation | Base Delay | Max Retries |
|-----------|-----------|-------------|
| fetchOpenPositions | 10s | 3 |
| fetchMyTrades | 5s | 2 |
| closePosition | 3s | 3 |
| setLeverage | 2s | 1 |

---

## Pattern 2: Cross-Validation cho Critical Results

**Áp dụng cho:** Khi kết quả API call ảnh hưởng đến decision quan trọng (force close, recover position)

```typescript
async function validatedFetchPositions(adapter: ExchangeAdapter): Promise<Position[] | null> {
  // First call
  const result1 = await adapter.fetchOpenPositions();

  // If result is 0 but we expect positions — double check
  if (result1.length === 0) {
    await sleep(5000);  // 5s gap
    const result2 = await adapter.fetchOpenPositions();

    if (result2.length === 0) {
      // Third confirmation
      await sleep(5000);
      const result3 = await adapter.fetchOpenPositions();
      return result3;  // Trust 3rd call if all 3 say 0
    }

    return result2;  // Inconsistent — use latest
  }

  return result1;  // Non-zero result — trust it
}
```

**Rule:** KHÔNG bao giờ force close hoặc recover position dựa trên 1 API call duy nhất khi kết quả là 0 hoặc empty.

---

## Pattern 3: Circuit Breaker cho Rate Limit

**Áp dụng cho:** Tất cả exchange API calls

```typescript
class ExchangeCircuitBreaker {
  private failures = 0;
  private lastFailureTime = 0;
  private state: 'CLOSED' | 'OPEN' | 'HALF_OPEN' = 'CLOSED';

  async execute<T>(operation: () => Promise<T>): Promise<T> {
    if (this.state === 'OPEN') {
      const cooldown = Math.min(this.failures * 10000, 60000);  // 10s × failures, max 60s
      if (Date.now() - this.lastFailureTime < cooldown) {
        throw new Error('Circuit breaker OPEN — exchange rate limited');
      }
      this.state = 'HALF_OPEN';  // Allow one test request
    }

    try {
      const result = await operation();
      this.onSuccess();
      return result;
    } catch (err) {
      if (err.type === 'RATE_LIMIT') {
        this.onRateLimit();
      }
      throw err;
    }
  }

  private onSuccess() {
    this.failures = 0;
    this.state = 'CLOSED';
  }

  private onRateLimit() {
    this.failures++;
    this.lastFailureTime = Date.now();
    this.state = 'OPEN';
  }
}
```

---

## Pattern 4: Graceful Degradation cho Leverage

**Áp dụng cho:** Set leverage trước khi entry

```typescript
async function safeSetLeverage(
  adapter: ExchangeAdapter,
  symbol: string,
  requestedLeverage: number
): Promise<number> {
  // Step 1: Get max leverage for this symbol
  const maxLev = adapter.exchange?.markets?.[symbol]?.limits?.leverage?.max;
  const safeMax = maxLev ?? 20;  // Fallback if unknown

  // Step 2: Cap requested leverage
  const actualLeverage = Math.min(requestedLeverage, safeMax);

  // Step 3: Try to set on exchange
  try {
    await adapter.setLeverage(actualLeverage, symbol);
    return actualLeverage;
  } catch (err) {
    // Step 4: If rejected, try lower values
    for (const lev of [10, 5, 3, 1]) {
      if (lev <= safeMax) {
        try {
          await adapter.setLeverage(lev, symbol);
          logWarn(`[Leverage] Capped ${requestedLeverage}x → ${lev}x for ${symbol}`);
          return lev;
        } catch {
          continue;
        }
      }
    }
    throw new Error(`Cannot set any leverage for ${symbol} (max allowed: ${safeMax}x)`);
  }
}
```

---

## Pattern 5: Cursor Safety cho Trade History Sync

**Áp dụng cho:** TradeHistorySyncV3

```typescript
// CRITICAL: Do NOT advance cursor if 0 trades fetched
if (fetchedTrades.length === 0) {
  logWarn(`[TradeHistorySync] 0 trades fetched — cursor NOT advanced`);
  // Keep cursor at current position, next cycle will retry
  return;
}

// Only advance cursor when we actually got data
const maxTimestamp = Math.max(...fetchedTrades.map(t => t.timestamp));
cursor.lastTimestamp = maxTimestamp + 1;
writeCursor(cursor);
```

**Lý do:** Nếu cursor bị advance khi 0 trades → stuck forever, không bao giờ fetch được trades thật.

---

## Pattern 6: Symbol-Level Error Isolation

**Áp dụng cho:** Batch operations (fetch prices, fetch trades)

```typescript
// Batch fetch with per-symbol error isolation
async function batchFetchPrices(symbols: string[]): Promise<Map<string, number>> {
  const results = new Map<string, number>();

  const promises = symbols.map(async (symbol) => {
    try {
      const ticker = await adapter.fetchTicker(symbol);
      results.set(symbol, ticker.last);
    } catch (err) {
      logWarn(`[BatchFetch] ${symbol}: failed — ${err.message}`);
      // Do NOT throw — other symbols should still work
    }
  });

  await Promise.allSettled(promises);
  return results;
}
```

---

## Integration Points

| Pattern | Used By | File |
|---------|---------|------|
| Retry with Backoff | ReconcileWorkerV3, PositionWorkerV3 | `workers/reconcileWorkerV3.ts` |
| Cross-Validation | ReconcileWorkerV3 | `workers/reconcileWorkerV3.ts` |
| Circuit Breaker | All exchange calls | `exchange/connectionManager.ts` |
| Graceful Leverage | EntryWorker, ExecutorV3 | `execution/executorV3.ts` |
| Cursor Safety | TradeHistorySyncV3 | `workers/tradeHistorySyncV3.ts` |
| Symbol Isolation | PositionWorkerV3, ScannerWorkerV3 | `workers/positionWorkerV3.ts` |

---

## Files

- `backend/src/exchange/connectionManager.ts` — Circuit breaker integration point
- `backend/src/adapters/crypto/binanceAdapter.ts` — Adapter implementation
- `backend/src/execution/executorV3.ts` — Leverage setting
- `backend/src/workers/reconcileWorkerV3.ts` — Position reconciliation
- `backend/src/workers/tradeHistorySyncV3.ts` — Trade history sync
