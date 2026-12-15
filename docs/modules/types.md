# Types Reference — types/

> TypeScript interfaces dùng làm contracts giữa modules.
> **Type-first**: Define types TRƯỚC khi implement. Mọi module communicate qua types này.

---

## Files

| File | Lines | Key Types |
|------|:-----:|-----------|
| `config.ts` | 223 | `AppConfig`, `SafetyConfig`, `TradeMode`, `TradeModePreset` |
| `agent.ts` | 115 | `AgentVote`, `GateOutput`, `TradeDecision`, `VotingResult` |
| `market.ts` | 193 | `MarketBrief`, `IndicatorData`, `OpenPosition`, `CandleData` |
| `data.ts` | 217 | `DataPackage`, `GlobalContext`, `SymbolContext`, `NewsItem` |

---

## `types/config.ts` — Config Types

### AppConfig (root)

```typescript
interface AppConfig {
    system: SystemConfig;                      // name, version
    llm: LLMConfig;                            // requestTimeout, maxRetries
    agents: Record<string, AgentYamlConfig>;   // Agent definitions
    discussion: DiscussionConfig;              // Thresholds, rounds
    scanner: ScannerConfig;                    // Symbols, timeframes, triggers
    trading: TradingConfig;                    // Execution mode, safety
    discord: DiscordConfig;                    // Webhook URLs
    monitor: MonitorConfig;                    // Alert conditions
    exchange: ExchangeConfig;                  // API keys, testnet
    agentModelOverrides: Record<string, string>; // my-settings agent_models
    tradeMode: TradeMode;                      // low | middle | high | veryHigh
    dataLayer: DataLayerConfig;                // Cache TTL, screener
    cryptoPanicKey: string;                    // CryptoPanic API key
    telegram: TelegramConfig;                  // Channels, poll interval
}
```

### SafetyConfig

| Field | Type | Default | Mô tả |
|-------|------|---------|--------|
| `maxOpenPositions` | number | 3 | Max positions đồng thời |
| `maxPositionPct` | number | 5 | Max % portfolio/trade |
| `maxLeverage` | number | 5 | Leverage cap |
| `stopLossRequired` | boolean | true | SL bắt buộc — Golden Rule #1 |
| `dailyLossLimitPct` | number | 3 | Dừng trade khi thua quá % |
| `maxTradesPerDay` | number | 10 | Tránh over-trading |
| `testnetFirst` | boolean | true | Default testnet |

### TradeMode

```typescript
type TradeMode = 'low' | 'middle' | 'high' | 'veryHigh';
```

| Mode | Primary TF | Confirm TF | Entry TF | Cycle Delay | Trades/ngày |
|------|-----------|-----------|---------|------------|------------|
| `low` | 4h | 1d | — | 120s | 1-2 |
| `middle` | 4h | 1d | 15m | 60s | 1-3 |
| `high` | 15m | 4h | — | 30s | 3-8 |
| `veryHigh` | 15m | 1h | — | 15s | 10-30 ⚠️ |

---

## `types/agent.ts` — Agent Types

### TradeDecision (output cuối pipeline)

| Field | Type | Mô tả |
|-------|------|--------|
| `sessionId` | string | Session tracking |
| `symbol` | string | Symbol to trade |
| `action` | `'LONG' \| 'SHORT' \| 'SKIP'` | Hướng trade |
| `entry` | number | Entry price |
| `stopLoss` | number | Stop-loss price |
| `takeProfit` | number | Take-profit price |
| `quantity` | number | Position size |
| `leverage` | number | Leverage (max 5x) |
| `confidence` | `'HIGH' \| 'MEDIUM' \| 'LOW'` | Overall confidence |
| `consensusPct` | number | Vote consensus % |
| `agentVotes` | `AgentResponse[]` | Tất cả votes từ agents |
| `orderType` | `'market' \| 'limit'` | Order type |
| `limitPrice` | number? | Giá limit (chỉ khi orderType = 'limit') |
| `expiresAt` | number? | Limit order expiry (epoch ms, default 4h) |

### GateOutput

| Field | Type | Mô tả |
|-------|------|--------|
| `score` | number | 1-10 (< 4 SKIP, 4-6 BASIC, ≥7 PREMIUM) |
| `path` | `DiscussionPath` | `SKIP \| BASIC \| PREMIUM` |
| `reason` | string | Lý do scoring |
| `suggestedBias` | string | LONG / SHORT / NEUTRAL |
| `priority` | string | LOW / NORMAL / HIGH / URGENT |
| `keyFactors` | string[] | Key factors inắring scoring |
| `concerns` | string[] | Risk concerns |

### AgentResponse

| Field | Type | Mô tả |
|-------|------|--------|
| `agentName` | string | Tên agent |
| `emoji` | string | Agent emoji |
| `vote` | `AgentVote` | `LONG \| SHORT \| SKIP` |
| `confidence` | string | HIGH / MEDIUM / LOW |
| `analysis` | string | Vietnamese analysis text |
| `model` | string | Model used |
| `latencyMs` | number | Response time |

### VotingResult

| Field | Type | Mô tả |
|-------|------|--------|
| `action` | `AgentVote` | Majority vote |
| `agreementPct` | number | Consensus % |
| `totalVotes` | number | Total voters |
| `longVotes` / `shortVotes` / `skipVotes` | number | Per-direction counts |
| `round` | number | Voting round (1 or 2) |
| `consensusReached` | boolean | Met threshold? |

---

## `types/market.ts` — Market Data Types

### MarketBrief (input cho agents)

> JSON object chứa MỌI data agents cần. Agents KHÔNG gọi API — chỉ đọc MarketBrief.

| Field | Type | Mô tả |
|-------|------|--------|
| `type` | `'NEW_SIGNAL' \| 'POSITION_ALERT'` | Loại brief |
| `symbol` | string | Trading pair |
| `timeframe` | string | Primary timeframe |
| `triggersMatched` | string[] | Tên các triggers đạt |
| `triggersCount` | number | Số triggers matched |
| `indicators` | `IndicatorData` | RSI, EMA, MACD, BB, ADX, Stoch |
| `marketContext` | `MarketContext` | Funding, OI, orderbook, volume |
| `openPositions` | `OpenPosition[]` | Vị thế đang mở |
| `multiTf` | `TimeframeSnapshot[]?` | Multi-timeframe indicators |
| `recentCandles` | `RecentCandle[]?` | 5 candles gần nhất |
| `btcReference` | Object? | BTC price, RSI, trend |
| `entryTfCandles` | Object? | Entry TF candles (middle mode) |
| `globalNews` | `NewsItem[]?` | Tin tức chung |
| `symbolNews` | `NewsItem[]?` | Tin tức riêng symbol |
| `newsAnalysis` | `NewsAnalysisBatch?` | AI phân tích tin tức |
| `fearGreedIndex` | number? | Fear & Greed (0-100) |
| `performanceContext` | string? | Trade history cho AI |

### OpenPosition

| Field | Type | Mô tả |
|-------|------|--------|
| `symbol` | string | ccxt format (`BTC/USDT:USDT`) |
| `side` | `'LONG' \| 'SHORT'` | Direction (UPPERCASE) |
| `entry` | number | Average entry price |
| `current` | number | Current mark price |
| `pnlPct` | number | PnL % |
| `durationHours` | number | Thời gian giữ position (giờ) |
| `quantity` | number | Position size |
| `leverage` | number | Applied leverage |

---

## `types/data.ts` — DataLayer Types

### DataPackage (output của DataOrchestrator)

```typescript
interface DataPackage {
    global: GlobalContext;           // BTC + sentiment + news
    symbols: SymbolContext[];        // Per-symbol technicals + market
    portfolio: PortfolioState;       // Balance + positions + PnL
    recentPerformance?: {            // Performance history cho AI
        totalTrades: number;
        winRate: number;
        avgPnlPct: number;
        bestStrategy?: string;
        worstStrategy?: string;
    };
    metadata: {
        assembledAt: number;         // timestamp ms
        symbolCount: number;
        dataFreshness: Record<string, number>;
    };
}
```

### NewsItem

| Field | Type | Mô tả |
|-------|------|--------|
| `title` | string | Tiêu đề tin |
| `source` | string | CryptoPanic / Telegram channel |
| `publishedAt` | string | ISO timestamp |
| `sentiment` | `'bullish' \| 'bearish' \| 'neutral'` | Phân loại |
| `impact` | `'high' \| 'medium' \| 'low'` | Mức ảnh hưởng |
| `symbols` | string[] | Symbols liên quan |
| `url` | string | Link gốc |

### CachePolicy

| Field | Type | Mô tả |
|-------|------|--------|
| `ttlSeconds` | number | Max tuổi data (seconds) — hết TTL = stale |
| `minIntervalSeconds` | number | Min time giữa 2 fetches (rate limit safe) |
| `label` | string | Mô tả (for logging) |
