# Market Data Cache Architecture

> Cache-Aside Pattern — lru-cache (L1 memory) + PostgreSQL (L2 source of truth)

---

## Problem Statement

Market data từ exchange có các đặc điểm:

1. **Shared** — cùng một symbol + timeframe → data giống nhau cho mọi worker
2. **Expensive** — mỗi API call tốn 100ms-2s, rate limit giới hạn
3. **Duplicate** — Scanner, EntryWorker, PositionWorker đều fetch OHLCV cùng symbols
4. **Volatile** — candle mới, OI mới → data cũ cần TTL chặt

Nếu không có cache:
- Scanner cycle: 30 symbols × 6 data types × 4 timeframes = **720 API calls**
- EntryWorker cycle: 2 predictions × 6 types × 4 timeframes = **48 API calls** (trùng Scanner)
- Total per cycle: **~800 calls** → Binance rate limit → HTML response → cascade failure

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│                    Workers                                │
│  ScannerWorker  EntryWorker  PositionWorker               │
└───────────────────────┬─────────────────────────────────┘
                        │
               ┌────────▼────────┐
               │ MarketDataStore  │  ← Centralized cache layer
               │                  │
               │  get(type, sym)  │
               │  invalidate(key) │
               └────┬────────┬────┘
                    │        │
          ┌─────────▼─┐  ┌──▼──────────┐
          │ L1: Memory │  │ L2: Postgres │
          │ lru-cache  │  │ hypertable   │
          │ < 1ms      │  │ ~10ms        │
          └───────────┘  └─────────────┘
                    │
          ┌─────────▼──────────┐
          │ L3: Exchange       │
          │ Binance/Bybit/OKX  │
          │ 100ms - 2s         │
          └────────────────────┘
```

## Cache-Aside Flow

```
get(type, symbol, options):
  1. L1 hit + TTL valid?  → return (< 1ms)
  2. L1 miss → L2 hit + fresh enough? → populate L1 + return (~10ms)
  3. L2 miss → L3 fetch from exchange → write L2 → populate L1 → return
  4. Dedup lock: nếu step 3 đang chạy → join same Promise
```

## Data Classification

### Persist to PostgreSQL (L2 — source of truth)

| Data Type | Why Persist | Retention |
|-----------|-------------|-----------|
| OHLCV candles | Indicator calc, backtest, learning | 7 days (1m), 90 days (1h+) |
| Open Interest | Trend analysis, AI evidence | 30 days |
| Funding rates | Cost calculation | 90 days |
| Liquidations | Pattern detection | 30 days |

### Memory only (L1 — không persist)

| Data Type | Why Not Persist | TTL |
|-----------|-----------------|-----|
| Ticker (bid/ask) | Stale sau 1s, vô ích khi restart | 1s |
| Orderbook snapshot | Stale sau 5s, vô ích khi restart | 5s |
| Dedup locks | Transient, chỉ dùng trong flight | Request lifetime |
| MarketBrief | Per-cycle, không reuse | Cycle lifetime |

## Memory Budget

```
lru-cache config:
  maxEntries: 10,000
  maxSize: 50 MB
  sizeCalculation: JSON.stringify(value).length

Worst case:
  1000 symbols × 6 types × 4 timeframes = 24,000 potential keys
  Nhưng chỉ latest candle cached (không phải 300 candles)
  → ~100 bytes/entry × 10,000 entries = ~1 MB
  → 50 MB cap = safe buffer

OHLCV full history: PostgreSQL (không giới hạn memory)
```

## TTL per Data Type

| Data Type | L1 TTL (memory) | L2 TTL (PostgreSQL) | Invalidate By |
|-----------|-----------------|---------------------|---------------|
| Ticker | 1s | Không persist | WebSocket push |
| Orderbook | 5s | Không persist | WebSocket push |
| OHLCV 1m | 60s | 7 days | New candle closed |
| OHLCV 5m | 5min | 30 days | New candle closed |
| OHLCV 15m | 15min | 30 days | New candle closed |
| OHLCV 1h | 1h | 90 days | New candle closed |
| OHLCV 4h | 4h | 90 days | New candle closed |
| OpenInterest | 5min | 30 days | Timer |
| FundingRate | 8h | 90 days | Timer |
| Liquidations | 1min | 30 days | Timer |

## Database Schema

```sql
CREATE TABLE market_data_cache (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    symbol TEXT NOT NULL,
    data_type TEXT NOT NULL,       -- 'ohlcv_1m', 'open_interest', 'funding'
    candle_time TIMESTAMPTZ,       -- NULL cho non-time-series data
    data JSONB NOT NULL,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(symbol, data_type, candle_time)
);

CREATE INDEX idx_market_data_lookup
    ON market_data_cache (symbol, data_type, candle_time DESC)
    WHERE candle_time IS NOT NULL;

CREATE INDEX idx_market_data_expiry
    ON market_data_cache (expires_at);

-- Auto-cleanup: chạy periodic job xóa expired
-- hoặc dùng pg_cron: DELETE FROM market_data_cache WHERE expires_at < NOW();
```

## Deduplication

Khi nhiều workers cùng request cùng data trong cùng thời điểm:

```typescript
// Promise sharing — chỉ 1 request thật sự đến exchange
private locks = new Map<string, Promise<any>>();

async get(key: string): Promise<any> {
    const pending = this.locks.get(key);
    if (pending) return pending;  // Join same fetch

    const fetchPromise = this.fetchFromExchange(key)
        .finally(() => this.locks.delete(key));  // Cleanup khi done

    this.locks.set(key, fetchPromise);
    return fetchPromise;
}
```

## Usage Example

```typescript
// Worker code — KHÔNG gọi adapter trực tiếp
const store = MarketDataStore.getInstance();

// Fetch OHLCV — tự động cache + dedup
const candles = await store.get('ohlcv', 'BTCUSDT', {
    timeframe: '1h',
    limit: 300,
    ttlMs: 3_600_000,  // 1 hour
});

// Fetch OI — tự động cache + dedup
const oi = await store.get('openInterest', 'BTCUSDT', {
    ttlMs: 300_000,  // 5 minutes
});

// Invalidate khi cần force refresh
store.invalidate('ohlcv:BTCUSDT:1h');
```

## Implementation Files

| File | Purpose |
|------|---------|
| `backend/src/market/marketDataStore.ts` | MarketDataStore class (lru-cache + PostgreSQL) |
| `backend/src/db/migrations/013-market-data-cache.sql` | Schema migration |
| `backend/src/adapters/types.ts` | Interface mở rộng |
| `backend/src/dataFilter/scanner.ts` | Consumer — refactor dùng store |

## Dependencies

```bash
npm install lru-cache
```

## Cold Start Behavior

Khi system restart → cache trống → cần staggered warmup:

```
1. Scanner cycle bắt đầu
2. SymbolFilter chạy trước (nhẹ — chỉ ticker)
3. Với symbols pass filter → fetch OHLCV theo batch (10 symbols/batch, 500ms gap)
4. Populate L1 + L2
5. Worker khác dùng cache → 0 API calls thêm
```
