# Phase 7: PostgreSQL + Drizzle Schema + Repositories + Migration

## Mục tiêu
Triển khai PostgreSQL. Tạo Drizzle ORM schema, repositories, migration từ schema cũ. Bao gồm archive mechanism.

## Tài liệu BẮT BUỘC đọc trước
- `docs/index.md` — Docs index, AI Routing Guide, System Vision, Component Mapping, Build & Run

## Phụ thuộc
- Phase 1-6 (domains đã implement, cần persist data)

## Docs tham chiếu
- `docs/database/index.md` — 33 tables (26 active + 7 archive), columns, relationships, migration plan, archive strategy
- `docs/architecture/multi-tenant/index.md` — DB schema (users, user_exchanges, user_configs)
- `docs/architecture/security/index.md` — Audit trail schema, API key encryption
- `docs/architecture/workflows/entry-flow.md` — predictions, positions, audit_logs at entry
- `docs/architecture/workflows/position-flow.md` — position_state_log, trade_details, state transitions
- `docs/architecture/workflows/reconciliation.md` — reconcile flow, recover positions
- `docs/standards/tech-stack.md` — PostgreSQL + Drizzle justification

## Tasks

### Setup

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|------|----------|---------------|
| 1 | Install dependencies | — | `npm install pg drizzle-orm drizzle-kit`, `npm install -D @types/pg` | `docs/standards/tech-stack.md` |
| 2 | DB connection | — | `backend/src/db/connection.ts` | PostgreSQL connection pool via `pg`: pool size 10-20, idle timeout 30s, connection retry with exponential backoff, env vars (DATABASE_URL) | `docs/standards/tech-stack.md` |
| 3 | Graceful shutdown | — | `backend/src/db/shutdown.ts` | Close connection pool on SIGTERM/SIGINT, wait for pending queries, timeout after 10s | `docs/standards/tech-stack.md` |
| 4 | Drizzle config | — | `backend/src/db/drizzle.config.ts` | Drizzle-kit config, schema path, migrations path | Drizzle docs |
| 5 | Drizzle schema (User Management) | Repository | `backend/src/db/schema/users.ts` | users, user_exchanges, user_configs, user_preferences tables | `docs/database/index.md` (Section 1) |
| 6 | Drizzle schema (Trading) | Event Sourcing | — | `backend/src/db/schema/trading.ts` | predictions (+ skip_reason), positions (+ fill_latency_ms, slippage_pct), position_state_log (+ price_at_transition, unrealized_pnl_usdt, market_price_source), trades (+ prediction_id, expected_entry_price, final_sl_price, take_profit, closed_size, entry_fee_usdt, exit_fee_usdt, total_funding_usdt, total_fees_usdt, net_pnl_usdt, is_partial, parent_trade_id, scale_out_count, scale_out_total_pnl_usdt, gate_score_at_entry, funding_rate_at_entry, slippage_usdt, fill_latency_ms), trade_details (+ position_id FK nullable, + user_id denormalized) | `docs/database/index.md` (Section 2) |
| 7 | Drizzle schema (Market Data) | Cache-Aside | `backend/src/db/schema/market.ts` | market_data_cache, global_market_context, sr_levels (+ user_id FK), symbol_cooldowns (+ user_id PK) | `docs/database/index.md` (Section 3) |
| 8 | Drizzle schema (Learning) | — | `backend/src/db/schema/learning.ts` | trade_insights, distilled_rules (conditions JSONB), pattern_stats, symbol_profiles | `docs/database/index.md` (Section 4) |
| 9 | Drizzle schema (Capital) | — | `backend/src/db/schema/capital.ts` | balance_snapshots, exchange_balances | `docs/database/index.md` (Section 5) |
| 10 | Drizzle schema (Infrastructure) | — | `backend/src/db/schema/infra.ts` | proxies, exchange_health, audit_logs (+ config_change flow), sessions, llm_usage_logs, cycle_summaries (+ config_version), income_records | `docs/database/index.md` (Section 6) |
| 11 | Drizzle schema (Archive) | — | `backend/src/db/schema/archive.ts` | predictions_archive, position_state_log_archive, trade_details_archive, audit_logs_archive, llm_usage_archive, cycle_summaries_archive, market_data_archive — all with `archived_at` column | `docs/database/index.md` (Section 7) |
| 12 | Schema index file | — | `backend/src/db/schema/index.ts` | Re-export tất cả Drizzle schemas | — |

### Repositories

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|------|----------|---------------|
| 13 | User repository | Repository | `backend/src/db/repositories/userRepository.ts` | CRUD users, get by telegram_id, status update | `docs/database/index.md` (users table) |
| 14 | Exchange repository | Repository | `backend/src/db/repositories/exchangeRepository.ts` | Get enabled exchanges per user, API key CRUD (encrypted), cycle tracking | `docs/database/index.md` (user_exchanges table) |
| 15 | Config repository | Repository | `backend/src/db/repositories/configRepository.ts` | Get latest config (MAX version), create new version, version history | `docs/database/index.md` (user_configs table) |
| 16 | User preferences repository | Repository | `backend/src/db/repositories/preferencesRepository.ts` | CRUD user preferences, notification settings | `docs/database/index.md` (user_preferences table) |
| 17 | Prediction repository | Repository | `backend/src/db/repositories/predictionRepository.ts` | Create prediction, get by user+status, expire old predictions, skip_reason tracking | `docs/database/index.md` (predictions table) |
| 18 | Position repository | Repository | `backend/src/db/repositories/positionRepository.ts` | CRUD positions, get open positions per user, state update, peak_price tracking | `docs/database/index.md` (positions table) |
| 19 | Position state log repository | Repository | `backend/src/db/repositories/stateLogRepository.ts` | Append state transition, query history per position | `docs/database/index.md` (position_state_log table) |
| 20 | Trade repository | Repository | `backend/src/db/repositories/tradeRepository.ts` | Create trade, get trade history, PnL aggregation, market context columns | `docs/database/index.md` (trades table) |
| 21 | Trade details repository | Repository | `backend/src/db/repositories/tradeDetailsRepository.ts` | 2-phase insert: position_id first, trade_id later; query per position/trade | `docs/database/index.md` (trade_details table + position_id FK) |
| 22 | Learning repository | Repository | `backend/src/db/repositories/learningRepository.ts` | CRUD trade_insights, distilled_rules (conditions JSONB), pattern_stats | `docs/database/index.md` (Section 4 tables) |
| 23 | Balance repository | Repository | `backend/src/db/repositories/balanceRepository.ts` | Create snapshot, get latest balance, query drawdown history | `docs/database/index.md` (balance_snapshots table) |
| 24 | Exchange balance repository | Repository | `backend/src/db/repositories/exchangeBalanceRepository.ts` | CRUD per-exchange balances, query by user+exchange+asset | `docs/database/index.md` (exchange_balances table) |
| 25 | Audit repository | Repository | `backend/src/db/repositories/auditRepository.ts` | Append-only audit log, query by user/action | `docs/database/index.md` (audit_logs table) |
| 26 | Cycle summary repository | Repository | `backend/src/db/repositories/cycleRepository.ts` | Append cycle summary, query performance history | `docs/database/index.md` (cycle_summaries table) |
| 27 | Income repository | Repository | `backend/src/db/repositories/incomeRepository.ts` | Append income record, sync from exchange, query by type | `docs/database/index.md` (income_records table) |
| 28 | Exchange health repository | Repository | `backend/src/db/repositories/exchangeHealthRepository.ts` | CRUD exchange health status, update failure count, query down exchanges | `docs/database/index.md` (exchange_health table) |
| 29 | Symbol cooldown repository | Repository | `backend/src/db/repositories/cooldownRepository.ts` | Per-user cooldown CRUD, streak tracking, query by user+exchange+symbol | `docs/database/index.md` (symbol_cooldowns + user_id PK) |
| 30 | Archive repository | Repository | `backend/src/db/repositories/archiveRepository.ts` | Batch INSERT INTO archive + DELETE FROM source, aggregate before archive (balance_snapshots, cycle_summaries, llm_usage_logs) | `docs/database/index.md` (Section 7: Archive Strategy) |

### Migration

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|------|----------|---------------|
| 31 | Migration: legacy → new schema | — | `backend/src/db/migrations/001_legacy_to_new.ts` | Mapping legacy tables → new schema, remove obsolete AI tables, add user_id to all tables (including sr_levels, trade_details), add market context columns to trades, add skip_reason to predictions, add position_id + user_id to trade_details, add user_id to symbol_cooldowns, add config_version to cycle_summaries | `docs/database/index.md` (Migration Strategy table) |
| 32 | API key encryption utility | — | `backend/src/utils/encryption.ts` | AES-256-GCM encrypt/decrypt, key from env var, IV alongside data | `docs/architecture/security/index.md` (API Key Encryption) |

### Archive Worker

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|------|----------|---------------|
| 33 | ArchiveWorker | — | `backend/src/workers/archiveWorker.ts` | Daily cron (3:00 AM), batch INSERT archive + DELETE source, aggregate before delete (balance_snapshots → daily avg, cycle_summaries → daily sum, llm_usage_logs → daily sum), alert on failure, transaction-safe | `docs/database/index.md` (Archive Job — Cron Schedule) |

### Quality Control

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|------|----------|---------------|
| 34 | **Quality Check: Schema integrity** | — | `backend/src/db/__tests__/schema.test.ts` | Test Drizzle schema match database: tất cả 33 tables có đúng columns, types (DECIMAL cho prices), constraints, indexes. Verify: trade_details (user_id denormalized, position_id FK nullable), symbol_cooldowns (user_id PK), sr_levels (user_id FK), predictions (skip_reason), cycle_summaries (config_version), trades (prediction_id, final_sl_price, fee columns, is_partial, etc), position_state_log (price_at_transition, unrealized_pnl_usdt), positions (fill_latency_ms, slippage_pct), all archive tables have archived_at + inherit user_id | `docs/database/index.md` (tất cả table definitions) |
| 35 | **Quality Check: Repository CRUD** | — | `backend/src/db/__tests__/repositories.test.ts` | Test từng repository: create, read, update, delete, edge cases (duplicate key, FK violation). Test trade_details 2-phase insert (position_id first, trade_id later). Test symbol_cooldowns per-user. Test archive batch insert+delete | `docs/database/index.md` (indexes, constraints) |
| 36 | **Quality Check: Migration** | — | `backend/src/db/__tests__/migration.test.ts` | Test migration script: legacy data → new format, no data loss, API keys encrypted, market context preserved, predictions skip_reason backfilled, trade_details position_id backfilled, symbol_cooldowns user_id backfilled | `docs/database/index.md` (Migration Strategy table) |
| 37 | **Quality Check: Encryption** | — | `backend/src/db/__tests__/encryption.test.ts` | Test AES-256-GCM: encrypt → decrypt roundtrip, different keys produce different ciphertext, key rotation | `docs/architecture/security/index.md` |
| 38 | **Quality Check: L7 trade columns** | — | `backend/src/db/__tests__/tradeColumns.test.ts` | Test trades table có đủ columns cho L7: sl_price, market_direction_at_entry, volume_ratio_at_entry, rsi_at_entry, signal_type_at_entry, mfr_score_at_entry, mfr_label_at_entry | `docs/architecture/scoring-system/layer7.md` (analyzeClosedTrade) |
| 39 | **Quality Check: Archive mechanism** | — | `backend/src/db/__tests__/archive.test.ts` | Test ArchiveWorker: batch INSERT + DELETE trong transaction, aggregate logic (daily avg/sum), archived_at column set, rollback on failure, schedule (3:00 AM) | `docs/database/index.md` (Archive Strategy) |
| 40 | **Quality Check: Compile** | — | `npx tsc --noEmit` → 0 errors | — |
