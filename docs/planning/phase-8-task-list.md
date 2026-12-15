# Phase 8: Telegram Auth + Bot API + API Gateway

## Mục tiêu
Implement Telegram Mini App authentication (initData → JWT), Telegram bot cho monitoring/notifications, Express API gateway với rate limiting.

## Tài liệu BẮT BUỘC đọc trước
- `docs/index.md` — Docs index, AI Routing Guide, System Vision, Component Mapping, Build & Run

## Phụ thuộc
- Phase 7 (PostgreSQL + users/sessions tables)

## Docs tham chiếu
- `docs/architecture/multi-tenant/index.md` — Telegram auth flow
- `docs/architecture/security/index.md` — Telegram auth security, rate limiting, access control
- `docs/architecture/workflows/order-lifecycle.md` — Full state journey, notification triggers at each phase
- `docs/standards/tech-stack.md` — jose, node-telegram-bot-api, express-rate-limit, winston

## Tasks

### Telegram Auth

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 1 | Install dependencies | — | — | `npm install jose node-telegram-bot-api express-rate-limit winston`, `npm install -D @types/pg @types/node-telegram-bot-api` | `docs/standards/tech-stack.md` |
| 2 | Winston logger | Middleware | `backend/src/utils/logger.ts` | Configure Winston: daily-rotate-file, structured JSON format, log levels (error/warn/info/debug), request logging middleware | `docs/standards/tech-stack.md` |
| 3 | init_data validator | Middleware | `backend/src/auth/telegramValidator.ts` | HMAC-SHA256 validation of Telegram initData, compare with bot token | `docs/architecture/multi-tenant/index.md` (Telegram Auth flow) |
| 4 | JWT session manager | Middleware | `backend/src/auth/sessionManager.ts` | Create JWT (24h expiry), validate JWT, revoke session (logout), hash token before storing | `docs/architecture/multi-tenant/index.md` (Session Management) |
| 5 | Auth middleware | Middleware | `backend/src/auth/middleware.ts` | Express middleware: extract JWT from header, validate, attach user to request | `docs/architecture/security/index.md` (Access Control) |

### Telegram Bot

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 6 | Bot setup | Observer | `backend/src/bot/index.ts` | Initialize node-telegram-bot-api, command handlers | `node-telegram-bot-api` docs |
| 7 | Cycle summary notification | Observer | `backend/src/bot/notifications/cycleSummary.ts` | Auto-send cycle summary: symbols scanned, predictions, trades executed, PnL | — |
| 8 | Trade alert notifications | Observer | `backend/src/bot/notifications/tradeAlert.ts` | Entry alert (symbol, direction, size, price), Exit alert (PnL, reason, duration) | — |
| 9 | Emergency alert notifications | Observer | `backend/src/bot/notifications/emergencyAlert.ts` | Emergency close, SL hit, drawdown alert | — |
| 10 | Quick commands | Observer | `backend/src/bot/commands.ts` | /pause, /resume, /status, /pnl, /positions — inline keyboard | `docs/architecture/security/index.md` (Access Control) |
| 11 | Config change via bot | Observer | `backend/src/bot/commands/config.ts` | /config — view current config, /set — change preset, /leverage — change leverage | `docs/architecture/multi-tenant/index.md` (Config Hot-Reload) |
| 11b | User preferences loader | Repository | `backend/src/bot/preferences.ts` | Load user_preferences trước khi send notification — check notification_telegram, alert_trade_entry, alert_trade_exit, alert_drawdown, alert_cycle_summary | `docs/database/index.md` (user_preferences table) |

### API Gateway

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 12 | Express server setup | Middleware | `backend/src/server.ts` | Express 5, port 3101, CORS, JSON parsing | `docs/architecture/index.md` |
| 13 | Rate limiting | Middleware | `backend/src/middleware/rateLimiter.ts` | Per-user: 60 req/min, 5 config changes/min, 30 Telegram msg/min | `docs/architecture/security/index.md` (Rate Limiting) |
| 14 | Health endpoint | — | `backend/src/routes/health.ts` | GET /health — DB status, worker status, uptime | `docs/operations/index.md` |
| 15 | Positions API | — | `backend/src/routes/positions.ts` | GET /api/positions (user's open positions) | `docs/architecture/security/index.md` (API Endpoints) |
| 16 | Config API | — | `backend/src/routes/config.ts` | GET /api/config, POST /api/config (update, validate, hot-reload) | `docs/architecture/security/index.md` (API Endpoints) |
| 17 | Trading control API | — | `backend/src/routes/trading.ts` | POST /api/trading/pause, POST /api/trading/resume, GET /api/balance, GET /api/pnl | `docs/architecture/security/index.md` (API Endpoints) |
| 18 | Audit log API | — | `backend/src/routes/audit.ts` | GET /api/audit (user's audit trail) | `docs/database/index.md` (audit_logs table) |
| 19 | Admin endpoints | — | `backend/src/routes/admin.ts` | GET /api/admin/users, GET /api/admin/proxies, POST /api/admin/emergency — auth required (admin role check) | `docs/architecture/security/index.md` (Admin Endpoints) |
| 20 | Discord webhook migration | — | `backend/src/observation/discordWebhook.ts` | Refactor existing `postAIConversation()` để sanitize control characters, truncate embed fields ≤ 900 chars, handle rate limits | `docs/integrations/index.md` (Discord webhook) |

### SOC Monitoring

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 22 | SOC monitoring pipeline | Pipeline | `backend/src/monitoring/socPipeline.ts` | 8-phase SOC cycle: Critical → Health → Integrity → Positions → Scoring → Learning → PnL → Performance → Exchange → Cooldowns | `skills/signal-gate-monitor/SKILL.md` |
| 23 | SOC SQL queries | Repository | `backend/src/monitoring/queries.ts` | PostgreSQL queries cho từng SOC phase — mọi query có WHERE user_id, per-user isolation | `skills/signal-gate-monitor/references/sql-queries.md` |
| 24 | SOC thresholds config | Strategy | `backend/src/monitoring/thresholds.ts` | Configurable thresholds: memory, positions, predictions, scoring, PnL, LLM latency, exchange health | `skills/signal-gate-monitor/references/thresholds.md` |
| 25 | SOC auto-scheduler | Observer | `backend/src/monitoring/autoScheduler.ts` | Dynamic interval từ system state: 0pos=15m, 1-3pos=5m, >3pos=2m, incident=1m. Anti-duplicate cron | `skills/signal-gate-monitor/SKILL.md` (Phase 7) |
| 26 | SOC verification tasks | — | `backend/src/monitoring/verificationTasks.ts` | Persistent tasks engine: read → execute → auto-complete → audit trail. Duplicate check, state integrity, stuck predictions | `skills/signal-gate-monitor/VERIFICATION_TASKS.md` |
| 27 | SOC post-cycle output | Observer | `backend/src/bot/notifications/socReport.ts` | Format + send SOC cycle report qua Telegram — table output, position detail, incident alerts | `skills/signal-gate-monitor/SKILL.md` (Post-Cycle Output) |
| 28 | SOC incident response | Saga | `backend/src/monitoring/incidentResponse.ts` | Auto-trigger on threshold breach: stop → RCA → alert admin → log incident. Manual fix flow | `skills/signal-gate-monitor/SKILL.md` (Incident Response) |

### Integration

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 29 | Wire auth vào pipeline | — | `backend/src/index.ts` | Bootstrap: server + bot + workers + DB + SOC pipeline, hot-reload listener, graceful shutdown hooks | `docs/architecture/index.md` |

### Quality Control

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 30 | **Quality Check: Telegram auth** | — | `backend/src/auth/__tests__/` | Test init_data validation (valid/invalid hash), JWT create/validate/revoke, session expiry | `docs/architecture/multi-tenant/index.md` (Telegram Auth flow) |
| 31 | **Quality Check: Bot notifications** | — | `backend/src/bot/__tests__/` | Test notification formatting, command handlers (pause/resume/status), inline keyboard | — |
| 32 | **Quality Check: API endpoints** | — | `backend/src/routes/__tests__/` | Test auth middleware (valid/invalid JWT), rate limiting (60 req/min), all API endpoints return correct status codes | `docs/architecture/security/index.md` (API Endpoints, Rate Limiting) |
| 33 | **Quality Check: SOC pipeline** | Pipeline | `backend/src/monitoring/__tests__/` | Test SOC cycle phases, threshold breach detection, incident response flow, auto-scheduler intervals, verification tasks engine | `skills/signal-gate-monitor/SKILL.md` |
| 34 | **Quality Check: Compile** | — | — | `npx tsc --noEmit` → 0 errors | — |
