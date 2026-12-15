# Design Patterns — Signal Gate AI

> Patterns áp dụng cho hệ thống revamp — multi-tenant DDD trading engine

---

## Core Architecture Patterns

### 1. Adapter Pattern
**Dùng cho:** Exchange integration (Binance, Bybit, OKX)

```
ExchangeAdapter (interface)
├── getTicker(symbol) → Ticker
├── getKlines(symbol, timeframe, limit) → Candle[]
├── placeOrder(params) → OrderResult
├── setStopLoss(symbol, side, price) → OrderResult
├── closePosition(symbol, size) → OrderResult
├── getPositions() → Position[]
├── getBalance() → Balance[]
└── capabilities → ExchangeCapabilities

Implementations:
├── BinanceAdapter  → ccxt binance
├── BybitAdapter    → ccxt bybit
└── OKXAdapter      → ccxt okx
```

**Why:** Mỗi exchange có API khác nhau. Adapter chuẩn hóa interface → code core không đổi khi thêm exchange mới.

**File:** `backend/src/exchange/adapters/`

---

### 2. Repository Pattern
**Dùng cho:** Database access layer (PostgreSQL + Drizzle ORM)

```
interface Repository<T> {
  findById(id: string): Promise<T | null>
  findAll(where: Partial<T>): Promise<T[]>
  create(data: Partial<T>): Promise<T>
  update(id: string, data: Partial<T>): Promise<T>
  delete(id: string): Promise<void>
}

Implementations:
├── UserRepository
├── PositionRepository
├── TradeRepository
├── PredictionRepository
├── ConfigRepository
├── AuditRepository
└── ArchiveRepository
```

**Why:** Tách domain logic khỏi DB query. Domain gọi repository interface, không biết PostgreSQL hay Drizzle. Dễ test (mock repository), dễ migrate DB sau.

**File:** `backend/src/db/repositories/`

---

### 3. Strategy Pattern
**Dùng cho:** Per-user config presets (conservative, balanced, aggressive)

```
interface TradingStrategy {
  name: string
  entry: { tier0: ..., tier1: ..., tier2: ..., tier3: ... }
  position: { states: ..., trailing: ..., drawdown: ... }
  risk: { maxPositions: number, maxLeverage: number, ... }
  learning: { distillation: ..., retention: ... }
}

Implementations (trong config JSONB):
├── conservativeStrategy  → tight SL, low leverage, high thresholds
├── balancedStrategy      → medium SL, medium leverage
├── aggressiveStrategy    → wide SL, high leverage, low thresholds
└── customStrategy        → user-defined
```

**Why:** Mỗi user có strategy khác nhau nhưng cùng 1 engine. Strategy pattern cho phép swap config mà không đổi code.

**File:** `backend/src/config/presets.ts`

---

### 4. Pipeline Pattern (Chain of Responsibility)
**Dùng cho:** 7-layer scoring cascade, 5-tier entry confirmation

```
// Scoring pipeline
Market Domain (L1+L2) → Signal Domain (L3) → Decision Domain (L4) → Entry Domain (L5) → Position Domain (L6)

// 5-tier entry cascade
Tier 0: Market Trend Filter
  ↓ PASS
Tier 0.5: Learning Context
  ↓ PASS
Tier 1: Technical Entry
  ↓ PASS
Tier 2: Risk Filter
  ↓ PASS
Tier 3: Thesis Validation
  ↓ PASS → OrderReady

Mỗi tier có thể SKIP → pipeline dừng sớm (fail-fast)
```

**Why:** Mỗi layer/tier độc lập, dễ thêm/bỏ/sửa mà không ảnh hưởng các layer khác. Early exit tối ưu performance.

**File:** `backend/src/domains/entry/index.ts`, `backend/src/domains/scoringPipeline.ts`

---

### 5. State Machine Pattern
**Dùng cho:** Position management (8 states)

```
States: NEW → HOLD → PROFIT_ZONE → TRAIL_ACTIVE → LOCK_BE → SCALE_OUT → EMERGENCY_CLOSE → CLOSED

Transitions (allowed only):
NEW → HOLD | PROFIT_ZONE | EMERGENCY_CLOSE
HOLD → PROFIT_ZONE | TIGHTEN_SL | EMERGENCY_CLOSE
PROFIT_ZONE → TRAIL_ACTIVE | LOCK_BE | HOLD
TRAIL_ACTIVE → LOCK_BE | EMERGENCY_CLOSE | SCALE_OUT
LOCK_BE → SCALE_OUT | EMERGENCY_CLOSE
SCALE_OUT → LOCK_BE | EMERGENCY_CLOSE | CLOSED
EMERGENCY_CLOSE → CLOSED
TIGHTEN_SL → HOLD | PROFIT_ZONE | EMERGENCY_CLOSE
```

**Why:** Position có lifecycle phức tạp. State machine đảm bảo chỉ cho phép transitions hợp lệ, prevent illegal states (như HOLD → SCALE_OUT trực tiếp).

**File:** `backend/src/domains/position/stateMachine.ts`

---

### 6. Factory Pattern
**Dùng cho:** Exchange adapter creation, Connection pool

```
class ConnectionManager {
  private pool: Map<string, AdapterEntry>

  getAdapter(userId: string, exchange: string): ExchangeAdapter {
    const key = `${userId}_${exchange}`
    if (pool.has(key)) return pool.get(key).adapter  // cache hit

    // Factory: create new adapter
    const adapter = this.createAdapter(userId, exchange)
    pool.set(key, { adapter, lastUsed: Date.now() })
    return adapter
  }

  private createAdapter(userId: string, exchange: string): ExchangeAdapter {
    // 1. Query DB → encrypted API keys
    // 2. Decrypt AES-256-GCM
    // 3. Get proxy URL
    // 4. Create adapter based on exchange type
    switch (exchange) {
      case 'binance': return new BinanceAdapter({...})
      case 'bybit':   return new BybitAdapter({...})
      case 'okx':     return new OKXAdapter({...})
    }
  }
}
```

**Why:** Adapter creation phức tạp (decrypt, proxy, rate limit). Factory encapsulate logic này → worker chỉ gọi `getAdapter()`.

**File:** `backend/src/exchange/connectionManager.ts`

---

### 7. Observer Pattern
**Dùng cho:** Notifications, event-driven state changes

```
interface EventEmitter {
  on(event: string, handler: Handler): void
  off(event: string, handler: Handler): void
  emit(event: string, data: EventData): void
}

Events:
├── 'position:created'      → Telegram alert
├── 'position:state_changed' → state transition log
├── 'position:closed'       → Learning Domain trigger + Telegram alert
├── 'trade:emergency'       → Emergency notification
├── 'config:changed'        → Hot-reload signal
├── 'exchange:down'         → Admin alert
└── 'cycle:completed'       → Cycle summary notification

Handlers:
├── TelegramNotifier  → on('position:created', 'position:closed', 'trade:emergency')
├── StateLogger       → on('position:state_changed')
├── LearningEngine    → on('position:closed')
├── ConfigReloader    → on('config:changed')
└── AdminAlerter      → on('exchange:down', 'trade:emergency')
```

**Why:** Decouple position management khỏi notification. Position không biết Telegram tồn tại — chỉ emit event. Handler nào quan tâm thì subscribe. Dễ thêm notification mới (Discord, email) mà không đổi position code.

**File:** `backend/src/events/eventEmitter.ts`, `backend/src/bot/notifications/`

---

### 8. Cache-Aside Pattern (Multi-Tier)
**Dùng cho:** Market data cache — L1 memory (lru-cache) + L2 PostgreSQL (source of truth)

```typescript
class MarketDataStore {
  // L1: in-memory cache (fast, volatile)
  private l1 = new LRUCache({
    max: 10_000,
    maxSize: 50_000_000,  // 50MB
    sizeCalculation: (v) => JSON.stringify(v).length,
    ttl: 300_000,         // default 5min
  });

  // Dedup locks — prevent concurrent fetch for same key
  private locks = new Map<string, Promise<any>>();

  async get(type: string, symbol: string, options: {
    timeframe?: string;
    limit?: number;
    ttlMs?: number;
  }): Promise<any> {
    const key = `${type}:${symbol}:${options.timeframe ?? ''}`;

    // 1. L1 hit?
    const cached = this.l1.get(key);
    if (cached) return cached;

    // 2. Dedup — another request đang fetch?
    const pending = this.locks.get(key);
    if (pending) return pending;

    // 3. L2 hit (PostgreSQL)?
    const persisted = await repo.getCache(key);
    if (persisted && persisted.expiresAt > Date.now()) {
      this.l1.set(key, persisted.data, { ttl: options.ttlMs });
      return persisted.data;
    }

    // 4. L3: fetch from exchange → write L2 → populate L1
    const fetchPromise = adapter.fetch(type, symbol, options)
      .then(data => {
        this.l1.set(key, data, { ttl: options.ttlMs });
        repo.upsertCache(key, data, options.ttlMs); // fire-and-forget
        return data;
      })
      .finally(() => this.locks.delete(key));

    this.locks.set(key, fetchPromise);
    return fetchPromise;
  }
}
```

**Data classification:**

| Persist to PostgreSQL | Memory only (no persist) |
|----------------------|--------------------------|
| OHLCV candles | Ticker (stale sau 1s) |
| Open Interest | Orderbook snapshot (stale sau 5s) |
| Funding rates | Dedup locks (transient) |
| Liquidations | MarketBrief (per-cycle) |

**Why:** Market data shared giữa mọi worker. Fetch 1 lần → cache → fan-out. PostgreSQL = source of truth cho historical data, lru-cache = hot path. Dedup lock prevent concurrent fetches khi cache miss.

**File:** `backend/src/market/marketDataStore.ts`
**Doc:** [`architecture/exchange/market-data-cache.md`](architecture/exchange/market-data-cache.md)

---

### 9. Circuit Breaker Pattern
**Dùng cho:** Exchange health monitoring

```
Exchange Health States:
healthy → (3 consecutive failures) → degraded
degraded → (10 consecutive failures) → down
down → (5 minutes + 1 success) → degraded → (1 success) → healthy
degraded → (1 success) → healthy

Worker behavior:
├── healthy → normal calls
├── degraded → log warning, reduce non-critical calls
└── down → skip all predictions for this exchange
```

**Why:** Khi exchange API down, không nên retry liên tục (waste resources, trigger rate limit). Circuit breaker stop calls → wait → retry gradually.

**File:** `backend/src/exchange/healthMonitor.ts` (update `exchange_health` table)

---

### 10. Connection Pool Pattern
**Dùng cho:** Exchange adapter reuse

```
Connection Pool: Map<user_exchange, AdapterEntry>

AdapterEntry:
├── adapter: ExchangeAdapter
├── lastUsed: number
├── health: 'healthy' | 'degraded' | 'down'
└── proxy: string

Lifecycle:
├── Create → Use → ... → TTL expired (30 min) → Destroy → Recreate
├── Eviction: LRU (oldest unused removed when pool full)
└── Max connections: 100
```

**Why:** Tạo adapter mới mỗi lần = decrypt API key + connect proxy = chậm. Pool reuse adapter → giảm latency.

**File:** `backend/src/exchange/connectionManager.ts`

---

### 11. Middleware Pattern
**Dùng cho:** API Gateway (auth, rate limiting, logging)

```
Express middleware chain:

Request → CORS → JSON parsing → Auth (JWT validation) → Rate Limit → Request Logger → Route Handler

Auth middleware:
├── Extract JWT from header
├── Validate token (jose)
├── Check session not revoked
├── Attach user to request
└── If admin route → check role === 'admin'

Rate limit middleware:
├── Per-user: 60 req/min
├── Config changes: 5/min
└── Telegram messages: 30/min
```

**Why:** Cross-cutting concerns (auth, rate limit, logging) không nên nằm trong route handlers. Middleware tách biệt, reusable.

**File:** `backend/src/middleware/`

---

### 12. Cascade/Fail-Fast Pattern
**Dùng cho:** 5-tier entry confirmation

```
async function runEntryCascade(prediction, marketContext): Promise<EntryResult> {
  // Tier 0: Market Trend Filter (fastest, cheapest)
  const t0 = await tier0MarketFilter(prediction, marketContext)
  if (!t0.pass) return { pass: false, failedAt: 'tier_0', reason: t0.reason }

  // Tier 0.5: Learning Context (DB query)
  const t05 = await tier05Learning(prediction, marketContext)
  if (!t05.pass) return { pass: false, failedAt: 'tier_0.5', reason: t05.reason }

  // Tier 1: Technical Entry (computation)
  const t1 = await tier1Technical(prediction, marketContext)
  if (!t1.pass) return { pass: false, failedAt: 'tier_1', reason: t1.reason }

  // Tier 2: Risk Filter (DB query)
  const t2 = await tier2Risk(prediction, marketContext)
  if (!t2.pass) return { pass: false, failedAt: 'tier_2', reason: t2.reason }

  // Tier 3: Thesis Validation (most expensive)
  const t3 = await tier3Thesis(prediction, marketContext)
  if (!t3.pass) return { pass: false, failedAt: 'tier_3', reason: t3.reason }

  return { pass: true, orderReady: t3.order }
}
```

**Why:** 5 tiers xếp từ cheap → expensive. Fail sớm → skip expensive checks. Tối ưu performance cho high-frequency cycle execution.

**File:** `backend/src/domains/entry/index.ts`

---

### 13. Denormalization Pattern
**Dùng cho:** `position_state_log.user_id`, `trade_details.user_id`

```
position_state_log:
├── position_id (FK → positions)
├── user_id (FK → users)  ← denormalized từ positions.user_id

trade_details:
├── trade_id (FK → trades)
├── position_id (FK → positions)
├── user_id (FK → users)  ← denormalized

Why:
├── Query per-user: SELECT * FROM position_state_log WHERE user_id = ? (no JOIN)
├── Archive: DELETE FROM position_state_log WHERE user_id = ? AND created_at < ? (no JOIN)
└── Security: WHERE user_id = ? ở mọi query → prevent cross-user data leak
```

**Why:** Performance + security. Denormalize user_id vào append-only tables → query đơn giản, không JOIN, không rủi ro forget WHERE clause.

**File:** Database schema definition

---

### 14. 2-Phase Insert Pattern
**Dùng cho:** `trade_details` (SL adjustments khi position chưa đóng)

```
Phase 1 — Position đang mở:
INSERT INTO trade_details (id, position_id, user_id, trade_id=NULL, action_type, action_detail, executed_at)
→ trade_id = NULL vì trade chưa tồn tại

Phase 2 — Trade đóng:
const tradeId = INSERT INTO trades (...)
UPDATE trade_details SET trade_id = ? WHERE position_id = ? AND trade_id IS NULL
→ Link tất cả details với trade record
```

**Why:** trade_details được tạo trong lúc position mở (SL adjustments, trails) nhưng FK → trades chỉ có khi trade đóng. 2-phase solve chicken-egg problem.

**File:** `backend/src/db/repositories/tradeDetailsRepository.ts`

---

### 15. Event Sourcing (Lightweight)
**Dùng cho:** Position state audit trail, config versioning

```
Position state history = event stream:
position_state_log:
├── NEW: "Order filled on binance" (pnl=0, sl=64000)
├── HOLD: "PnL +0.1%" (pnl=0.1, sl=64000)
├── PROFIT_ZONE: "PnL +2.5%" (pnl=2.5, sl=64000)
├── TRAIL_ACTIVE: "DD 35% — trail via Chandelier" (pnl=3.5, sl=64200)
├── LOCK_BE: "PnL 5.8% — lock breakeven" (pnl=5.8, sl=65065)
├── CLOSED: "STOP_LOSS hit" (pnl=-2.5, sl=65100)

Config versioning:
user_configs:
├── v1: conservative (applied at cycle #100)
├── v2: custom (applied at cycle #452)
└── v3: aggressive (applied at cycle #789)

Reconstruct state at any point in time từ event stream.
```

**Why:** Debug trade outcome cần biết position đã trải qua những gì. Event sourcing cho phép "replay" state history. Config versioning cho phép rollback + correlate performance với config changes.

**File:** `position_state_log` table, `user_configs` versioned rows

---

### 16. Saga Pattern (Lightweight)
**Dùng cho:** Entry workflow (order placement với rollback)

```
Saga: Entry workflow
1. Fetch PENDING prediction
2. Run 5-tier cascade → PASS
3. Get adapter → decrypt API key
4. Pre-flight check (balance, leverage)
5. Place order on exchange
6. UPDATE prediction → FILLED
7. INSERT position
8. INSERT position_state_log
9. INSERT audit_log
10. Send notification

Compensation (rollback) nếu step 5-10 fail:
→ UPDATE prediction → CANCELLED
→ INSERT audit_log (action='entry_failed')
→ Alert admin
```

**Why:** Entry workflow có nhiều bước dependent. Nếu fail giữa chừng → cần rollback state. Saga đảm bảo consistency.

**File:** `backend/src/workers/entryWorker.ts`

---

## Pattern Summary Table

| Pattern | Purpose | Where | Priority |
|---------|---------|-------|----------|
| Adapter | Exchange abstraction | `exchange/adapters/` | **P0** |
| Repository | DB access abstraction | `db/repositories/` | **P0** |
| Strategy | Per-user config presets | `config/presets.ts` | P1 |
| Pipeline | 7-layer scoring cascade | `domains/*/index.ts` | **P0** |
| State Machine | Position lifecycle | `domains/position/` | **P0** |
| Factory | Adapter creation + pooling | `exchange/connectionManager.ts` | **P0** |
| Observer | Event-driven notifications | `events/eventEmitter.ts` | P1 |
| Cache-Aside (Multi-Tier) | Market data dedup, L1+L2 cache | `market/marketDataStore.ts` | **P0** |
| Circuit Breaker | Exchange health | `exchange/healthMonitor.ts` | P1 |
| Connection Pool | Adapter reuse | `exchange/connectionManager.ts` | P1 |
| Middleware | API Gateway concerns | `middleware/` | P1 |
| Cascade/Fail-Fast | 5-tier entry optimization | `domains/entry/index.ts` | **P0** |
| Denormalization | Query performance + security | Database schema | P1 |
| 2-Phase Insert | trade_details lifecycle | `tradeDetailsRepository.ts` | P2 |
| Event Sourcing | Audit trail + config versioning | `position_state_log`, `user_configs` | P1 |
| Saga | Entry workflow consistency | `entryWorker.ts` | P2 |

---

## AI-First Guidelines

Khi AI implement bất kỳ task nào trong project này:

### 1. Luôn check pattern trước khi code
```
Task này thuộc pattern nào?
→ Adapter: Implement interface, không đổi core logic
→ Repository: CRUD qua interface, không raw SQL trong domain
→ State Machine: Chỉ allowed transitions, reject illegal states
→ Pipeline: Early exit, không chạy tier sau nếu tier trước fail
```

### 2. Không reinvent patterns đã define
```
❌ Sai: Tự viết exchange call trong positionWorker
✅ Đúng: Dùng ConnectionManager.getAdapter(userId, exchange)

❌ Sai: Hardcode config trong domain logic
✅ Đúng: Dùng ConfigRepository.getLatest(userId, exchange)

❌ Sai: Direct DB query trong domain
✅ Đúng: Dùng Repository interface
```

### 3. Pattern violation = code review fail
```
Nếu PR có:
- Raw SQL trong domain code → reject (phải qua Repository)
- Exchange-specific code trong core logic → reject (phải qua Adapter)
- Missing state transition validation → reject (phải qua State Machine)
- No early exit in cascade → reject (phải fail-fast)
```
