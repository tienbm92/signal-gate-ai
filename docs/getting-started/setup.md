# Setup Guide — Signal Gate AI

> DDD Multi-Tenant Architecture

---

## Requirements

| Tool | Version | Purpose |
|------|---------|---------|
| Node.js | >= 20.x | Runtime |
| npm | >= 10.x | Package manager |
| PostgreSQL | >= 15 | Database |
| Git | Latest | Version control |

## Accounts

- **Binance** (or Testnet) — API key for data + trading
- **Telegram Bot** — Auth via Mini App, notifications

## Quick Start

```bash
cd signal-gate-ai/backend
npm install
npx tsc --noEmit        # 0 errors
npm run dev             # Dev mode
```

## Architecture

```
Telegram Mini App / Bot
        ↓
API Gateway (JWT auth + rate limit)
        ↓
Trading Engine (DDD Domains)
  Market → Signal → Decision → Entry → Position → Learning
        ↓
Exchange Orchestrator + Proxy
  Binance / Bybit / OKX Adapters
```

## Components

| Component | Purpose |
|-----------|---------|
| Telegram Bot | Auth (initData → JWT), monitoring, strategy setup |
| API Gateway | REST API with JWT auth, rate limiting |
| User DB | PostgreSQL (users, configs, exchanges, audit) |
| Proxy Router | Per-user proxy routing, health check, failover |
| Exchange Orchestrator | Multi-exchange parallel execution |
| Config Hot-Reload | Per-user config, versioned, apply at cycle boundary |

## Setup Flow

```
1. User contacts admin → pre-approved
2. Admin creates user account + assigns proxy
3. User opens Telegram Mini App → auth via initData
4. User sets strategy preset (Conservative / Balanced / Aggressive / Custom)
5. System starts trading cycle for user
6. User monitors via Telegram notifications
```

## Roadmap

| Phase | Status | Description |
|-------|--------|-------------|
| **Phase 1**: DDD folder structure | Not started | Scaffold backend/src/domains |
| **Phase 2**: Config extraction | Not started | YAML → JSON + Zod validation |
| **Phase 3**: Deterministic scoring | Not started | Replace AI with Decision Tree + Pattern Counting |
| **Phase 4**: Market Domain | Not started | L1 MFR + L2 Direction + shared data cache |
| **Phase 5**: Signal + Entry | Not started | L3 Gate + L5 5-Tier cascade |
| **Phase 6**: Position Domain | Not started | L6 state machine (80% PnL) |
| **Phase 7**: PostgreSQL + Drizzle | Not started | DB schema, repositories, migration |
| **Phase 8**: Telegram auth + bot | Not started | JWT auth, bot handlers, API gateway |
| **Phase 9**: Multi-exchange + proxy | Not started | Bybit/OKX adapters, proxy pool |

## Troubleshooting

| Issue | Solution |
|-------|----------|
| Scanner timeout | Check `backend/logs/backend.log` |
| Entry not executing | Check Gate score >= threshold, MFR not HIGH |
| SL not moving | Check `slGuardian.ts` logs + `protectiveConfig.ts` |
| LLM timeout | Check Kilo ACP provider |
| Discord not sending | Check webhook URLs in `secrets.yaml` |
| DB error | `psql -d signal_gate` to inspect |
