# Coding Conventions — Signal Gate AI

> TypeScript style, error handling, testing, API, logging, repository, events, domain interfaces, code review checklist

---

## 1. TypeScript Coding Style

### 1.1 Naming

| Element | Convention | Example |
|---------|-----------|---------|
| Interface | `I` prefix + PascalCase | `IExchangeAdapter`, `IPosition` |
| Type alias | PascalCase (no prefix) | `MarketState`, `Direction` |
| Class | PascalCase | `BinanceAdapter`, `StateTracker` |
| Function/Method | camelCase | `fetchKlines`, `validateTransition` |
| Constant/Enum value | UPPER_SNAKE_CASE | `MAX_POSITIONS`, `LONG`, `SHORT` |
| Private field | `_` prefix + camelCase | `_pool`, `_config` |
| File name | camelCase.ts | `marketRegime.ts`, `stateMachine.ts` |
| Test file | `${name}.test.ts` | `stateMachine.test.ts` |

### 1.2 File Structure

```typescript
// 1. Imports (external → internal → local)
import ccxt from 'ccxt'
import type { IExchangeAdapter } from '../../exchange/types'
import { MarketConfig } from './config'

// 2. Type definitions (exported first, then private)
export interface MarketState { ... }
type EvidenceResult = { ... }

// 3. Constants
const EVIDENCE_COUNT = 7

// 4. Pure functions (exported)
export function calculateMFR(evidence: EvidenceResult[]): MFRResult { ... }

// 5. Classes (if any)
class MarketRegimeDetector { ... }

// 6. Export singleton (if applicable)
export const detector = new MarketRegimeDetector()
```

### 1.3 Import Rules

- External packages first, blank line, then internal, blank line, then local
- Use `import type { ... }` cho type-only imports
- Named imports preferred: `import { calculateMFR } from './mfr'`
- No default exports except single-responsibility classes

### 1.4 Export Pattern

```typescript
// Orchestrator files: default export orchestrator function
export async function runMarketAnalysis(data: RawData, config: MarketConfig): Promise<MarketState> { ... }

// Utility files: named exports only
export function calcX() { ... }
export function calcY() { ... }

// No barrel exports (index.ts) unless > 5 files in folder
```

### 1.5 Type Safety Rules

- `strict: true` — không dùng `any`, dùng `unknown` nếu cần
- `noUncheckedIndexedAccess` — luôn check undefined khi access array/dict index
- Return type bắt buộc cho mọi function (không infer)
- Discriminated union cho multi-state outputs:
  ```typescript
  type EntryResult = { pass: true; order: OrderParams } | { pass: false; reason: string }
  ```

---

## 2. Error Handling Conventions

### 2.1 Custom Error Classes

```typescript
// backend/src/errors/trading.ts
export class TradingError extends Error {
  constructor(message: string, public readonly code: string, public readonly context?: Record<string, unknown>) {
    super(message)
    this.name = 'TradingError'
  }
}

export class ExchangeError extends TradingError {
  constructor(message: string, public readonly exchange: string, context?: Record<string, unknown>) {
    super(message, 'EXCHANGE_ERROR', context)
    this.name = 'ExchangeError'
  }
}

export class ValidationError extends TradingError {
  constructor(message: string, public readonly field: string) {
    super(message, 'VALIDATION_ERROR')
    this.name = 'ValidationError'
  }
}

export class StateTransitionError extends TradingError {
  constructor(from: string, to: string) {
    super(`Invalid transition: ${from} → ${to}`, 'INVALID_TRANSITION')
    this.name = 'StateTransitionError'
  }
}
```

### 2.2 Error Categories

| Category | Error Class | Retry? | Alert? |
|----------|-------------|--------|--------|
| Exchange API down | `ExchangeError` | Yes (3x exponential backoff) | Yes |
| Rate limit hit | `ExchangeError` (code=RATE_LIMIT) | Yes (wait until reset) | No |
| Invalid order params | `ValidationError` | No | No |
| Config invalid | `ValidationError` | No | No |
| Illegal state transition | `StateTransitionError` | No | Yes |
| DB connection lost | `DatabaseError` | Yes (retry 5x) | Yes |

### 2.3 Retry Strategy

```typescript
// backend/src/utils/retry.ts
async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  options: { maxRetries: number; baseDelayMs: number; maxDelayMs: number }
): Promise<T> {
  const { maxRetries, baseDelayMs, maxDelayMs } = options
  let lastError: Error

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn()
    } catch (error) {
      lastError = error as Error
      if (error instanceof ValidationError) throw error  // Don't retry validation

      const delay = Math.min(baseDelayMs * Math.pow(2, attempt), maxDelayMs)
      await sleep(delay)
    }
  }
  throw lastError
}
```

### 2.4 Result Pattern (không throw cho expected failures)

```typescript
// Expected failures → return Result, không throw
type Result<T> = { ok: true; data: T } | { ok: false; error: TradingError }

async function placeOrder(params: OrderParams): Promise<Result<OrderResult>> {
  try {
    const result = await adapter.placeOrder(params)
    return { ok: true, data: result }
  } catch (err) {
    return { ok: false, error: new ExchangeError(err.message, adapter.exchange) }
  }
}

// Caller pattern:
const result = await placeOrder(params)
if (!result.ok) {
  logger.warn('Order failed', { error: result.error.code, context: result.error.context })
  return  // graceful degradation
}
```

**Khi nào dùng throw vs Result:**
- **Throw**: unexpected errors, programmer mistakes, invariant violations
- **Result**: expected business failures (order rejected, insufficient balance, exchange down)

---

## 3. Testing Conventions

### 3.1 File Structure

```
backend/src/
├── domains/position/
│   ├── stateMachine.ts
│   └── __tests__/
│       └── stateMachine.test.ts    ← same name as source
```

### 3.2 Test Structure (Given/When/Then)

```typescript
describe('StateTransitionValidator', () => {
  describe('transition from NEW', () => {
    it('should allow NEW → HOLD', () => {
      // Given
      const validator = new StateTransitionValidator()

      // When
      const result = validator.validate('NEW', 'HOLD')

      // Then
      expect(result).toBe(true)
    })

    it('should reject NEW → SCALE_OUT', () => {
      // Given
      const validator = new StateTransitionValidator()

      // When
      const result = validator.validate('NEW', 'SCALE_OUT')

      // Then
      expect(result).toBe(false)
    })
  })
})
```

### 3.3 Mock Strategy

| Test Type | Mock | Don't Mock |
|-----------|------|-----------|
| Unit test (domain logic) | All external deps | Domain logic itself |
| Unit test (repository) | Database connection | Repository interface |
| Integration test | Nothing (real DB) | External APIs (use testnet) |
| E2E test | Nothing | Nothing |

```typescript
// Mock exchange adapter
function createMockAdapter(overrides: Partial<IExchangeAdapter> = {}): IExchangeAdapter {
  return {
    getTicker: jest.fn().mockResolvedValue({ last: 50000 }),
    getKlines: jest.fn().mockResolvedValue([]),
    placeOrder: jest.fn().mockResolvedValue({ id: '123' }),
    setStopLoss: jest.fn().mockResolvedValue({ id: '124' }),
    closePosition: jest.fn().mockResolvedValue({ id: '125' }),
    getPositions: jest.fn().mockResolvedValue([]),
    getBalance: jest.fn().mockResolvedValue([{ asset: 'USDT', free: 1000 }]),
    capabilities: DEFAULT_CAPABILITIES,
    ...overrides,
  }
}
```

### 3.4 Test Naming

- `describe` = class/module name
- Outer `describe` = scenario/context
- Inner `it` = expected behavior (full sentence)

```typescript
describe('NoisyOrCalculator', () => {
  describe('when all evidence weights are 0', () => {
    it('should return total probability of 0', () => { ... })
  })
  describe('when single evidence has weight 1.0 and probability 1.0', () => {
    it('should return total probability of 1.0', () => { ... })
  })
})
```

### 3.5 Coverage Rules

- ≥ 60% coverage for new domain logic
- 100% coverage for state machine transitions (all valid + all invalid)
- 100% coverage for error handling paths
- No coverage requirement for wiring/integration code (workers, routes)

---

## 4. API Response Format

### 4.1 Success Envelope

```typescript
interface ApiResponse<T> {
  success: true
  data: T
  meta?: {
    page?: number
    limit?: number
    total?: number
  }
}
```

### 4.2 Error Envelope

```typescript
interface ApiError {
  success: false
  error: {
    code: string       // Machine-readable: VALIDATION_ERROR, NOT_FOUND, UNAUTHORIZED
    message: string    // Human-readable
    details?: unknown  // Field-level errors
  }
}
```

### 4.3 Error Codes

| Code | HTTP Status | Meaning |
|------|-------------|---------|
| `VALIDATION_ERROR` | 400 | Input validation failed |
| `UNAUTHORIZED` | 401 | Invalid/missing JWT |
| `FORBIDDEN` | 403 | Insufficient permissions |
| `NOT_FOUND` | 404 | Resource not found |
| `RATE_LIMITED` | 429 | Too many requests |
| `EXCHANGE_ERROR` | 502 | Exchange API failure |
| `INTERNAL_ERROR` | 500 | Unexpected server error |

### 4.4 Pagination

```typescript
// GET /api/positions?page=1&limit=20
{
  "success": true,
  "data": [...],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 150
  }
}
```

### 4.5 Route Handler Pattern

```typescript
router.get('/api/positions', authMiddleware, async (req, res) => {
  try {
    const positions = await positionRepository.findByUserId(req.user.id)
    res.json({ success: true, data: positions })
  } catch (error) {
    if (error instanceof ValidationError) {
      res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: error.message } })
    } else {
      logger.error('Unexpected error', { error })
      res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } })
    }
  }
})
```

---

## 5. Logging Conventions

### 5.1 Log Levels

| Level | When | Example |
|-------|------|---------|
| `error` | System failure, data loss risk | DB connection lost, exchange API down |
| `warn` | Degraded state, recoverable error | Rate limit approaching, stale prediction |
| `info` | Business events | Position opened, trade closed, config changed |
| `debug` | Technical details | Cache hit/miss, query execution time |

### 5.2 Structured Log Format

```typescript
// Use Winston structured format
logger.info('Position opened', {
  userId: 'uuid',
  exchange: 'binance',
  symbol: 'BTC/USDT',
  side: 'LONG',
  entryPrice: 64500,
  stopLoss: 64000,
  leverage: 3,
  cycleNumber: 100,
  configVersion: 3,
})
```

### 5.3 What NOT to Log

- API keys (encrypted hay plaintext)
- JWT tokens
- User personal info (telegram display name, phone)
- Full request/response bodies in production
- Passwords, secrets, encryption keys

### 5.4 Log Context

Mọi log message PHẢI có context object với ít nhất:
```typescript
{
  userId: string,       // Per-user isolation
  exchange: string,     // Exchange context
  cycleNumber: number,  // Cycle tracking
  symbol?: string,      // Symbol context (nếu có)
}
```

---

## 6. Repository Conventions

### 6.1 Interface Pattern

Mọi repository implement chung interface cơ bản + custom methods:

```typescript
interface IRepository<T> {
  findById(id: string): Promise<T | null>
  findByUserId(userId: string): Promise<T[]>
  create(data: Omit<T, 'id' | 'createdAt'>): Promise<T>
  update(id: string, data: Partial<T>): Promise<T>
  delete(id: string): Promise<void>
}

// Custom methods per repository
interface IPositionRepository extends IRepository<Position> {
  findOpenByUserId(userId: string): Promise<Position[]>
  findByState(userId: string, state: PositionState): Promise<Position[]>
  updateState(id: string, state: PositionState, data: Partial<Position>): Promise<Position>
}
```

### 6.2 Transaction Pattern

```typescript
// Sử dụng Drizzle transaction cho multi-table operations
await db.transaction(async (tx) => {
  const position = await tx.insert(positions).values(data).returning()
  await tx.insert(positionStateLog).values({
    positionId: position[0].id,
    userId: data.userId,
    state: 'NEW',
    detail: 'Order filled',
  })
  await tx.insert(auditLogs).values({
    userId: data.userId,
    action: 'position_created',
    entityType: 'position',
    entityId: position[0].id,
  })
  // Auto rollback nếu bất kỳ step nào throw
})
```

### 6.3 Naming

| Method | Pattern | Example |
|--------|---------|---------|
| Query by ID | `findById(id)` | `findById('uuid')` |
| Query by user | `findByUserId(userId)` | `findByUserId('uuid')` |
| Query with filter | `findBy{Field}(value)` | `findByState('HOLD')` |
| Complex query | `get{Entity}With{Detail}` | `getPositionsWithState(userId)` |
| Count | `countBy{Field}(value)` | `countByUserId(userId)` |
| Batch | `batch{Action}` | `batchInsert(records)` |
| Exists check | `exists{Condition}` | `existsOpenPosition(userId, symbol)` |

### 6.4 User ID Rule

**MỌI repository method PHẢI có `userId` parameter** — không có `findAll()` không filter theo user.

```typescript
// ✅ Đúng
async function findByUserId(userId: string): Promise<Position[]>
async function findOpenByUserId(userId: string): Promise<Position[]>

// ❌ Sai — cross-user data leak risk
async function findAll(): Promise<Position[]>
async function findOpen(): Promise<Position[]>
```

---

## 7. Event Naming Conventions

### 7.1 Format: `domain:action`

```
Position events:
  position:created        → New position opened
  position:state_changed  → State transition (HOLD → PROFIT_ZONE)
  position:closed         → Position closed (any reason)
  position:emergency      → Emergency close triggered

Trade events:
  trade:entry             → Order placed + filled
  trade:exit              → Position closed with PnL
  trade:partial_exit      → Scale-out (partial close)
  trade:failed            → Order placement failed

Config events:
  config:changed          → User config updated
  config:reverted         → Config rolled back

Exchange events:
  exchange:degraded       → API health degraded
  exchange:down           → API down
  exchange:recovered      → API recovered

System events:
  cycle:started           → New cycle begin
  cycle:completed         → Cycle finished
  system:emergency_stop   → Emergency stop triggered
```

### 7.2 Event Payload Structure

```typescript
interface TradeEvent {
  event: 'trade:entry'
  timestamp: string
  userId: string
  exchange: string
  data: {
    symbol: string
    side: 'LONG' | 'SHORT'
    entryPrice: number
    size: number
    leverage: number
    stopLoss: number
    predictionId: string
  }
}
```

### 7.3 Emit Pattern

```typescript
// Observer pattern — emit từ domain, handler subscribe từ nơi khác
this.eventEmitter.emit('position:created', {
  event: 'position:created',
  timestamp: new Date().toISOString(),
  userId: position.userId,
  exchange: position.exchange,
  data: { symbol: position.symbol, side: position.side, entryPrice: position.entryPrice },
})
```

---

## 8. Domain Interface Contracts

### 8.1 Contract Definition

Mỗi domain PHẢI có interface rõ ràng trong `types.ts`. Domain khác chỉ giao tiếp qua interface này, không biết implementation.

```typescript
// backend/src/domains/market/types.ts
export interface IMarketDomain {
  analyze(data: RawMarketData): Promise<MarketState>
}

export interface MarketState {
  riskLabel: 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH'
  totalRisk: number          // 0-1
  netDirection: 'BULLISH' | 'BEARISH' | 'NEUTRAL'
  directionLabel: 'UPTREND' | 'DOWNTREND' | 'SIDEWAYS'
  confidence: number         // 0-1
}
```

### 8.2 Interface per Domain

| Domain | Interface | Output Type |
|--------|-----------|-------------|
| Market | `IMarketDomain` | `MarketState` |
| Signal | `ISignalDomain` | `QualifiedSymbol[]` |
| Decision | `IDecisionDomain` | `Prediction[]` |
| Entry | `IEntryDomain` | `OrderReady[]` |
| Position | `IPositionDomain` | `PositionAction[]` |
| Learning | `ILearningDomain` | `LearningOutput` |

### 8.3 Contract Testing

```typescript
// Test rằng output đúng interface, không test implementation
it('MarketState should conform to interface', () => {
  const state = marketDomain.analyze(mockData)
  expect(state).toHaveProperty('riskLabel')
  expect(state).toHaveProperty('totalRisk')
  expect(state).toHaveProperty('netDirection')
  expect(state).toHaveProperty('confidence')
  // Type check: TypeScript will fail compile if interface changes
})
```

---

## 9. Code Review Checklist (Pre-Commit)

### 9.1 Code Quality

- [ ] `npx tsc --noEmit` → 0 errors
- [ ] Không có `any` type (dùng `unknown` nếu cần)
- [ ] Mọi function có return type explicit
- [ ] Không có `console.log` (dùng logger)
- [ ] Error handling: expected failures → Result pattern, unexpected → throw
- [ ] Không hardcode magic numbers (extract constant hoặc config)

### 9.2 Pattern Compliance

Check task trong phase task list → xem Pattern column → verify implement đúng pattern:

| Pattern | Check |
|---------|-------|
| **Adapter** | Exchange-specific code trong adapter, không leak vào core |
| **Repository** | Domain không raw SQL, không Drizzle query trực tiếp |
| **State Machine** | Chỉ allowed transitions, reject illegal states |
| **Pipeline** | Early exit khi step fail, không chạy step sau |
| **Cascade/Fail-Fast** | Cheap check trước, expensive check sau, fail sớm |
| **Factory** | Creation logic trong factory, không `new Adapter()` trong domain |
| **Cache-Aside** | Check cache trước, miss rồi mới fetch |
| **Observer** | Domain emit event, không gọi handler trực tiếp |
| **Saga** | Có compensation/rollback khi workflow fail |
| **Circuit Breaker** | Check exchange health trước khi gọi API |

### 9.3 Business Logic Alignment (Refer Docs)

**MỖI TASK PHẢI CHECK docs path tương ứng trong task list:**

| Task Area | Docs Path | Check |
|-----------|-----------|-------|
| L1 MFR | `docs/architecture/scoring-system/layer1-market-regime.md` | Đúng 7 evidence? Đúng Noisy-OR formula? |
| L2 Direction | `docs/architecture/scoring-system/layer2-market-direction.md` | Đúng 5 evidence? Đúng bull/bear calculation? |
| L3 Signal | `docs/architecture/scoring-system/layer3-signal-quality.md` | Đúng Weighted Sum formula? Score 0-10? |
| L4 Decision | `docs/architecture/scoring-system/layer4-direction-decision.md` | Đúng Decision Tree logic? Đúng alignment rules? |
| L5 Entry | `docs/architecture/scoring-system/layer5-entry-confirmation.md` | Đúng 5 tiers? Đúng criteria từng tier? Early exit? |
| L6 Position | `docs/architecture/scoring-system/layer6-position-management.md` | Đúng 8 states? Đúng transitions? Đúng PnL zones? |
| L7 Learning | `docs/architecture/scoring-system/layer7-learning.md` | Đúng 7 patterns? Đúng distillation rules? |
| Database | `docs/database/index.md` | Đúng tables, columns, types (DECIMAL cho prices)? |
| Multi-Tenant | `docs/architecture/multi-tenant/index.md` | Per-user isolation? userId ở mọi query? |
| Security | `docs/architecture/security/index.md` | API keys encrypted? Auth middleware? Rate limit? |
| Exchange | `docs/architecture/exchange/index.md` | Adapter interface đúng? Capabilities đúng? |
| Workflows | `docs/architecture/workflows/` | Entry flow đúng cascade? Position flow đúng state transitions? |
| Design Patterns | `docs/architecture/design-patterns.md` | Pattern violation? Reinvented pattern? |

### 9.4 Data Safety

- [ ] Mọi DB query có `WHERE user_id = ?` (không cross-user data leak)
- [ ] API keys không log ra console/file
- [ ] Transaction-safe cho multi-table operations
- [ ] Audit log ghi lại mọi config change, state change
- [ ] Denormalized `user_id` ở append-only tables (trade_details, position_state_log)

### 9.5 Integration Points

- [ ] Domain output match interface contract (Section 8)
- [ ] Event names follow `domain:action` convention (Section 7)
- [ ] Error handling aligns với Section 2 (Result vs throw)
- [ ] Log messages có userId, exchange, cycleNumber context (Section 5)
- [ ] API responses follow envelope format (Section 4)

---

## Quick Reference

### File → Section Mapping

| Cần biết... | Đọc Section |
|-------------|-------------|
| Đặt tên variable/function | Section 1.1 |
| Structure file mới | Section 1.2 |
| Xử lý error thế nào | Section 2 |
| Viết test ra sao | Section 3 |
| API response format | Section 4 |
| Log level nào | Section 5.1 |
| Repository method naming | Section 6.3 |
| Đặt tên event | Section 7.1 |
| Domain interface | Section 8 |
| Review trước commit | Section 9 |
