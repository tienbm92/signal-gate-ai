# Phase 7.5: Seed Test User + Bypass Auth

## Mục tiêu
Seed 1 test user vào PostgreSQL ngay sau Phase 7 — cho phép test full pipeline sớm với code production thật, không phải chờ Telegram auth (Phase 8) hoàn thành.

## Tài liệu BẮT BUỘC đọc trước
- `docs/index.md` — Docs index, AI Routing Guide, System Vision, Component Mapping, Build & Run
- `docs/standards/coding-conventions.md` — Coding conventions, repository conventions
- `docs/standards/ai-implementation-workflow.md` — AI implementation workflow

## Phụ thuộc
- Phase 7 (PostgreSQL + Drizzle + repositories) hoàn thành

## Docs tham chiếu
- `docs/database/index.md` — users, user_exchanges, user_configs tables
- `docs/architecture/multi-tenant/index.md` — User creation flow, config structure
- `docs/architecture/security/index.md` — API key encryption

## Tasks

### Seed Script

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 1 | Seed script structure | — | `scripts/seed-test-user.ts` | TypeScript script: connect DB → INSERT test user → exit | `docs/database/index.md` (users table) |
| 2 | INSERT test user | — | `scripts/seed-test-user.ts` | users: id='test-001', telegram_user_id='999999' (test), display_name='Test User', status='active', role='user' | `docs/database/index.md` (users table) |
| 3 | INSERT test user preferences | — | `scripts/seed-test-user.ts` | user_preferences: user_id='test-001', timezone='UTC', language='vi', notifications enabled | `docs/database/index.md` (user_preferences table) |
| 4 | INSERT test exchange config | Factory | `scripts/seed-test-user.ts` | user_exchanges: exchange='bybit' (**testnet**), api_key_encrypted + api_secret_encrypted từ `env.test` (testnet keys, **KHÔNG dùng real keys**), enabled=true, leverage=3 | `docs/database/index.md` (user_exchanges table), `docs/architecture/security/index.md` (API key encryption) |
| 5 | INSERT test user config | Strategy | `scripts/seed-test-user.ts` | user_configs: version=1, strategy_preset='conservative', config JSONB với 7 domains, applied_at_cycle=0 | `docs/database/index.md` (user_configs table), `docs/architecture/multi-tenant/index.md` (Config Structure) |
| 6 | Extract real config for migration reference | — | `config/secrets.yaml`, `config/trading.yaml` | Đọc config hiện tại để làm reference cho seed script — nhưng **KHÔNG dùng real API keys**, chỉ lấy trading params (symbols, leverage, risk limits) | `config/secrets.yaml`, `config/trading.yaml` |
| 7 | INSERT test proxy (optional) | — | `scripts/seed-test-user.ts` | proxies: id='proxy-test', url='socks5://localhost:1080', status='active', assigned_users=1 | `docs/database/index.md` (proxies table) |

### Auth Bypass (Test Mode)

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 7 | Test mode config | — | `backend/src/config/testMode.ts` | `TEST_MODE` env var (default false). Khi true → bypass Telegram init_data validation cho test user | — |
| 8 | Auth bypass middleware | Middleware | `backend/src/auth/testBypass.ts` | Khi `TEST_MODE=true` + request từ test user (telegram_user_id='999999') → attach user to request without JWT validation | `docs/architecture/security/index.md` (Auth middleware) |
| 9 | Env file template | — | `.env.test` | Test environment template: TEST_MODE=true, TESTNET_API_KEY, TESTNET_API_SECRET, DATABASE_URL (local PostgreSQL) | — |

### Verification

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 10 | **Quality Check: Seed script** | Repository | — | Run seed script → verify DB: user exists, exchange config exists, user config exists, API keys encrypted | `docs/database/index.md` (tables) |
| 11 | **Quality Check: Auth bypass** | Middleware | — | TEST_MODE=true → request không cần JWT → test user được attach; TEST_MODE=false → request cần JWT | `docs/architecture/security/index.md` |
| 12 | **Quality Check: Compile** | — | — | `npx tsc --noEmit` → 0 errors | — |

---

## Security Notes

- `.env.test` phải trong `.gitignore` — không commit API keys
- Test user ID prefix `test-` — dễ nhận diện, filter khi query
- `TEST_MODE` phải default `false` — không vô tình bypass auth trong production
- Seed script chỉ chạy 1 lần — idempotent (nếu user tồn tại → skip)
