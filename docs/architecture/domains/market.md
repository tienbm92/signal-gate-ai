# Market Domain — L1 Regime + L2 Direction

> **Question:** "Market đang ở trạng thái gì?"
> **Responsibility:** Assess market risk + direction
> **Config scope:** Evidence weights, thresholds

---

## Sub-Domain 1: Market Regime (L1)

### Purpose
Detect if market is in a high-risk state.

### Evidence — 7 indicators (noisy-OR)

| # | Evidence | Weight | P(risk) cao nhất | Trigger |
|---|----------|--------|-----------------|---------|
| 1 | Regime Type | 0.20 | 0.80 | CRASH / BUBBLE |
| 2 | ATR Spike | 0.15 | 0.70 | ATR > 2× avg |
| 3 | ADX Extreme | 0.10 | 0.60 | ADX > 50 |
| 4 | Volume Anomaly | 0.15 | 0.65 | Volume > 3× avg |
| 5 | Funding Rate | 0.15 | 0.70 | Funding > 0.1% or < -0.1% |
| 6 | OI Change 1h | 0.10 | 0.60 | OI change > 5% |
| 7 | Correlation Break | 0.15 | 0.65 | BTC correlation < 0.3 |

### Config (per user)

```json
{
  "mfr": {
    "evidence": {
      "regime_type": { "weight": 0.20, "enabled": true },
      "atr_spike": { "weight": 0.15, "enabled": true },
      "adx_extreme": { "weight": 0.10, "enabled": true },
      "volume_anomaly": { "weight": 0.15, "enabled": true },
      "funding_rate": { "weight": 0.15, "enabled": true },
      "oi_change": { "weight": 0.10, "enabled": true },
      "correlation_break": { "weight": 0.15, "enabled": true }
    },
    "thresholds": {
      "low": 0.25,
      "moderate": 0.45,
      "elevated": 0.45,
      "high": 0.65
    }
  }
}
```

### Output

```typescript
interface MFRResult {
  totalRisk: number;      // P(risk) ∈ [0,1]
  label: 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH';
  adjustment: number;     // Score adjustment for Gate
  evidence: EvidenceResult[];
}
```

---

## Sub-Domain 2: Market Direction (L2)

### Purpose
Determine BTC trend direction.

### Evidence — 5 BTC-centric (noisy-OR, independent bullish/bearish)

| # | Evidence | Weight | P(bull) cao nhất | P(bear) cao nhất |
|---|----------|--------|-----------------|-----------------|
| 1 | BTC EMA Trend | 0.25 | EMA50>EMA200+above: 0.75 | EMA50<EMA200+below: 0.75 |
| 2 | BTC 4h Change | 0.20 | +4h > +2%: 0.70 | +4h < -2%: 0.70 |
| 3 | RSI Momentum | 0.20 | RSI>55+rising: 0.70 | RSI<45+falling: 0.70 |
| 4 | Orderbook Imbalance | 0.15 | Bid>Ask 1.5×: 0.65 | Ask>Bid 1.5×: 0.65 |
| 5 | Funding Rate Bias | 0.10 | Negative funding: 0.60 | Positive funding: 0.60 |

### Config (per user)

```json
{
  "direction": {
    "evidence": {
      "btc_ema": { "weight": 0.25 },
      "btc_4h_change": { "weight": 0.20 },
      "rsi_momentum": { "weight": 0.20 },
      "orderbook_imbalance": { "weight": 0.15 },
      "funding_rate": { "weight": 0.10 }
    },
    "thresholds": {
      "conflict_min": 0.45,
      "neutral_max": 0.15,
      "signal_min": 0.35
    }
  }
}
```

### Output

```typescript
interface DirectionResult {
  probBullish: number;
  probBearish: number;
  netDirection: number;   // ∈ [-1, +1]
  label: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'CONFLICT';
  confidence: number;
}
```

---

## Market Data Cache — Shared per Exchange

> **Rule:** Market data là **shared resource** — fetch once per exchange, reuse cho tất cả users trên exchange đó.

### Tại sao phải reuse

Market data (BTC klines, funding rate, OI...) là dữ liệu khách quan — không phụ thuộc user config. Fetch 10 lần cho 10 user = waste rate limit + tăng latency.

### Scope

| Dimension | Scope | Giải thích |
|-----------|-------|------------|
| **Per exchange** | ✅ Separate | Binance data ≠ Bybit data (giá, orderbook khác nhau) |
| **Per timeframe** | ✅ Separate | 15m klines ≠ 4h klines |
| **Per user** | ❌ Không | Raw data giống nhau cho mọi user trên cùng exchange |
| **Per cycle** | ✅ TTL | Cache invalidation mỗi cycle (~5-15 phút) |

### Data flow

```
Cycle tick
    │
    ▼
┌─────────────────────────────────┐
│  Market Data Cache (per exchange)│
│  Fetch ONCE:                     │
│    BTC/ETH/SOL klines (15m,1h,4h)│
│    Funding rate                  │
│    Orderbook (BTC depth)         │
│    Open interest                 │
│    Fear & Greed index            │
│  TTL: 1 cycle                    │
└───────────────┬─────────────────┘
                │ Shared raw data
       ┌────────┼────────┐
       ▼        ▼        ▼
     User A   User B   User C
     config A config B config C
       │        │        │
       ▼        ▼        ▼
   Market   Market   Market
   Domain   Domain   Domain
       │        │        │
       ▼        ▼        ▼
   State A  State B  State C
   (khác nhau vì config khác nhau)
```

### Key distinction — AI cần nhớ

| Layer | Shared? | Ví dụ |
|-------|---------|-------|
| **Raw market data** | ✅ Shared per exchange | BTC 15m kline từ Binance |
| **User config** | ❌ Per user | Evidence weights, thresholds |
| **Domain output** | ❌ Per user | MFRResult, DirectionResult |

> **Same raw data + Different config → Different MarketState**

### Cache structure (implementation)

```typescript
interface MarketDataCache {
  exchange: string;        // 'binance', 'bybit', ...
  fetchedAt: number;       // epoch ms
  ttl: number;             // cycle interval ms
  klines: Record<string, Candle[][]>;  // symbol → timeframe → candles
  fundingRates: Record<string, number>; // symbol → rate
  openInterest: Record<string, number>; // symbol → OI
  orderbooks: Record<string, OrderBook>; // symbol → book
  fearGreed: { value: number; label: string };
}
```

### Cache invalidation

```
IF (now - cache.fetchedAt) > TTL → fetch new data
ELSE → return cached data
```

---

## Combined Output (MarketState)

```typescript
interface MarketState {
  risk: MFRResult;
  direction: DirectionResult;
}
```

## MarketBrief — Context cho L4 Decision

MarketBrief là snapshot thị trường để Decision Domain dùng làm evidence (L4 Evidence 3-5):

```typescript
interface MarketBrief {
  volumeRatio: number;          // currentVolume / avgVolume(20)
  ema50: number;                // EMA 50 period
  ema200: number;               // EMA 200 period
  distEma50: number;            // |price - EMA50| / price
  distEma200: number;           // |price - EMA200| / price
  adx: { '15m': number; '1h': number; '4h': number };
  trendBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  atr: { '15m': number; '1h': number; '4h': number };
}
```

**Source:** MarketBrief được build từ Shared Market Data Cache — không fetch thêm, chỉ aggregate từ cached data.

## Used By

- **Decision Domain** — Regime Risk Gate (L4), Signal Alignment (L4), Market Brief evidence
- **Signal Domain** — Gate scoring adjustment (L3)
- **Entry Domain** — Market trend filter Tier 0 (L5)
