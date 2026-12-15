# Data Flow — DataLayer Architecture

> DataLayer quản lý toàn bộ data pipeline: caching, thu thập context toàn cục/per-symbol, news collection.
> Module này hoàn toàn tách biệt khỏi agents — chỉ cung cấp `DataPackage`.

---

## 1. Overview

```
src/dataLayer/
├── dataCache.ts              # TTL cache engine (generic)
├── dataOrchestrator.ts       # Data pipeline coordinator
├── globalContext.ts           # BTC + Fear&Greed + news + sectors
├── symbolContext.ts           # Per-symbol technicals + market data
├── newsCollector.ts           # CryptoPanic API client
├── telegramCollector.ts       # Telegram web scraping
└── newsBackgroundService.ts   # Background polling manager
```

---

## 2. Data Pipeline

```
DataOrchestrator.collectDataPackage()
    │
    ├── 1. GlobalContextCollector.collect()    ← 1 lần/cycle
    │       ├── fetchBtcReference()            BTC 4h+1h candles → price, RSI, trend
    │       ├── fetchSentiment()               alternative.me Fear&Greed API
    │       ├── fetchNews()                    → NewsCollector (CryptoPanic)
    │       └── fetchSectors()                 placeholder (Phase 2)
    │
    ├── 2. Symbol Screening                    ← code-based, $0 AI cost
    │       fetchTickers() → score: volume×0.4 + change×0.6
    │       always-include: BTC + open positions
    │       → top N ranked symbols
    │
    ├── 3. SymbolContextCollector.collectMultiple()  ← per symbol
    │       ├── collectTechnicals()            primary + confirm + entry + multiTF candles
    │       ├── collectMarketData()            funding, OI, orderbook, volume
    │       └── filterSymbolNews()             lọc news global cho symbol
    │
    ├── 4. Portfolio State                     ← account snapshot
    │       fetchBalance(), fetchPositions()
    │       → balance, margins, PnL hôm nay
    │
    └── 5. Assemble DataPackage
            global + symbols[] + portfolio + metadata
```

---

## 3. Cache System (`DataCache<T>`)

### Single-Entry Cache

| Method | Mô tả |
|--------|--------|
| `get(fetcher, eventTrigger?)` | Tự fetch khi stale, stale-while-revalidate |
| `peek()` | Đọc data hiện tại (có thể stale) |
| `isFresh()` | Check TTL |
| `ageSeconds()` | Tuổi data |
| `invalidate()` | Force expire |
| `forceRefresh()` | Invalidate + fetch lại ngay |
| `updatePolicy()` | Update TTL runtime |

### Multi-Key Cache (`DataCacheManager<T>`)

Quản lý Map of `DataCache` theo dynamic key (vd: `candles:ETHUSDT:4h`).

| Method | Mô tả |
|--------|--------|
| `get(key, fetcher)` | Auto-create cache per key |
| `invalidateAll()` | Clear tất cả |
| `pruneStale()` | Xóa entries quá cũ |
| `freshnessReport()` | Report age từng key |

### Default Cache Policies

| Data | TTL | Min Interval | Ghi chú |
|------|-----|-------------|---------|
| BTC Reference | 5 phút | 60s | Hardcoded `BTC/USDT:USDT` |
| News | 10 phút | 2 phút | CryptoPanic rate limit 50 req/h |
| Fear & Greed | 4 giờ | 1 giờ | API cập nhật 1 lần/ngày |
| Candles | 60s | 10s | Per symbol + timeframe |
| Portfolio | 30s | 10s | Balance + positions |

---

## 4. GlobalContext

Thu thập 1 lần mỗi cycle, share cho tất cả symbols.

| Component | Source | Output |
|-----------|--------|--------|
| BTC Reference | ccxt fetchOHLCV 4h + 1h | price, change1h/4h/24h, RSI, trend, dominance |
| Sentiment | alternative.me API | fearGreedIndex (0-100), label |
| News | NewsCollector → CryptoPanic | NewsItem[] (global scope) |
| Sectors | Placeholder | Phase 2 |

---

## 5. SymbolContext

Thu thập per-symbol — sequential với 500ms delay (rate limit).

| Component | Data |
|-----------|------|
| **Technicals** | Primary candles + indicators (RSI, EMA, MACD, BB, ADX), multiTF snapshots, entry TF candles |
| **Market Data** | Funding rate, OI change, orderbook imbalance, 24h volume/change |
| **News** | Filter global news cho symbol này, tính sentiment score |

---

## 6. News Pipeline

### CryptoPanic (`NewsCollector`)

- **API**: `cryptopanic.com/api/v1/posts/` (free tier: 50 req/h)
- **Config**: API key trong `my-settings.yaml` → `cryptoPanicKey`
- **Filters**: `rising`, `hot`, `bullish`, `bearish`, `important`
- **Sentiment**: Derived từ votes (positive/negative ratio)
- **Impact**: Derived từ engagement (≥20 = high, ≥5 = medium)
- **Global detection**: Keywords (SEC, Fed, ETF...) + only-majors heuristic

### Telegram (`TelegramCollector`)

- **Method**: Web scraping `https://t.me/s/<channel>` — KHÔNG cần bot membership
- **Config**: channels list trong `my-settings.yaml` → `telegram.channels`
- **Sentiment**: Keyword-based (vi + en): mua/bán/tăng/giảm/sập/pump/dump...
- **Impact**: Urgency keywords (khẩn cấp, breaking, alert, warning...)
- **Symbol extraction**: `$BTC`, `BTCUSDT`, coin name → symbol mapping

### Background Service (`NewsBackgroundService`)

- **Polling**: CryptoPanic mỗi 2 phút, Telegram mỗi 1 phút
- **Design**: `setTimeout` chain (không `setInterval`) — avoids timer accumulation
- **Dedup**: Normalized title (lowercase, strip non-alpha, first 80 chars)
- **Breaking news**: Callback khi phát hiện HIGH impact news → trigger AI eval
- **Lifecycle**: `start()` / `stop()` / `dispose()`

---

## 7. DataPackage (Output Type)

```typescript
interface DataPackage {
    global: GlobalContext;           // BTC + sentiment + news
    symbols: SymbolContext[];        // Per-symbol technicals + market
    portfolio: PortfolioState;       // Balance + positions + PnL
    recentPerformance?: string;      // Performance summary cho AI
    metadata: {
        assembledAt: string;
        symbolCount: number;
        dataFreshness: Record<string, number>;
    };
}
```

→ Type definitions đầy đủ: `src/types/data.ts`
→ Module chi tiết: [../modules/data-layer.md](../modules/data-layer.md)
