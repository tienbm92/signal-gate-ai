# Data Layer Module — dataLayer/

> Data orchestration, TTL caching, news collection, background polling.
> 7 files — hoàn toàn tách biệt khỏi agents, chỉ cung cấp `DataPackage`.

---

## Files

| File | Lines | Mô tả |
|------|:-----:|--------|
| `dataCache.ts` | 212 | Generic TTL cache: `DataCache<T>` + `DataCacheManager<T>` |
| `dataOrchestrator.ts` | 293 | Pipeline coordinator: Global → Screen → Symbol → Portfolio → Assemble |
| `globalContext.ts` | 251 | BTC reference + Fear&Greed + news + sectors |
| `symbolContext.ts` | 350 | Per-symbol: multi-TF candles, indicators, funding, orderbook, news |
| `newsCollector.ts` | 279 | CryptoPanic API client (free tier 50 req/h) |
| `telegramCollector.ts` | 358 | Telegram web scraping (không cần bot membership) |
| `newsBackgroundService.ts` | 287 | Background polling: CryptoPanic 2m + Telegram 1m |

---

## DataOrchestrator

Entry point mỗi scan cycle — trả về `DataPackage`.

```typescript
class DataOrchestrator {
    // Main method — full data pipeline
    async collectDataPackage(): Promise<DataPackage>

    // Light refresh — chỉ re-fetch stale caches
    async refreshStaleOnly(): Promise<DataPackage>

    // Force re-collect everything
    async forceRefreshAll(): Promise<void>

    // Expose exchange cho external use
    get exchangeInstance: ccxt.Exchange
}
```

### Symbol Screener (Code-based, $0)

```
fetchTickers() → score each:
    score = volumeSpike × 0.4 + |priceChange| × 0.6
    always include: BTC + symbols có open positions
    → top N ranked
```

---

## DataCache System

### `DataCache<T>` — Single Entry

```typescript
const btcCache = new DataCache<BtcReference>({
    ttlSeconds: 300,      // 5 phút
    minIntervalSeconds: 60, // Không fetch lại trong 1 phút
    label: 'btc-reference'
});

// Tự fetch khi stale
const btc = await btcCache.get(
    () => fetchBtcFromExchange(), // fetcher function
    false                          // eventTrigger bypass TTL?
);
```

### `DataCacheManager<T>` — Multi-Key

```typescript
const candleCache = new DataCacheManager<CandleData[]>(candlePolicy);

// Auto-create cache per key
const ethCandles = await candleCache.get(
    'ETHUSDT:4h',
    () => exchange.fetchOHLCV('ETH/USDT:USDT', '4h')
);
```

### Default Policies

| Key | TTL | Min Interval |
|-----|-----|-------------|
| `btcReference` | 5m | 60s |
| `news` | 10m | 2m |
| `fearGreed` | 4h | 1h |
| `sectorPerformance` | 1h | 10m |
| `fundingRates` | 15m | 5m |
| `candles` | 60s | 10s |
| `openInterest` | 5m | 60s |
| `portfolio` | 30s | 10s |

---

## GlobalContext Collector

Thu thập 1 lần/cycle, share cho all symbols.

| Data Source | API | Cache TTL |
|-------------|-----|----------|
| BTC Reference | ccxt fetchOHLCV 4h + 1h | 5m |
| Fear & Greed | alternative.me (free, no key) | 4h |
| News | NewsCollector → CryptoPanic | 10m |
| Sectors | Placeholder (Phase 2) | — |

Output: `GlobalContext` { btc, sentiment, news, sectors, assembledAt }

---

## SymbolContext Collector

Per-symbol, sequential với 500ms delay.

| Data | Source | Cache |
|------|--------|-------|
| Primary candles + indicators | ccxt fetchOHLCV | 60s |
| Multi-TF snapshots | ccxt fetchOHLCV per TF | 60s |
| Entry TF candles | ccxt fetchOHLCV (optional) | 60s |
| Funding rate | ccxt fetchFundingRate | 5m |
| Orderbook imbalance | ccxt fetchOrderBook(10) | 60s |
| 24h volume/change | Từ ticker data | 60s |
| Symbol news | Filter từ global news | 10m |

---

## News Pipeline

### CryptoPanic (`newsCollector.ts`)

| Field | Value |
|-------|-------|
| API | `cryptopanic.com/api/v1/posts/` |
| Rate Limit | 50 req/h (free tier) |
| Config | `my-settings.yaml` → `cryptoPanicKey` |
| Sentiment | Derived từ votes: `positive / (positive + negative)` |
| Impact | Engagement thresholds: ≥20 = HIGH, ≥5 = MEDIUM |
| Global detect | Keywords: SEC, Fed, ETF, Bitcoin, regulation... |

### Telegram (`telegramCollector.ts`)

| Field | Value |
|-------|-------|
| Method | Web scrape `https://t.me/s/<channel>` (public preview) |
| Auth | KHÔNG cần bot membership |
| Config | `my-settings.yaml` → `telegram.channels[]` |
| Parse | Regex: `data-post`, `datetime`, message text |
| Sentiment | Keyword-based (VI + EN): mua/bán/pump/dump/sập/tăng/giảm... |
| Symbol extract | Pattern: `$BTC`, `BTCUSDT`, coin names → mapping |
| Tracking | `lastSeenPostId` per channel — chỉ fetch mới |

### Background Service (`newsBackgroundService.ts`)

| Field | Value |
|-------|-------|
| CryptoPanic poll | Mỗi 2 phút |
| Telegram poll | Mỗi 1 phút |
| Design | `setTimeout` chain (không `setInterval`) |
| Dedup | Normalized title: lowercase + strip non-alpha + first 80 chars |
| Breaking | Callback khi HIGH impact → trigger PositionTracker |
| Cache limit | Max size + expiry (configurable) |
| Lifecycle | `start()` / `stop()` / `dispose()` |

---

## Key Types (`types/data.ts`)

```typescript
interface DataPackage {
    global: GlobalContext;
    symbols: SymbolContext[];
    portfolio: PortfolioState;
    recentPerformance?: {
        totalTrades: number;
        winRate: number;
        avgPnlPct: number;
        bestStrategy?: string;
        worstStrategy?: string;
    };
    metadata: { assembledAt: number, symbolCount, dataFreshness };
}

interface NewsItem {
    title: string;
    source: 'cryptopanic' | 'telegram' | 'custom';
    scope: 'global' | 'symbol';
    symbols: string[];
    sentiment: 'bullish' | 'bearish' | 'neutral';
    impact: 'high' | 'medium' | 'low';
    publishedAt: string;
    url?: string;
}

interface CachePolicy {
    ttlSeconds: number;
    minIntervalSeconds: number;
    label: string;
}
```
