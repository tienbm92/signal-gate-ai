# Connection Manager — Exchange API per User

> **Question:** "Làm sao gọi đúng API key của đúng user trên đúng exchange?"
> **Responsibility:** Decrypt API keys, create authenticated adapters, inject proxy, track health

---

## Problem

Multi-user + multi-exchange = mỗi request cần:
1. Lấy API key của user từ DB
2. Decrypt AES-256-GCM
3. Tạo adapter instance với proxy
4. Track rate limit + health
5. Reuse connection (không tạo mới mỗi lần)

---

## Architecture

```
┌─────────────────────────────────────────────────────┐
│              Connection Manager                       │
│                                                      │
│  ┌──────────────────────────────────────────────┐   │
│  │  Connection Pool: Map<user_exchange, Adapter> │   │
│  │                                               │   │
│  │  Key: "user123_binance"                      │   │
│  │  Value: { adapter, proxy, lastUsed, health } │   │
│  └──────────────────────────────────────────────┘   │
│                                                      │
│  Methods:                                            │
│  ├── getAdapter(userId, exchange) → Adapter         │
│  ├── createConnection(userId, exchange)             │
│  ├── destroyConnection(userId, exchange)            │
│  ├── healthCheck(exchange)                          │
│  └── getActiveConnections() → Map                   │
└─────────────────────────────────────────────────────┘
```

---

## Flow: Get Adapter

```
Worker calls: getAdapter(userId, exchange)
    ↓
1. Check connection pool:
   └─ If exists + healthy → return cached adapter ✅
   ↓
2. If not exists or stale:
   a. Query DB: SELECT api_key_encrypted, api_secret_encrypted, proxy_id
                FROM user_exchanges
                WHERE user_id = ? AND exchange = ? AND enabled = true
   ↓
   b. If no row → throw Error("No enabled exchange for user")
   ↓
   c. Decrypt API key:
      - Load encryption key from env: ENCRYPTION_KEY
      - AES-256-GCM decrypt api_key_encrypted → plaintext
      - AES-256-GCM decrypt api_secret_encrypted → plaintext
   ↓
   d. Get proxy URL:
      - SELECT url FROM proxies WHERE id = proxy_id
      - If NULL → no proxy (direct connection)
   ↓
   e. Create adapter:
      - new BinanceAdapter({ apiKey, apiSecret, proxy, rateLimit })
   ↓
   f. Store in pool: pool.set(`${userId}_${exchange}`, { adapter, ... })
   ↓
   g. Return adapter
```

---

## Connection Pool Management

### Cache Strategy

| Field | Value |
|-------|-------|
| **Key format** | `{userId}_{exchange}` |
| **TTL** | 30 minutes (refresh to avoid stale API key) |
| **Max connections** | 100 (10 users × 3 exchanges × ~3 retries) |
| **Eviction** | LRU — oldest unused connection removed |

### Connection Lifecycle

```
Create → Use → ... → TTL expired → Destroy → Recreate
                              ↓
                         API key changed → Destroy old → Recreate
```

### Destroy Triggers

| Trigger | Action |
|---------|--------|
| TTL expired (30 min) | Destroy + recreate on next use |
| User disabled exchange | Destroy immediately |
| API key rotation (config change) | Destroy + recreate |
| Exchange marked 'down' | Destroy, don't recreate |
| System shutdown | Destroy all |

---

## API Key Decryption

```typescript
import { createCipheriv, createDecipheriv } from 'crypto';

const ENCRYPTION_KEY = process.env.ENCRYPTION_KEY!; // 32 bytes, hex

function decryptKey(encryptedHex: string): string {
  const buffer = Buffer.from(encryptedHex, 'hex');
  const iv = buffer.subarray(0, 16);       // First 16 bytes = IV
  const authTag = buffer.subarray(16, 32); // Next 16 bytes = auth tag
  const ciphertext = buffer.subarray(32);  // Rest = encrypted data

  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(ENCRYPTION_KEY, 'hex'), iv);
  decipher.setAuthTag(authTag);

  let decrypted = decipher.update(ciphertext);
  decrypted = Buffer.concat([decrypted, decipher.final()]);

  return decrypted.toString('utf8');
}
```

**Security:**
- Encryption key NEVER stored in DB or logs
- Decrypted key NEVER stored — only used in-memory for adapter creation
- Audit log ghi mỗi lần decrypt (who, when, which exchange)

---

## Rate Limit Tracking

### Per-Exchange Rate Limit State

```typescript
interface ExchangeRateLimit {
  exchange: string;
  remainingWeight: number;    // Weight còn lại trong window
  maxWeight: number;          // Max weight per window
  windowStartMs: number;      // Khi nào window bắt đầu
  windowMs: number;           // Window duration (ms)
  blockedUntil: number;       // Nếu hit limit, khi nào retry được
}
```

### Behavior

| State | Action |
|-------|--------|
| `remainingWeight > 20%` | Normal calls |
| `remainingWeight <= 20%` | Log warning, reduce non-critical calls |
| `remainingWeight = 0` | Block calls, set `blockedUntil` |
| `blockedUntil < now` | Retry, reset counter |

---

## Health Check

### Exchange-Level Health

```typescript
interface ExchangeHealth {
  status: 'healthy' | 'degraded' | 'down';
  consecutiveFailures: number;
  lastSuccessfulCall: Date | null;
  lastCheckAt: Date;
}
```

### Rules

| Event | Effect |
|-------|--------|
| API call success | `consecutiveFailures = 0`, `lastSuccessfulCall = now` |
| API call fail (network) | `consecutiveFailures++` |
| `consecutiveFailures >= 3` | status = `'degraded'` |
| `consecutiveFailures >= 10` | status = `'down'` |
| status = `'down'` for > 5 min | Alert admin via Telegram |

---

## File Structure

```
backend/src/exchange/
├── connectionManager.ts     — Main class, pool management
├── apiKeyDecryptor.ts       — AES-256-GCM decrypt utility
├── rateLimitTracker.ts      — Per-exchange rate limit state
├── healthMonitor.ts         — Exchange health check
└── adapters/
    ├── binanceAdapter.ts    — Binance implementation
    ├── bybitAdapter.ts      — Bybit implementation
    └── okxAdapter.ts        — OKX implementation
```

---

## Used By

- **EntryWorker** — `getAdapter(userId, exchange)` → place order
- **PositionWorker** — `getAdapter(userId, exchange)` → SL/TP/close
- **ScannerWorker** — `getAdapter(userId, exchange)` → fetch market data (if not using shared cache)
- **API Gateway** — `getAdapter(userId, exchange)` → balance check, manual commands

---

## Database Dependencies

| Table | Columns Used | Purpose |
|-------|-------------|---------|
| `user_exchanges` | `api_key_encrypted`, `api_secret_encrypted`, `proxy_id`, `enabled` | Get credentials + proxy |
| `proxies` | `url`, `status` | Get proxy URL |
| `exchange_health` | All columns | Read/write health status |
