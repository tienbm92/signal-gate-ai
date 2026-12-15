# Tech Stack — Signal Gate AI

> Multi-tenant production stack

---

## Overview

| Layer | Technology |
|-------|-----------|
| Runtime | Node.js 20+, TypeScript 5.9, CommonJS, `strict: true` |
| Database | PostgreSQL + Drizzle ORM |
| Config | JSON files + Zod runtime validation |
| HTTP | Express 5 + JWT auth + rate-limit |
| Auth | Telegram init_data → JWT (`jose`) |
| AI Provider | Kilo ACP (custom) + Claude SDK |
| Exchange | ccxt 4.5 + multi-exchange adapters (Binance, Bybit, OKX) |
| Scheduling | `node-cron` (`BullMQ` khi scale) |
| Logging | Winston + daily-rotate-file |
| Notifications | Telegram Bot API |
| Testing | Jest 30 + unit/integration tests |
| Security | AES-256-GCM encrypted API keys + env vars |

---

## Database: PostgreSQL + Drizzle ORM

```
PostgreSQL + Drizzle ORM + pg driver
Schema: Drizzle schema files
Migration: drizzle-kit (versioned, reversible)
Connection: Connection pool (pg)
```

### Why PostgreSQL

- **Multi-tenant concurrent** — SQLite file lock không chịu tải nhiều user
- **Row-level security** — mỗi user chỉ đọc data của mình
- **JSONB** — lưu per-user config linh hoạt
- **WAL** — durable, không mất data khi crash
- **Connection pool** — nhiều worker cùng query

### Why Drizzle (not Prisma)

| Drizzle | Prisma |
|---------|--------|
| Lightweight, SQL-like | Heavy, abstraction layer |
| Fast query generation | Slow on complex queries |
| Raw SQL dễ viết | Raw SQL phức tạp hơn |

> Trading system cần raw SQL performance + đơn giản → Drizzle phù hợp hơn.

---

## Config System: JSON + Zod

```
Database: user_configs table (JSONB)
  - user_id + version + config
  - changed_by, change_reason, applied_at

Validation: Zod schema cho mọi domain config
  - Bounds checking (min/max)
  - Logical validation
  - Type safety (runtime)

Hot-reload:
  1. User change → validate → save new version
  2. Apply at NEXT cycle boundary (not mid-cycle)
  3. Notify user
```

---

## Auth: Telegram Mini App

```
User opens Mini App → Telegram sends initData (signed)
    ↓
Backend validates initData (HMAC-SHA256 with bot token)
    ↓
Valid → Create JWT session (jose, 24h expiry)
Invalid → Reject
    ↓
JWT attached to all subsequent API calls
```

**Libraries:** `jose` (JWT), `node-telegram-bot-api` (bot)

---

## Exchange Adapter

```
ExchangeAdapter interface (common)
├── BinanceAdapter (ccxt + proxy support)
├── BybitAdapter (ccxt + proxy support)
└── OKXAdapter (ccxt + proxy support)

Per-exchange config:
  - enabled/disabled
  - proxy URL
  - leverage, margin type
  - rate limit settings
```

---

## Scheduling

| Option | When to use |
|--------|-------------|
| **`node-cron`** | 1-10 users, single server |
| **BullMQ + Redis** | 10+ users, distributed, job retry |

Start với `node-cron`. Upgrade lên BullMQ khi scale.

---

## Notifications

```
Telegram Bot API → inline keyboard + messages
Types:
  - Cycle summary (auto)
  - Trade alerts (entry/exit)
  - Emergency close alerts
  - Quick commands (pause/resume trading)
```

---

## Security

```
API key storage:
  - AES-256-GCM encrypted
  - Encryption key from environment variable
  - IV stored alongside encrypted data
  - Key rotation every 90 days

Validation:
  - Test API key before storing (ping/balance)
  - Check permissions (no withdrawals)
  - IP whitelist check

Transport:
  - All API calls via HTTPS
  - Internal service-to-service: JWT authenticated
```

---

## TypeScript Strict Mode

```json
{
  "strict": true,
  "skipLibCheck": true,
  "noUncheckedIndexedAccess": true,
  "noImplicitReturns": true
}
```

**Lợi ích:** Catch null/undefined tại compile time, prevent implicit any, better type inference.

---

## Dependencies

### Required

| Package | Purpose |
|---------|---------|
| `pg` | PostgreSQL driver |
| `drizzle-orm` | ORM |
| `drizzle-kit` | Migration tool |
| `jose` | JWT generation/validation |
| `node-telegram-bot-api` | Telegram bot |
| `express-rate-limit` | Rate limiting |
| `node-cron` | Job scheduling |

### Optional (khi scale)

| Package | Purpose | When |
|---------|---------|------|
| `bullmq` + `ioredis` | Job queue | 10+ users |
| `prom-client` | Prometheus metrics | Need monitoring dashboard |
| `@opentelemetry/*` | Distributed tracing | Need request tracing |

---

## System Architecture

```
┌────────────────────────────────────────────────┐
│  Frontend: Telegram Mini App                    │
├────────────────────────────────────────────────┤
│  API: Express 5 + JWT auth + rate-limit         │
├────────────────────────────────────────────────┤
│  Workers: node-cron / BullMQ                    │
│    ├── Market Data Cache (shared per exchange)  │
│    ├── Per-User Pipeline (isolated)             │
│    └── Exchange Orchestrator (ccxt + proxy)     │
├────────────────────────────────────────────────┤
│  Database: PostgreSQL + Drizzle ORM             │
│    ├── users, user_exchanges, user_configs      │
│    ├── predictions, trades, positions           │
│    ├── audit_logs, proxies                      │
│    └── active_patterns, distilled_rules         │
├────────────────────────────────────────────────┤
│  External: Telegram Bot API, Exchanges (API)    │
└────────────────────────────────────────────────┘
```
