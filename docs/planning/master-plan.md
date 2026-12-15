# Master Plan — Signal Gate AI Implementation

> DDD Multi-Tenant: 10 phases, sequential with parallel opportunities

---

## Dependency Graph

```
Phase 1: DDD Folder Structure + TS Shell
    ↓
Phase 2: Config Extraction (YAML → JSON + Zod)
    ↓
┌── Phase 3: Deterministic Scoring (L4 Decision + L7 Learning) ──┐
│  Phase 4: Market Domain (L1 MFR + L2 Direction + Shared Cache) ├──→ Phase 5: Signal Domain (L3 Gate) + Entry Domain (L5 Cascade)
└── Phase 6: Position Domain (L6 State Machine) ─────────────────┘
    ↓
Phase 7: PostgreSQL + Drizzle Schema + Repositories + Migration
    ↓
Phase 7.5: Seed Test User + Bypass Auth (test mode)
    ↓
Phase 8: Telegram Auth + Bot API + API Gateway
    ↓
Phase 9: Multi-Exchange Adapter + Proxy Pool
    ↓
Phase 10: Live Integration Test (testnet + seed user)
```

**Note:** Phase 3, 4, 6 có thể chạy **song song** — cả 3 chỉ depend Phase 1+2. Phase 5 cần output từ Phase 3 (Decision) + Phase 4 (Market). Phase 6 độc lập hoàn toàn. Phase 7.5 là script ngắn seed test user vào DB — làm ngay sau Phase 7 để test pipeline sớm. Phase 10 test end-to-end trên testnet với seed user — khi OK → enable Telegram auth cho user thật.

---

## Phase Summary

| Phase | Title | Purpose | Key Output | Depends On | Persistence | Testnet? |
|-------|-------|---------|------------|------------|-------------|----------|
| **1** | DDD Structure | Scaffold folder structure, type definitions, interfaces | `backend/src/domains/` tree, shared types | — | N/A (types only) | ❌ |
| **2** | Config Extraction | Move YAML config → JSON files + Zod validation | `backend/src/config/schemas/` + validators | Phase 1 | N/A (file-based) | ❌ |
| **3** | Deterministic Scoring | Replace LLM Lead Analyst + Learning Engine with deterministic logic | L4 Decision Tree + L7 Pattern Counting | Phase 1, 2 | In-memory (patterns, predictions) | ❌ |
| **4** | Market Domain | Implement L1 MFR + L2 Direction + shared data cache | `backend/src/domains/market/` with Noisy-OR | Phase 1, 2 | In-memory (market cache) | ❌ |
| **5** | Signal + Entry | Implement L3 Gate scoring + L5 5-Tier cascade | `backend/src/domains/signal/` + `entry/` | Phase 1, 2, 4 | In-memory (gate results, entry results) | ❌ |
| **6** | Position Domain | Implement L6 state machine (80% PnL) | `backend/src/domains/position/` with SL Guardian | Phase 1, 2 | In-memory (positions, trade history) | ❌ |
| **7** | PostgreSQL + Drizzle | Replace SQLite with PostgreSQL, Drizzle ORM, migration | Drizzle schema, repositories, migration | Phase 1-6 | PostgreSQL (migrate in-memory → DB) | ❌ |
| **7.5** | Seed Test User | Seed 1 test user + bypass auth + testnet API keys | Seed script, test user in DB, auth bypass config | Phase 7 | PostgreSQL | ❌ |
| **8** | Telegram Auth + Bot + SOC | Telegram Mini App auth, bot notifications, API gateway, SOC monitoring pipeline | JWT auth, bot handlers, Express routes, SOC pipeline + queries + thresholds + auto-scheduler | Phase 7, 7.5 | PostgreSQL | ❌ |
| **9** | Multi-Exchange + Proxy | Multi-exchange adapters, proxy routing, health check | Bybit/OKX adapters, proxy router, testnet support | Phase 7, 7.5 | PostgreSQL | ✅ (testnet) |
| **10** | Live Integration Test | End-to-end test full pipeline on testnet with seed user | Pipeline test report, bug fixes, production readiness | Phase 8, 9 | PostgreSQL | ✅ (testnet) |

**⚠️ In-memory strategy (Phase 3-6):** Các domain chạy với in-memory store (Map/Record) cho đến khi Phase 7 bring PostgreSQL. Phase 7 sẽ migrate in-memory data → DB tables và replace in-memory stores bằng repository pattern. Không cần temporary file-based persistence.

**⚠️ Phase 7.5 — Seed Test User:** Ngay sau khi có PostgreSQL (Phase 7), chạy seed script để tạo test user. Mục đích: test full pipeline sớm với code production thật, không phải chờ Telegram auth hoàn thành.
- Seed user: `test-001` (status=active, bypass auth)
- Testnet API keys từ `.env.test`
- Conservative preset config
- Bypass Telegram init_data validation cho test user

**⚠️ Phase 10 — Live Integration Test:** Test end-to-end full pipeline trên testnet với seed user. Khi pipeline OK → enable Telegram auth cho user thật. Không dùng real money — chỉ testnet.

**⚠️ scannerWorker.ts integration order:** File `backend/src/workers/scannerWorker.ts` sẽ bị modify bởi 3 phases theo thứ tự:
1. **Phase 3** (task 10): Wire L4 Decision Orchestrator → replace `batchLeadAnalyze()`
2. **Phase 5** (task 12): Wire L3 Gate + L5 Entry cascade → full pipeline chain
3. **Phase 9** (task 13): Wire multi-user cycle → per-user sequential execution

Mỗi phase commit riêng, phase sau build trên phase trước. Không merge parallel.

**⚠️ Workflow docs (AI phải đọc khi implement):**
- Entry workflow: `docs/architecture/workflows/entry-flow.md` — 5-Tier cascade, order placement, evidence at entry
- Position workflow: `docs/architecture/workflows/position-flow.md` — state machine, SL trailing, SQL debug queries
- Order lifecycle: `docs/architecture/workflows/order-lifecycle.md` — full state journey PENDING → LEARNED
- Reconciliation: `docs/architecture/workflows/reconciliation.md` — DB vs exchange sync, recovery
- Connection manager: `docs/architecture/exchange/connection-manager.md` — API key per user, decrypt, pool

**⚠️ Design Patterns (AI phải đọc TRƯỚC khi implement):**
- Pattern catalog: `docs/architecture/design-patterns.md` — 16 patterns với AI-First guidelines
- Pattern routing: `docs/index.md` section 5 — Pattern → File mapping nhanh
- Mỗi task trong phase task lists có cột "Pattern" tag → AI refer design-patterns.md → implement đúng pattern

---

## Tech Stack

| Component | Technology |
|-----------|------------|
| Database | PostgreSQL + Drizzle ORM |
| Config | JSON files + Zod runtime validation |
| Auth | Telegram init_data → JWT (`jose`) |
| Scoring | Deterministic (Decision Tree, Pattern Counting) |
| Scheduling | `node-cron` |
| Notifications | Telegram Bot API |
| Exchange | ccxt + Binance/Bybit/OKX + proxy (testnet support) |
| TypeScript | `strict: true` |

---

## Quality Gate (applies to ALL phases)

Mỗi phase PHẢI đạt các tiêu chí sau trước khi đóng:

| Criteria | Check |
|----------|-------|
| **TypeScript** | `npx tsc --noEmit` → 0 errors |
| **Unit Tests** | `npm run jest -- --testPathPattern=phase-X` → pass |
| **Test Coverage** | ≥ 60% coverage for new code |
| **Lint** | No ESLint errors (if configured) |
| **Business Logic Review** | CODE_REVIEW.md Step 2 checklist — tất cả items pass (formula, state machine, thresholds, domain rules) |
| **Docs** | Code matches docs/architecture/ spec |
| **Commit** | Each task committed separately, sau khi @code-reviewer APPROVED |

**Phase 10 additional gates:**
| Criteria | Check |
|----------|-------|
| **Testnet pipeline** | Full cycle: scanner → market → signal → decision → entry → position → learning |
| **State transitions** | All 8 position states tested on testnet |
| **Error recovery** | Exchange down → circuit breaker → recover → resume |
| **Notifications** | Telegram alert on entry/exit/emergency |
| **PnL tracking** | Correct PnL calculation on testnet trades |

---

## New Dependencies

```bash
npm install pg drizzle-orm drizzle-kit jose node-telegram-bot-api express-rate-limit node-cron
npm install -D @types/pg @types/node-telegram-bot-api
```

---

## Risk & Mitigation

| Risk | Impact | Mitigation |
|------|--------|------------|
| PostgreSQL setup complexity | High | Phase 7 có Drizzle migration tool — auto-generate schema |
| Breaking system during phased build | High | Mỗi phase build trên phase trước, quality gate chặn lỗi trước khi sang phase sau |
| Telegram API rate limits | Medium | Rate limiting built-in, batch notifications |
| Exchange API changes | Medium | Adapter pattern isolates changes |
| Config migration errors | Medium | Zod validation catches errors at runtime |
| Testnet ≠ production behavior | Medium | Phase 10 testnet first → document differences → adjust before production |
| Seed user bypass leaks to prod | Low | Bypass config flag `TEST_MODE=true` — must be `false` in production deploy |
