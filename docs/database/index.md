# Database Schema — Signal Gate AI

> PostgreSQL + Drizzle ORM — Multi-tenant, per-user isolated data, archive-ready

---

## ⚠️ Deprecation Notice

### Legacy Database Class (`src/memory/database.ts`)

**Status: DEPRECATED — sẽ bị xóa trong version tới.**

- `Database` class (2205 lines) là legacy wrapper từ thời SQLite migration
- Chứa SQLite-specific syntax: `INSERT OR IGNORE`, `last_insert_rowid()`, `changes()` — **không hoạt động trên PostgreSQL**
- Chỉ còn được instantiate bởi `baseAgent.ts` (cho prompt logging)
- 35 files khác chỉ `import type { Database }` — type-only, safe để remove
- **Canonical system:** V3 Drizzle ORM repositories (`src/db/repositories/`) — 41 files import

**Migration plan:**
1. Move prompt logging từ `Database` sang logger module
2. Remove `import type { Database }` khỏi tất cả files
3. Delete `src/memory/database.ts`

---

## Overview

### Triết lý thiết kế

1. **Per-user isolation** — Mỗi user chỉ nhìn thấy data của mình (WHERE user_id = ...)
2. **Audit trail** — Mọi thay đổi config, trade, position đều được log
3. **No cross-pollution** — Learning patterns của user A không ảnh hưởng user B
4. **Versioned config** — Không overwrite, lưu history mọi thay đổi
5. **Exchange-scoped** — API keys, positions, trades gắn với exchange cụ thể
6. **DECIMAL for money** — Giá, PnL dùng DECIMAL, không REAL (precision cho BTC $100K+)
7. **Archive-ready** — Tables lưu ngắn hạn có cơ chế archive → cold storage, tránh tràn bộ nhớ
8. **100% data capture** — Không bỏ sót dữ liệu từ sàn, scoring, hay learning

### Schema Groups

| Group | Tables | Vai trò |
|-------|--------|---------|
| **User Management** | `users`, `user_exchanges`, `user_configs`, `user_preferences` | Quản lý tài khoản, config, exchange connections, preferences |
| **Trading** | `predictions`, `positions`, `position_state_log`, `trades`, `trade_details` | Cycle → prediction → position → trade lifecycle |
| **Market Data** | `market_data_cache`, `global_market_context`, `sr_levels`, `symbol_cooldowns` | Shared cache, Fear&Greed, S/R levels, cooldown |
| **Learning** | `trade_insights`, `distilled_rules`, `pattern_stats`, `symbol_profiles` | Post-trade analysis, pattern extraction, rules |
| **Outcome Tracking** | `signal_outcomes`, `component_stats` | Signal context + outcome capture, roll-up stats cho manual audit |
| **Capital** | `balance_snapshots`, `exchange_balances` | Balance tracking, drawdown monitoring |
| **Infrastructure** | `proxies`, `exchange_health`, `audit_logs`, `sessions`, `llm_usage_logs`, `cycle_summaries`, `income_records` | Proxy, exchange health, audit, JWT, LLM costs, cycle history, income |
| **Archive** | `predictions_archive`, `position_state_log_archive`, `trade_details_archive`, `audit_logs_archive`, `llm_usage_archive`, `cycle_summaries_archive`, `market_data_archive`, `signal_outcomes_archive` | Cold storage cho tables có volume cao |

**Tổng: 35 tables** (28 active + 7 archive)

---

## 1. User Management

### `users` — Tài khoản người dùng (admin-managed)

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID — system-generated, KHÔNG phải Telegram ID |
| `telegram_user_id` | TEXT | ❌ | — | Telegram user ID (numeric, unique identifier từ Telegram) |
| `telegram_username` | TEXT | ✅ | — | @username từ Telegram |
| `telegram_display_name` | TEXT | ✅ | — | Display name từ Telegram |
| `telegram_init_data_hash` | TEXT | ✅ | — | Hash của initData lần cuối login (cho session validation) |
| `role` | TEXT | ❌ | `'user'` | `'user'` / `'admin'` — admin access cho SOC commands |
| `status` | TEXT | ❌ | `'pending'` | `'pending'` / `'active'` / `'paused'` / `'suspended'` |
| `last_login` | TEXT | ✅ | — | Thời điểm login cuối cùng (qua Telegram Mini App) |
| `invited_by` | TEXT (FK → users) | ✅ | — | Admin nào đã add user này |
| `notes` | TEXT | ✅ | — | Ghi chú nội bộ (admin only) |
| `created_at` | TEXT | ❌ | NOW() | Thời điểm tạo tài khoản |
| `updated_at` | TEXT | ❌ | NOW() | Thời điểm update cuối |

**Row lifecycle:** 1 row = 1 user. **KHÔNG có đăng ký tự do** — admin tạo user (invite-only system). Status ban đầu = `'pending'` cho đến khi user login lần đầu qua Telegram Mini App và xác thực thành công. Không xóa (soft-delete qua status).

**Auth flow (không có social login):**
```
1. Admin tạo user trong hệ thống (POST /api/admin/users)
   → INSERT users row với status = 'pending', telegram_user_id đã biết
2. User mở Telegram Mini App → gửi initData
3. Backend verify HMAC-SHA256 → match telegram_user_id với user trong DB
4. Nếu match → status = 'active', tạo JWT session
5. Nếu không match → reject (user không tồn tại trong hệ thống)
```

**Indexes:** `UNIQUE(telegram_user_id)` — mỗi Telegram account = 1 user.

---

### `user_exchanges` — Kết nối exchange của user

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `user_id` | TEXT (FK → users) | ❌ | — | Owner |
| `exchange` | TEXT | ❌ | — | `'binance'` / `'bybit'` / `'okx'` |
| `api_key_encrypted` | TEXT | ❌ | — | AES-256-GCM encrypted API key |
| `api_secret_encrypted` | TEXT | ❌ | — | AES-256-GCM encrypted API secret |
| `proxy_id` | TEXT (FK → proxies) | ✅ | — | Proxy được gán cho exchange này |
| `enabled` | BOOLEAN | ❌ | `true` | Bật/tắt trading trên exchange này |
| `leverage` | INTEGER | ❌ | `5` | Default leverage |
| `max_position_size_usd` | DECIMAL(12,2) | ❌ | `1000` | Max position size |
| `current_cycle` | INTEGER | ❌ | `0` | Cycle number riêng cho exchange này |
| `created_at` | TEXT | ❌ | NOW() | Thời điểm thêm exchange |

**Row lifecycle:** 1 row = 1 user × 1 exchange. User có thể có nhiều rows (multi-exchange). API keys encrypted trước khi lưu.

**Constraints:** `UNIQUE(user_id, exchange)` — mỗi user chỉ 1 config per exchange.

**Indexes:** `INDEX(user_id, enabled)` — fetch enabled exchanges cho user.

---

### `user_configs` — Chiến thuật của user (versioned)

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `user_id` | TEXT (FK → users) | ❌ | — | Owner |
| `exchange` | TEXT | ❌ | — | Exchange áp dụng config này |
| `version` | INTEGER | ❌ | — | Version number (tăng dần) |
| `config` | JSONB | ❌ | — | Full strategy config (7 domains) |
| `strategy_preset` | TEXT | ❌ | `'balanced'` | `'conservative'` / `'balanced'` / `'aggressive'` / `'custom'` |
| `applied_at_cycle` | INTEGER | ✅ | — | Cycle number mà config này được áp dụng |
| `changed_by` | TEXT | ❌ | — | `'telegram:123456'` hoặc `'api:123456'` |
| `change_reason` | TEXT | ✅ | — | Lý do thay đổi (user note) |
| `created_at` | TEXT | ❌ | NOW() | Thời điểm tạo version |

**Row lifecycle:** Mỗi lần user thay đổi config → INSERT row mới (không UPDATE). System đọc `MAX(version)` để lấy config hiện tại.

**Indexes:** `INDEX(user_id, exchange, version)` — fetch latest config per exchange.

**Constraints:** `UNIQUE(user_id, exchange, version)` — không duplicate version cho cùng user+exchange.

**Config JSONB structure:**
```json
{
  "market": { "mfr": { ... }, "direction": { ... } },
  "signal": { "minScore": 5, "evidence": { ... } },
  "decision": { "alignment": { ... }, "confirmation": { ... } },
  "entry": { "tier0": { ... }, "tier1": { ... }, "tier2": { ... }, "risk": { ... } },
  "position": { "states": { ... }, "trailing": { ... }, "drawdown": { ... } },
  "learning": { "distillation": { ... } }
}
```

---

### `user_preferences` — Cài đặt cá nhân của user

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `user_id` | TEXT (PK, FK → users) | ❌ | — | Owner |
| `timezone` | TEXT | ❌ | `'UTC'` | Timezone hiển thị (e.g. `'Asia/Ho_Chi_Minh'`) |
| `language` | TEXT | ❌ | `'vi'` | `'vi'` / `'en'` |
| `notification_telegram` | BOOLEAN | ❌ | `true` | Nhận thông báo qua Telegram bot |
| `notification_discord` | BOOLEAN | ❌ | `false` | Nhận thông báo qua Discord webhook |
| `alert_trade_entry` | BOOLEAN | ❌ | `true` | Alert khi có trade mới |
| `alert_trade_exit` | BOOLEAN | ❌ | `true` | Alert khi trade đóng |
| `alert_drawdown` | BOOLEAN | ❌ | `true` | Alert khi drawdown vượt threshold |
| `alert_cycle_summary` | BOOLEAN | ❌ | `true` | Gửi summary sau mỗi cycle |
| `default_exchange` | TEXT | ✅ | — | Exchange mặc định khi xem dashboard |
| `updated_at` | TEXT | ❌ | NOW() | Thời điểm update cuối |

**Row lifecycle:** 1 row = 1 user. Tạo khi admin add user, user tự update sau. Tách khỏi `user_configs` vì đây là preference cá nhân, không phải trading strategy.

---

## 2. Trading

### `predictions` — Kết quả Decision Domain (L4)

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `user_id` | TEXT (FK → users) | ❌ | — | Owner |
| `exchange` | TEXT | ❌ | — | Exchange áp dụng |
| `cycle_number` | INTEGER | ❌ | — | Cycle tạo prediction |
| `symbol` | TEXT | ❌ | — | `BTCUSDT`, `ETHUSDT`... |
| `direction` | TEXT | ❌ | — | `'LONG'` / `'SHORT'` / `'SKIP'` |
| `confidence` | DECIMAL(5,4) | ❌ | — | ∈ [0, 1] |
| `entry_zone_high` | DECIMAL(18,8) | ❌ | — | Entry zone upper bound |
| `entry_zone_low` | DECIMAL(18,8) | ❌ | — | Entry zone lower bound |
| `invalidation_level` | DECIMAL(18,8) | ❌ | — | Stop loss level |
| `target_price` | DECIMAL(18,8) | ❌ | — | Take profit level |
| `thesis_ttl_minutes` | INTEGER | ❌ | `60` | Time-to-live cho thesis |
| `reasoning` | TEXT | ✅ | — | Lý do decision |
| `status` | TEXT | ❌ | `'PENDING'` | `'PENDING'` / `'FILLED'` / `'EXPIRED'` / `'CANCELLED'` |
| `skip_reason` | TEXT | ✅ | — | Lý do SKIP (ghi rõ tier nào reject) — ví dụ: `"tier_0: fear_greed_too_low"` |
| `created_at` | TEXT | ❌ | NOW() | Thời điểm tạo |
| `expires_at` | TEXT | ✅ | — | Thời điểm hết hạn |

**Row lifecycle:** Tạo mỗi cycle cho mỗi symbol qualified. Nếu Entry Domain PASS → status = `'FILLED'`, tạo position. Nếu FAIL → status = `'CANCELLED'`, ghi `skip_reason`. Nếu TTL hết → `'EXPIRED'`. Archive sau 30 ngày.

**Indexes:** `INDEX(user_id, status)`, `INDEX(symbol, status)`, `INDEX(cycle_number)`, `INDEX(user_id, status, expires_at) WHERE status = 'PENDING'`, `INDEX(created_at)` (cho archive cleanup)

---

### `positions` — Position đang mở (L6 State Machine)

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `user_id` | TEXT (FK → users) | ❌ | — | Owner |
| `exchange` | TEXT | ❌ | — | Exchange đang giữ position |
| `prediction_id` | TEXT (FK → predictions) | ❌ | — | Prediction đã trigger position này |
| `symbol` | TEXT | ❌ | — | `BTCUSDT` |
| `side` | TEXT | ❌ | — | `'LONG'` / `'SHORT'` |
| `size` | DECIMAL(18,8) | ❌ | — | Size (contracts) |
| `entry_price` | DECIMAL(18,8) | ❌ | — | Giá entry |
| `leverage` | DECIMAL(5,2) | ❌ | `1` | Leverage |
| `stop_loss` | DECIMAL(18,8) | ✅ | — | Current stop loss price |
| `take_profit` | DECIMAL(18,8) | ✅ | — | Current take profit price |
| `state` | TEXT | ❌ | `'NEW'` | State machine state |
| `peak_price` | DECIMAL(18,8) | ✅ | — | Giá cao nhất đạt được (dùng cho trailing) |
| `unrealized_pnl_pct` | DECIMAL(8,4) | ❌ | `0` | PnL % hiện tại |
| `peak_pnl_pct` | DECIMAL(8,4) | ❌ | `0` | PnL % cao nhất đạt được |
| `drawdown_from_peak` | DECIMAL(8,4) | ❌ | `0` | Drawdown từ peak (%) |
| `breakeven_set` | BOOLEAN | ❌ | `false` | Đã move SL về breakeven chưa |
| `time_in_position_min` | INTEGER | ❌ | `0` | Thời gian giữ position (phút) |
| `exchange_position_id` | TEXT | ✅ | — | Position ID trên exchange (dùng để reconcile) |
| `fill_latency_ms` | INTEGER | ✅ | — | Thời gian từ place order đến fill (ms) — đo execution quality |
| `slippage_pct` | DECIMAL(8,4) | ✅ | — | Slippage % = (actual_fill - expected_entry) / expected_entry — đo execution slippage |
| `created_at` | TEXT | ❌ | NOW() | Thời điểm mở |
| `updated_at` | TEXT | ❌ | NOW() | Thời điểm update cuối |

**Row lifecycle:** Tạo khi Entry Domain PASS + order filled. Update state mỗi cycle. Khi position đóng → **KHÔNG xóa** — giữ nguyên với `state = 'CLOSED'` để link với `trades`.

**State values:** `NEW`, `HOLD`, `PROFIT_ZONE`, `TRAIL_ACTIVE`, `LOCK_BE`, `TIGHTEN_SL`, `SCALE_OUT`, `EMERGENCY_CLOSE`, `CLOSED`, `RECOVERED`, `CLOSED`, `RECOVERED`

**Indexes:** `INDEX(user_id, state)`, `INDEX(user_id, symbol)`, `INDEX(exchange_position_id)`, `INDEX(user_id, created_at)` (cho archive cleanup)

---

### `position_state_log` — Lịch sử state transitions

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `position_id` | TEXT (FK → positions) | ❌ | — | Position |
| `user_id` | TEXT (FK → users) | ❌ | — | Owner (denormalized cho query nhanh) |
| `from_state` | TEXT | ❌ | — | State trước |
| `to_state` | TEXT | ❌ | — | State sau |
| `trigger_reason` | TEXT | ❌ | — | Lý do transition (PnL zone, DD, time) |
| `price_at_transition` | DECIMAL(18,8) | ❌ | — | Giá thực tế tại thời điểm transition — cho biết price path của position |
| `pnl_at_transition` | DECIMAL(8,4) | ❌ | `0` | PnL % tại thời điểm transition |
| `unrealized_pnl_usdt` | DECIMAL(12,2) | ✅ | — | PnL USDT tại thời điểm transition — cho biết actual money at risk |
| `stop_loss_at_transition` | DECIMAL(18,8) | ✅ | — | SL price tại thời điểm transition |
| `market_price_source` | TEXT | ✅ | — | `'exchange'` / `'cache'` — price lấy từ đâu |
| `created_at` | TEXT | ❌ | NOW() | Thời điểm transition |

**Row lifecycle:** Append-only. Mỗi state transition = 1 row. Dùng cho audit + debug position state machine. **Volume cao** — mỗi position có thể có 5-20 transitions. Archive sau 90 ngày.

**Indexes:** `INDEX(position_id, created_at)`, `INDEX(user_id, created_at)`, `INDEX(created_at)` (cho archive cleanup)

---

### `trades` — Lịch sử trade đã đóng (IMMUTABLE)

> **Design decision:** `trades` giữ vĩnh viễn, KHÔNG archive. Mỗi scale_out tạo 1 row riêng với `is_partial = true`. Row cuối cùng (phần còn lại close) có `is_partial = false` và `pnl_usdt` = tổng tất cả partial + final.

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `user_id` | TEXT (FK → users) | ❌ | — | Owner |
| `exchange` | TEXT | ❌ | — | Exchange |
| `position_id` | TEXT (FK → positions) | ❌ | — | Position đã đóng |
| `prediction_id` | TEXT (FK → predictions) | ✅ | — | Prediction gốc — link trực tiếp, không cần JOIN positions |
| `symbol` | TEXT | ❌ | — | `BTCUSDT` |
| `side` | TEXT | ❌ | — | `'LONG'` / `'SHORT'` |
| `entry_price` | DECIMAL(18,8) | ❌ | — | Giá entry (fill price thực tế) |
| `expected_entry_price` | DECIMAL(18,8) | ✅ | — | Entry zone midpoint — so với actual để tính slippage |
| `exit_price` | DECIMAL(18,8) | ❌ | — | Giá exit |
| `sl_price` | DECIMAL(18,8) | ❌ | — | Stop loss price lúc entry (L7 sl_proximity_fail) |
| `final_sl_price` | DECIMAL(18,8) | ✅ | — | SL price cuối cùng tại exit (sau khi trail) — phân biệt entry SL vs trailed SL |
| `take_profit` | DECIMAL(18,8) | ✅ | — | Take profit price lúc entry |
| `size` | DECIMAL(18,8) | ❌ | — | Size ban đầu (contracts) |
| `closed_size` | DECIMAL(18,8) | ❌ | — | Size thực tế đóng ( = size nếu không scale_out, < size nếu scale_out trước đó) |
| `leverage` | DECIMAL(5,2) | ❌ | — | Leverage |
| `pnl_usdt` | DECIMAL(12,2) | ❌ | — | Gross PnL (USDT) — cho row final: = tổng partial + final |
| `pnl_pct` | DECIMAL(8,4) | ❌ | — | Gross PnL % (đã nhân leverage) |
| `raw_pnl_pct` | DECIMAL(8,4) | ❌ | — | PnL % (chưa nhân leverage) |
| `entry_fee_usdt` | DECIMAL(8,4) | ❌ | `0` | Fee khi mở position |
| `exit_fee_usdt` | DECIMAL(8,4) | ❌ | `0` | Fee khi đóng position |
| `total_funding_usdt` | DECIMAL(12,4) | ❌ | `0` | Tổng funding fees trong suốt position (có thể âm) |
| `total_fees_usdt` | DECIMAL(12,4) | ❌ | `0` | entry_fee + exit_fee + abs(funding) — tổng tất cả fees |
| `net_pnl_usdt` | DECIMAL(12,2) | ❌ | — | Net PnL = pnl_usdt - total_fees_usdt — số thực user nhận được |
| `exit_reason` | TEXT | ❌ | — | Lý do exit |
| `is_partial` | BOOLEAN | ❌ | `false` | True cho scale_out rows, False cho row cuối cùng |
| `parent_trade_id` | TEXT (FK → trades) | ✅ | — | Link scale_out row với final row (cùng position) |
| `scale_out_count` | INTEGER | ❌ | `0` | Số lần scale_out đã thực hiện (chỉ set trên final row) |
| `scale_out_total_pnl_usdt` | DECIMAL(12,2) | ✅ | — | Tổng PnL từ tất cả scale_outs (chỉ set trên final row) |
| `duration_minutes` | INTEGER | ❌ | — | Thời gian giữ |
| `peak_pnl_pct` | DECIMAL(8,4) | ❌ | — | Peak PnL trong trade |
| `max_drawdown_pct` | DECIMAL(8,4) | ❌ | — | Max drawdown từ peak |
| `gate_score_at_entry` | DECIMAL(5,2) | ✅ | — | L3 gate score × 10 lúc entry (entry quality analysis) |
| `funding_rate_at_entry` | DECIMAL(8,6) | ✅ | — | Funding rate lúc entry (L1 evidence, pattern analysis) |
| `mfr_score_at_entry` | DECIMAL(5,4) | ✅ | — | MFR score lúc entry (L7 mfr_reject_win) |
| `mfr_label_at_entry` | TEXT | ✅ | — | MFR label lúc entry (L7 regime_mismatch) |
| `market_direction_at_entry` | TEXT | ✅ | — | `'BULLISH'` / `'BEARISH'` / `'NEUTRAL'` (L2, L7 counter_trend_win) |
| `volume_ratio_at_entry` | DECIMAL(6,2) | ✅ | — | Volume ratio lúc entry (L7 volume_confirm_win) |
| `rsi_at_entry` | DECIMAL(5,2) | ✅ | — | RSI lúc entry (L7 pattern analysis) |
| `signal_type_at_entry` | TEXT | ✅ | — | Signal type lúc entry (L3: OVERSOLD, OVERBOUGHT, VOLUME_SPIKE, BREAKOUT, NONE) |
| `slippage_usdt` | DECIMAL(8,4) | ✅ | — | Slippage = actual_fill - expected_entry (entry execution quality) |
| `fill_latency_ms` | INTEGER | ✅ | — | Thời gian từ khi place order đến khi fill (ms) |
| `created_at` | TEXT | ❌ | NOW() | Thời điểm entry |
| `closed_at` | TEXT | ❌ | — | Thời điểm exit |

**Row lifecycle:** Tạo khi position đóng. **KHÔNG UPDATE** (immutable). Learning Domain đọc từ đây để phân tích pattern. **Không archive** — đây là data quan trọng nhất cho strategy analysis, giữ vĩnh viễn.

**Scale out flow:**
1. Mỗi lần scale_out → INSERT 1 row với `is_partial = true`, `pnl_usdt` = PnL của phần đã đóng
2. Khi phần cuối cùng đóng → INSERT 1 row với `is_partial = false`, `pnl_usdt` = tổng tất cả (partial + final), `scale_out_count` = số lần scale_out, `scale_out_total_pnl_usdt` = tổng PnL từ partial closes
3. `parent_trade_id` của tất cả rows cùng position → trỏ về final row

**exit_reason values:** `STOP_LOSS`, `TAKE_PROFIT`, `EMERGENCY_CLOSE`, `SCALE_OUT`, `MANUAL`, `TIME_EXPIRED`, `TRAILING_STOP`, `MISSING_ON_EXCHANGE`, `EXCHANGE_CLOSED`

**Indexes:** `INDEX(user_id, closed_at)`, `INDEX(user_id, exit_reason)`, `INDEX(symbol, side)`, `INDEX(user_id, mfr_label_at_entry)`, `INDEX(user_id, signal_type_at_entry)`, `INDEX(position_id)`, `INDEX(prediction_id)`, `INDEX(is_partial)`, `INDEX(user_id, net_pnl_usdt)`

---

### `trade_details` — Chi tiết exit actions

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `trade_id` | TEXT (FK → trades) | ✅ | — | Trade cha (NULL khi position chưa đóng) |
| `position_id` | TEXT (FK → positions) | ✅ | — | Position cha — cho link SL adjustments khi trade_id chưa có |
| `user_id` | TEXT (FK → users) | ❌ | — | Owner (denormalized — tránh JOIN positions/trades cho per-user query) |
| `action_type` | TEXT | ❌ | — | Type của action |
| `action_detail` | JSONB | ✅ | — | Chi tiết action (price, size, reason) |
| `executed_at` | TEXT | ❌ | NOW() | Thời điểm thực hiện |

**Row lifecycle:** Append-only. **Flow 2-phase:**
1. **Trong lúc position mở:** INSERT với `position_id` set, `trade_id = NULL` — cho SL adjustments, trail logs, scale out partial
2. **Khi trade đóng:** Batch UPDATE `SET trade_id = :trade_id WHERE position_id = :position_id AND trade_id IS NULL`

**Volume cao** — mỗi position có thể có nhiều SL adjustments. Archive sau 90 ngày (cùng với position_state_log).

**action_type values:** `TRAIL_SL`, `SCALE_OUT`, `EMERGENCY_CLOSE`, `BREAKEVEN`, `MANUAL_ADJUST`

**action_detail JSONB structure per type:**

| action_type | JSONB fields |
|-------------|-------------|
| `TRAIL_SL` | `{ "old_sl": number, "new_sl": number, "atr_used": number, "atr_timeframe": string, "chandelier_price": number, "highest_high": number, "lowest_low": number, "multiplier": number, "reason": string, "current_price": number }` |
| `SCALE_OUT` | `{ "closed_size": number, "closed_price": number, "remaining_size": number, "pnl_usdt": number, "pnl_pct": number, "fee_usdt": number, "net_pnl_usdt": number }` |
| `EMERGENCY_CLOSE` | `{ "trigger": string, "pnl_pct": number, "pnl_usdt": number, "reason": string, "current_price": number, "sl_price_at_close": number }` |
| `BREAKEVEN` | `{ "entry_price": number, "new_sl": number, "fee_buffer": number, "current_price": number }` |
| `MANUAL_ADJUST` | `{ "field_changed": string, "old_value": number, "new_value": number, "source": string }` |

**Indexes:** `INDEX(trade_id)`, `INDEX(position_id)`, `INDEX(user_id)`, `INDEX(action_type)`, `INDEX(executed_at)` (cho archive cleanup)

---

## 3. Market Data

### `market_data_cache` — Shared market data (fetch once, fan-out)

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | `{exchange}_{symbol}_{timeframe}_{data_type}` |
| `exchange` | TEXT | ❌ | — | `'binance'` / `'bybit'` / `'okx'` |
| `symbol` | TEXT | ❌ | — | `BTCUSDT` |
| `timeframe` | TEXT | ✅ | `'15m'` | Timeframe (`'15m'` / `'1h'` / `'4h'`, NULL cho global data) |
| `data_type` | TEXT | ❌ | — | `'klines'` / `'funding'` / `'orderbook'` / `'oi'` / `'fear_greed'` / `'regime'` / `'btc_summary'` |
| `data` | JSONB | ❌ | — | Raw data |
| `fetched_at` | TEXT | ❌ | NOW() | Thời điểm fetch |
| `ttl_seconds` | INTEGER | ❌ | `600` | TTL (default 10 phút) |

**Row lifecycle:** Update in-place mỗi cycle. Fetch once per exchange → tất cả users trên exchange đó dùng chung. **Không archive** — data tự过期 qua TTL.

**data_type structures:**

| data_type | timeframe | JSONB data structure | Used by |
|-----------|-----------|---------------------|---------|
| `klines` | `15m`, `1h`, `4h` | `{ "open": [...], "high": [...], "low": [...], "close": [...], "volume": [...] }` | L1, L2, L3 |
| `funding` | NULL | `{ "rate": number, "next_funding_time": string }` | L1 (fundingRate evidence) |
| `orderbook` | NULL | `{ "bids": [[price, qty]], "asks": [[price, qty]], "spread": number }` | L2 (orderbookImbalance) |
| `oi` | NULL | `{ "open_interest": number, "oi_change_pct": number }` | L1 (oiChange evidence) |
| `fear_greed` | NULL | `{ "value": number, "label": string, "source": string }` | L5 Tier 0 |
| `regime` | NULL | `{ "type": string, "confidence": number }` | L1 (regimeType evidence) |
| `btc_summary` | NULL | `{ "price": number, "ema_20": number, "ema_50": number, "change_4h_pct": number, "change_24h_pct": number }` | L2, L5 Tier 0 |

**Indexes:** `INDEX(exchange, symbol, timeframe, data_type)`, `INDEX(data_type, fetched_at)`

---

### `global_market_context` — Global market data (không per-exchange)

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `fear_greed_value` | INTEGER | ❌ | — | Fear & Greed index (0-100) |
| `fear_greed_label` | TEXT | ❌ | — | `'extreme_fear'` / `'fear'` / `'neutral'` / `'greed'` / `'extreme_greed'` |
| `btc_price` | DECIMAL(18,8) | ❌ | — | BTC price USD |
| `btc_change_4h_pct` | DECIMAL(8,4) | ❌ | `0` | BTC 4h change % |
| `btc_change_24h_pct` | DECIMAL(8,4) | ❌ | `0` | BTC 24h change % |
| `btc_dominance_pct` | DECIMAL(5,2) | ✅ | — | BTC dominance % |
| `total_market_cap_usd` | DECIMAL(18,2) | ✅ | — | Total crypto market cap |
| `fetched_at` | TEXT | ❌ | NOW() | Thời điểm fetch |

**Row lifecycle:** Single row, update in-place. Fetch từ external API (alternative.me, CoinGecko). Shared cho tất cả users + tất cả exchanges.

---

### `sr_levels` — Support/Resistance levels cache

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `user_id` | TEXT (FK → users) | ❌ | — | Owner — S/R levels phát hiện từ market data analysis của user |
| `exchange` | TEXT | ❌ | — | Exchange |
| `symbol` | TEXT | ❌ | — | `BTCUSDT` |
| `type` | TEXT | ❌ | — | `'support'` / `'resistance'` |
| `price` | DECIMAL(18,8) | ❌ | — | Giá S/R level |
| `strength` | INTEGER | ❌ | — | Strength (1-5, số lần test) |
| `timeframe` | TEXT | ❌ | `'1h'` | Timeframe phát hiện |
| `last_tested_at` | TEXT | ✅ | — | Lần cuối price chạm level này |
| `updated_at` | TEXT | ❌ | NOW() | Thời điểm update |

**Row lifecycle:** Recalculate mỗi cycle hoặc khi có breakout/breakdown. **Per-user** — S/R levels có thể khác nhau tùy timeframe config của mỗi user.

**Constraints:** `UNIQUE(user_id, exchange, symbol, type, price)`

---

### `symbol_cooldowns` — Track symbol bị reject nhiều lần (per-user)

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `user_id` | TEXT (PK, FK → users) | ❌ | — | Owner — mỗi user có cooldown riêng |
| `exchange` | TEXT (PK) | ❌ | — | Exchange context |
| `symbol` | TEXT (PK) | ❌ | — | `BTCUSDT` |
| `cancel_streak` | INTEGER | ❌ | `0` | Số lần cancel liên tiếp |
| `cooldown_until` | TEXT | ✅ | — | Thời điểm hết cooldown |
| `last_cancelled` | TEXT | ✅ | — | Thời điểm cancel cuối |
| `updated_at` | TEXT | ❌ | NOW() | Thời điểm update |

**Row lifecycle:** Entry Domain cancel → streak++. Nếu streak >= 3 → set cooldown_until = now + 2h. Streak reset khi có trade successful. **Per-user** — symbol risky với user A không ảnh hưởng user B.

**Indexes:** `INDEX(user_id, exchange, symbol)`, `INDEX(user_id, cooldown_until)`

---

## 4. Learning

### `trade_insights` — Bài học từ mỗi trade

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `user_id` | TEXT (FK → users) | ❌ | — | Owner |
| `trade_id` | TEXT (FK → trades) | ❌ | — | Trade nguồn |
| `symbol` | TEXT | ❌ | — | `BTCUSDT` |
| `side` | TEXT | ✅ | — | `'LONG'` / `'SHORT'` |
| `outcome` | TEXT | ❌ | — | `'WIN'` / `'LOSS'` / `'BREAKEVEN'` |
| `pnl_pct` | DECIMAL(8,4) | ✅ | — | PnL % |
| `market_condition` | JSONB | ✅ | — | regime, volatility, trend lúc trade |
| `key_indicators` | JSONB | ✅ | — | RSI, ADX, S/R level... |
| `lesson` | TEXT | ❌ | — | Bài học chính |
| `confidence` | DECIMAL(5,4) | ✅ | — | Confidence score sau trade |
| `created_at` | TEXT | ❌ | NOW() | Thời điểm tạo |

**Row lifecycle:** Learning Domain tạo sau khi trade đóng. 1 trade = 1 insight. **Không archive** — insights là knowledge base cho L7.

---

### `distilled_rules` — Rule rút ra từ pattern analysis

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `user_id` | TEXT (FK → users) | ❌ | — | Owner |
| `exchange` | TEXT | ❌ | — | Exchange áp dụng |
| `symbol` | TEXT | ✅ | — | NULL = global rule, có value = symbol-specific |
| `rule_tag` | TEXT | ❌ | — | Identifier cho rule |
| `conditions` | JSONB | ❌ | — | Structured conditions cho matching (xem bên dưới) |
| `condition_desc` | TEXT | ✅ | — | Human-readable description |
| `lesson` | TEXT | ❌ | — | Bài học |
| `action` | TEXT | ❌ | — | `'filter'` / `'boost'` / `'warning'` |
| `confidence` | DECIMAL(5,4) | ❌ | `0` | Confidence score (L5 Tier 0.5 filter ≥ 0.6) |
| `source_trade_count` | INTEGER | ❌ | `1` | Số trade nguồn |
| `win_rate_after` | DECIMAL(5,4) | ✅ | — | Win rate sau khi rule active |
| `is_active` | BOOLEAN | ❌ | `true` | Rule còn hiệu lực không |
| `created_at` | TEXT | ❌ | NOW() | Thời điểm tạo |
| `updated_at` | TEXT | ❌ | NOW() | Thời điểm update |

**Row lifecycle:** Learning Domain distill từ trade_insights. Action = `'filter'` → inject vào Entry Tier 0.5. Action = `'boost'` → tăng weight evidence. **Không archive** — rules là knowledge base.

**conditions JSONB structure:**
```json
{
  "pattern": "regime_mismatch",
  "mfrLabel": "HIGH",
  "signalType": "OVERSOLD",
  "rsiMin": 30,
  "rsiMax": 40,
  "direction": "LONG"
}
```

---

### `pattern_stats` — Thống kê pattern frequency

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `user_id` | TEXT (FK → users) | ❌ | — | Owner |
| `exchange` | TEXT | ❌ | — | Exchange |
| `pattern_id` | TEXT | ❌ | — | Pattern identifier |
| `symbol` | TEXT | ✅ | — | NULL = global pattern, có value = symbol-specific |
| `direction` | TEXT | ✅ | — | NULL = both directions, `'LONG'` / `'SHORT'` |
| `occurrences` | INTEGER | ❌ | `0` | Số lần xuất hiện |
| `wins` | INTEGER | ❌ | `0` | Số lần win |
| `losses` | INTEGER | ❌ | `0` | Số lần loss |
| `win_rate` | DECIMAL(5,4) | ❌ | `0` | Win rate |
| `avg_pnl` | DECIMAL(8,4) | ❌ | `0` | Avg PnL |
| `last_seen` | TEXT | ✅ | — | Lần cuối thấy pattern |
| `is_active` | BOOLEAN | ❌ | `false` | isActive (winRate > 0.4 AND occurrences >= 3) |
| `updated_at` | TEXT | ❌ | NOW() | Thời điểm update |

**Row lifecycle:** Learning Domain update sau mỗi trade đóng. Per-user per-exchange (no cross-pollution). **Không archive** — stats là knowledge base.

**Indexes:** `INDEX(user_id, exchange, pattern_id)`, `INDEX(user_id, exchange, is_active)`

---

### `symbol_profiles` — "Tính cách" từng symbol

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `user_id` | TEXT (FK → users) | ❌ | — | Owner |
| `exchange` | TEXT | ❌ | — | Exchange |
| `symbol` | TEXT | ❌ | — | `BTCUSDT` |
| `display_name` | TEXT | ✅ | — | Tên hiển thị |
| `volatility_tier` | TEXT | ❌ | `'MEDIUM'` | `'LOW'` / `'MEDIUM'` / `'HIGH'` / `'EXTREME'` |
| `long_win_rate` | DECIMAL(5,4) | ❌ | `50` | Win rate cho LONG |
| `short_win_rate` | DECIMAL(5,4) | ❌ | `50` | Win rate cho SHORT |
| `total_trades` | INTEGER | ❌ | `0` | Tổng số trades |
| `total_wins` | INTEGER | ❌ | `0` | Tổng wins |
| `total_losses` | INTEGER | ❌ | `0` | Tổng losses |
| `total_pnl_usdt` | DECIMAL(12,2) | ❌ | `0` | Tổng PnL |
| `last_trade_at` | TEXT | ✅ | — | Thời điểm trade cuối |
| `updated_at` | TEXT | ❌ | NOW() | Thời điểm update |

**Row lifecycle:** Auto-update sau mỗi trade đóng. Per-user per-exchange (BTCUSDT trên Binance ≠ BTCUSDT trên Bybit). **Không archive** — profile tích lũy theo thời gian.

**Indexes:** `INDEX(user_id, exchange, symbol)`

---

## 4b. Outcome Tracking (L8)

### `signal_outcomes` — Signal context + outcome capture

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `user_id` | TEXT (FK → users) | ❌ | — | Owner |
| `exchange` | TEXT | ❌ | Exchange |
| `cycle_number` | INTEGER | ❌ | Cycle tạo signal |
| `symbol` | TEXT | ❌ | `BTCUSDT` |
| `gate_score` | DECIMAL(4,2) | ❌ | L3 score 0-10 |
| `signal_type` | TEXT | ❌ | OVERSOLD/OVERBOUGHT/VOLUME_SPIKE/BREAKOUT/NONE |
| `evidence_scores` | JSONB | ❌ | `{"rsi": 0.8, "macd": 0.5, "volume": 0.83...}` — individual evidence scores |
| `mfr_label` | TEXT | ❌ | LOW/MODERATE/ELEVATED/HIGH |
| `market_direction` | TEXT | ❌ | BULLISH/BEARISH/NEUTRAL |
| `decision_direction` | TEXT | ❌ | LONG/SHORT/SKIP |
| `decision_confidence` | DECIMAL(5,4) | ❌ | ∈ [0, 1] |
| `entry_price` | DECIMAL(18,8) | ✅ | NULL nếu SKIP hoặc chưa entry |
| `exit_price` | DECIMAL(18,8) | ✅ | NULL nếu chưa close |
| `closed_pnl_usdt` | DECIMAL(12,2) | ✅ | Gross PnL |
| `closed_pnl_pct` | DECIMAL(8,4) | ✅ | Gross PnL % |
| `net_pnl_usdt` | DECIMAL(12,2) | ✅ | Net PnL (sau fees) |
| `hold_time_min` | INTEGER | ✅ | Thời gian giữ position |
| `exit_reason` | TEXT | ✅ | STOP_LOSS, TAKE_PROFIT, TRAILING_STOP... |
| `peak_pnl_pct` | DECIMAL(8,4) | ✅ | Peak PnL đạt được |
| `max_drawdown_pct` | DECIMAL(8,4) | ✅ | Max drawdown từ peak |
| `was_win` | BOOLEAN | ✅ | Net PnL > 0 |
| `created_at` | TEXT | ❌ | NOW() — signal emit time |
| `closed_at` | TEXT | ✅ | Trade close time |

**Row lifecycle:** 1 row = 1 signal. INSERT khi Decision Domain output prediction. UPDATE outcome fields khi trade closed. Archive sau 30 ngày (raw data → cold storage).

**Data volume:** ~1KB/record × 50 signals/ngày × 30 ngày = ~1.5 MB active — negligible.

**Indexes:** `INDEX(user_id, exchange, created_at)`, `INDEX(user_id, exchange, gate_score)`, `INDEX(user_id, exchange, signal_type)`, `INDEX(user_id, exchange, mfr_label)`, `INDEX(user_id, exchange, was_win)`

**Purpose:** Dùng cho manual audit — score calibration (score 8 actual win rate bao nhiêu?), component performance per regime (RSI trong bear market perform thế nào?), signal type effectiveness.

---

### `component_stats` — Roll-up cache cho component performance

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `user_id` | TEXT (FK → users) | ❌ | Owner |
| `exchange` | TEXT | ❌ | Exchange |
| `component` | TEXT | ❌ | `rsi`, `macd`, `volume`, `sr_proximity`, `pattern`, `tf_alignment` |
| `regime` | TEXT | ❌ | MFR label tại entry time |
| `window_days` | INTEGER | ❌ | Rollup window: 7, 14, 30 |
| `total_signals` | INTEGER | ❌ | Số signals trong window |
| `win_count` | INTEGER | ❌ | Số signals win |
| `loss_count` | INTEGER | ❌ | Số signals loss |
| `win_rate` | DECIMAL(5,4) | ❌ | Win rate |
| `avg_net_pnl` | DECIMAL(10,4) | ❌ | Avg net PnL |
| `avg_gate_score` | DECIMAL(5,2) | ❌ | Avg gate score của signals có component strong |
| `updated_at` | TEXT | ❌ | Last rebuild time |

**Row lifecycle:** Rebuild mỗi 24h từ `signal_outcomes`. 6 components × 3 regimes × 3 windows = **54 rows/user/exchange** — tiny. Không archive — roll-up giữ vĩnh viễn.

**Purpose:** Query nhanh khi manual audit — không cần scan signal_outcomes table lớn.

---

## 5. Capital Management

### `balance_snapshots` — Balance history + drawdown tracking

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `user_id` | TEXT (FK → users) | ❌ | — | Owner |
| `exchange` | TEXT | ✅ | — | NULL = tổng tất cả exchanges |
| `total_balance_usdt` | DECIMAL(12,2) | ❌ | — | Tổng balance |
| `available_usdt` | DECIMAL(12,2) | ❌ | — | Available balance (chưa dùng) |
| `unrealized_pnl_usdt` | DECIMAL(12,2) | ❌ | `0` | Unrealized PnL |
| `peak_balance_usdt` | DECIMAL(12,2) | ❌ | `0` | Peak balance đạt được |
| `drawdown_from_peak_pct` | DECIMAL(8,4) | ❌ | `0` | Drawdown % từ peak |
| `snapshot_type` | TEXT | ❌ | `'cycle'` | `'cycle'` / `'hourly'` / `'daily'` |
| `created_at` | TEXT | ❌ | NOW() | Thời điểm snapshot |

**Row lifecycle:** Snapshot mỗi cycle (hoặc hourly/daily). Dùng cho drawdown monitoring, SOC alerts, performance chart. **Volume cao** — mỗi cycle = 1 row per user. Archive sau 180 ngày (giữ daily aggregate).

**⚠️ CURRENT STATUS (2026-06-08):** Table exists but **0 rows** — no code writes snapshots yet. Fix planned in `docs/plans/daily-pnl-fee-fix-plan.md` Phase 4.2.

**Workflow spec:** [`docs/operations/balance-snapshot-workflow.md`](../operations/balance-snapshot-workflow.md)
**Daily PnL spec:** [`docs/operations/daily-pnl-calculation.md`](../operations/daily-pnl-calculation.md)

**Indexes:** `INDEX(user_id, exchange, created_at)`, `INDEX(user_id, drawdown_from_peak_pct)`, `INDEX(created_at)` (cho archive cleanup)

---

### `exchange_balances` — Real-time balance per exchange

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `user_id` | TEXT (FK → users) | ❌ | — | Owner |
| `exchange` | TEXT | ❌ | — | Exchange |
| `asset` | TEXT | ❌ | — | `'USDT'` / `'BTC'` / `'ETH'`... |
| `free` | DECIMAL(18,8) | ❌ | `0` | Free balance |
| `locked` | DECIMAL(18,8) | ❌ | `0` | Locked in orders/positions |
| `total` | DECIMAL(18,8) | ❌ | `0` | Free + locked |
| `fetched_at` | TEXT | ❌ | NOW() | Thời điểm fetch từ exchange |

**Row lifecycle:** Fetch từ exchange API mỗi cycle. Update in-place per user+exchange+asset. **Không archive** — overwrite mỗi cycle.

**Indexes:** `INDEX(user_id, exchange, asset)`

---

## 6. Infrastructure

### `proxies` — Proxy pool

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `url` | TEXT | ❌ | — | `socks5://user:pass@host:port` |
| `status` | TEXT | ❌ | `'active'` | `'active'` / `'degraded'` / `'down'` |
| `health_check_at` | TEXT | ✅ | — | Lần cuối health check |
| `assigned_users` | INTEGER | ❌ | `0` | Số user đang dùng proxy này |
| `max_users` | INTEGER | ❌ | `10` | Max users per proxy |
| `region` | TEXT | ✅ | — | `'us-east'` / `'eu-west'`... |
| `created_at` | TEXT | ❌ | NOW() | Thời điểm thêm |

**Row lifecycle:** Admin thêm proxy. Auto-update status qua health check (ping mỗi 30s).

---

### `exchange_health` — Exchange API status

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `exchange` | TEXT (PK) | ❌ | — | `'binance'` / `'bybit'` / `'okx'` |
| `status` | TEXT | ❌ | `'healthy'` | `'healthy'` / `'degraded'` / `'down'` / `'maintenance'` |
| `last_check_at` | TEXT | ✅ | — | Lần cuối health check |
| `consecutive_failures` | INTEGER | ❌ | `0` | Số lần gọi API lỗi liên tiếp |
| `rate_limit_remaining` | INTEGER | ✅ | — | Rate limit còn lại (nếu exchange hỗ trợ) |
| `rate_limit_reset_at` | TEXT | ✅ | — | Thời điểm reset rate limit |
| `error_message` | TEXT | ✅ | — | Error message cuối cùng |
| `last_successful_call` | TEXT | ✅ | — | Thời điểm gọi API thành công cuối |
| `updated_at` | TEXT | ❌ | NOW() | Thời điểm update |

**Row lifecycle:** Single row per exchange. Update sau mỗi API call. Nếu `consecutive_failures >= 3` → status = `'degraded'`. Nếu `>= 10` → `'down'`. Worker check status trước khi gọi API — nếu `'down'` → skip user trên exchange đó.

**Note:** Exchange health là **shared** (không per-user) vì nó track infrastructure status. Rate limit tracking per-user nằm trong ConnectionManager (in-memory), không ghi vào DB này. Nếu cần per-user health tracking → dùng `user_exchanges.current_cycle` + `audit_logs(action='api_fail')`.

---

### `audit_logs` — Nhật ký thay đổi

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `user_id` | TEXT (FK → users) | ✅ | — | User liên quan (NULL = system action) |
| `action` | TEXT | ❌ | — | Type của action |
| `entity_type` | TEXT | ❌ | — | Loại entity |
| `entity_id` | TEXT | ✅ | — | ID của entity |
| `old_value` | JSONB | ✅ | — | Giá trị cũ |
| `new_value` | JSONB | ✅ | — | Giá trị mới |
| `source` | TEXT | ❌ | `'system'` | `'system'` / `'telegram'` / `'api'` |
| `ip_address` | TEXT | ✅ | — | IP của request |
| `created_at` | TEXT | ❌ | NOW() | Thời điểm |

**Row lifecycle:** Append-only. Không xóa. **Volume rất cao** — mọi action đều log. Archive sau 90 ngày.

**Config change flow:** Khi user thay đổi config → INSERT new config version → INSERT audit_log với `action='config_change'`, `entity_type='config'`, `old_value=previous_config_json`, `new_value=new_config_json`, `changed_by`.

**action values:** `entry`, `exit`, `config_change`, `sl_adjust`, `emergency_close`, `state_transition`, `auth_login`, `auth_logout`, `proxy_failover`, `learning_rule_created`, `learning_rule_updated`, `cooldown_set`, `cooldown_cleared`, `balance_snapshot`, `reconcile`, `recover`, `archive`, `reconcile`, `recover`

**entity_type values:** `trade`, `position`, `config`, `user`, `proxy`, `rule`, `symbol`, `archive`

**Indexes:** `INDEX(user_id, created_at)`, `INDEX(action, created_at)`, `INDEX(created_at)` (cho archive cleanup)

---

### `sessions` — JWT sessions

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `user_id` | TEXT (FK → users) | ❌ | — | Owner |
| `token_hash` | TEXT | ❌ | — | Hash của JWT token (không lưu raw token) |
| `expires_at` | TEXT | ❌ | — | Thời điểm hết hạn (24h từ login) |
| `created_at` | TEXT | ❌ | NOW() | Thời điểm tạo |

**Row lifecycle:** Tạo khi user login qua Telegram Mini App. Xóa khi expired hoặc user logout. **Auto-cleanup:** DELETE WHERE expires_at < NOW().

---

### `llm_usage_logs` — Theo dõi LLM costs

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `user_id` | TEXT (FK → users) | ✅ | — | User liên quan |
| `cycle_number` | INTEGER | ✅ | — | Cycle number (cost-per-cycle analysis) |
| `model` | TEXT | ❌ | — | Model name |
| `provider` | TEXT | ❌ | — | Provider (kilo_acp, copilot_acp...) |
| `prompt_tokens` | INTEGER | ❌ | `0` | Input tokens |
| `completion_tokens` | INTEGER | ❌ | `0` | Output tokens |
| `latency_ms` | INTEGER | ❌ | `0` | Response time |
| `cost_usd` | DECIMAL(8,4) | ❌ | `0` | Cost ước tính |
| `success` | BOOLEAN | ❌ | `true` | Call thành công không |
| `error` | TEXT | ✅ | — | Error message nếu fail |
| `created_at` | TEXT | ❌ | NOW() | Thời điểm |

**Row lifecycle:** Append-only. Dùng cho budget tracking + cost analysis. **Volume cao** — mỗi LLM call = 1 row. Archive sau 180 ngày (giữ monthly aggregate).

**Indexes:** `INDEX(user_id, created_at)`, `INDEX(provider, created_at)`, `INDEX(cycle_number)`, `INDEX(created_at)` (cho archive cleanup)

---

### `cycle_summaries` — Lịch sử cycle performance

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `user_id` | TEXT (FK → users) | ❌ | — | Owner |
| `exchange` | TEXT | ❌ | — | Exchange |
| `cycle_number` | INTEGER | ❌ | — | Cycle number |
| `symbols_evaluated` | INTEGER | ❌ | `0` | Số symbols quét |
| `symbols_qualified` | INTEGER | ❌ | `0` | Số symbols qua Gate |
| `predictions_created` | INTEGER | ❌ | `0` | Số predictions tạo |
| `entries_executed` | INTEGER | ❌ | `0` | Số orders đặt |
| `positions_managed` | INTEGER | ❌ | `0` | Số positions active cuối cycle |
| `cycle_duration_seconds` | INTEGER | ✅ | — | Thời gian chạy cycle |
| `config_version` | INTEGER | ✅ | — | Version của user_configs áp dụng cho cycle này — correlate config changes với performance |
| `llm_calls` | INTEGER | ❌ | `0` | Số LLM calls trong cycle |
| `llm_cost_usd` | DECIMAL(8,4) | ❌ | `0` | Total LLM cost |
| `error` | TEXT | ✅ | — | Error nếu cycle fail |
| `started_at` | TEXT | ❌ | NOW() | Thời điểm bắt đầu |
| `completed_at` | TEXT | ✅ | — | Thời điểm hoàn thành |

**Row lifecycle:** Append-only. 1 row per cycle per user per exchange. Dùng cho performance analysis, debugging, SOC monitoring. **Volume cao** — mỗi cycle = 1 row. Archive sau 180 ngày (giữ daily aggregate).

**Indexes:** `INDEX(user_id, exchange, cycle_number)`, `INDEX(user_id, started_at)`, `INDEX(started_at)` (cho archive cleanup)

---

### `income_records` — Thu nhập từ exchange (funding fees, commissions)

| Column | Type | Nullable | Default | Ý nghĩa |
|--------|------|----------|---------|---------|
| `id` | TEXT (PK) | ❌ | — | UUID |
| `user_id` | TEXT (FK → users) | ❌ | — | Owner |
| `exchange` | TEXT | ❌ | — | Exchange |
| `income_type` | TEXT | ❌ | — | `'funding_fee'` / `'commission'` / `'realized_pnl'` / `'rebate'` |
| `symbol` | TEXT | ✅ | — | Symbol liên quan |
| `income` | DECIMAL(12,4) | ❌ | — | Thu nhập (có thể âm) |
| `asset` | TEXT | ❌ | `'USDT'` | Asset nhận income |
| `trade_id` | TEXT (FK → trades) | ✅ | — | Trade liên quan (nếu có) |
| `timestamp` | TEXT | ❌ | — | Thời điểm income từ exchange |
| `synced_at` | TEXT | ❌ | NOW() | Thời điểm sync vào DB |

**Row lifecycle:** Sync từ exchange API mỗi cycle. Append-only. Dùng cho accurate PnL calculation (net_pnl_usdt = gross_pnl - fees + income). **Không archive** — income records cần cho tax reporting + accurate PnL.

**Sync flow:**
1. PositionWorker fetch exchange income history mỗi cycle
2. So sánh với income_records hiện có (theo timestamp + income_type)
3. INSERT rows mới (chưa có trong DB)
4. UPDATE `trades.total_funding_usdt` khi có funding fee mới liên quan đến open position

**Indexes:** `INDEX(user_id, exchange, timestamp)`, `INDEX(user_id, income_type)`

---

## 7. Archive Tables — Cold Storage

### Archive Strategy

| Table | Archive After | Keep In Active | Archive Method | Purge Archive |
|-------|--------------|----------------|----------------|---------------|
| `predictions` | 7 ngày | Filled/Cancelled → archive, EXPIRED → purge | INSERT INTO predictions_archive, DELETE FROM predictions | 1 năm |
| `position_state_log` | 7 ngày | All → archive | INSERT INTO position_state_log_archive, DELETE FROM position_state_log | 1 năm |
| `trade_details` | 7 ngày | All → archive | INSERT INTO trade_details_archive, DELETE FROM trade_details WHERE trade_id IS NOT NULL | 1 năm |
| `audit_logs` | 30 ngày | All → archive | INSERT INTO audit_logs_archive, DELETE FROM audit_logs | 1 năm |
| `llm_usage_logs` | 7 ngày | Daily aggregate → keep, raw → archive | INSERT INTO llm_usage_archive, DELETE FROM llm_usage_logs | 1 năm |
| `cycle_summaries` | 7 ngày | Daily aggregate → keep, raw → archive | INSERT INTO cycle_summaries_archive, DELETE FROM cycle_summaries | 1 năm |
| `balance_snapshots` | 24h | Daily aggregate → keep, cycle-level → archive | INSERT INTO market_data_archive, DELETE FROM balance_snapshots | 1 năm |
| `trades` (system) | 30 ngày | System trades → archive | INSERT INTO trades_archive, DELETE WHERE prediction_id != '' | 1 năm |
| `trades` (synced) | **PURGE ngay** | Aggregate → PURGE, KHÔNG archive | DELETE WHERE exit_reason = 'EXTERNAL' | N/A |
| `positions` (CLOSED system) | 7 ngày | CLOSED system → archive | INSERT INTO positions_archive, DELETE WHERE state = 'CLOSED' AND id NOT LIKE 'syn-%' | 1 năm |
| `positions` (synthetic) | **PURGE ngay** | Aggregate → PURGE, KHÔNG archive | DELETE WHERE id LIKE 'syn-%' | N/A |
| `income_records` | 30 ngày | All → archive | INSERT INTO income_records_archive, DELETE FROM income_records | 1 năm |
| `signal_outcomes` | 30 ngày | Raw → archive | INSERT INTO signal_outcomes_archive, DELETE FROM signal_outcomes | 1 năm |

**Không archive (giữ vĩnh viễn trong active):**
- `users`, `user_exchanges`, `user_configs`, `user_preferences` — user data
- `market_data_cache`, `sr_levels` — self-cleaning via TTL
- `exchange_health`, `proxies` — system config
- `sessions` — auto-cleanup khi expired

**Active window ngắn → Archive → Purge:**
- `positions` (CLOSED — system) — 7 ngày → archive → purge 1 năm
- `positions` (CLOSED — synced/synthetic) — **PURGE ngay** sau aggregate
- `trades` (system: `prediction_id != ''`) — 30 ngày → archive → purge 1 năm
- `trades` (synced: `exit_reason = 'EXTERNAL'`) — **PURGE ngay** sau aggregate, KHÔNG archive
- `position_state_log` — 7 ngày → archive → purge 1 năm
- `trade_details` — 7 ngày → archive → purge 1 năm
- `balance_snapshots` — 24h → daily aggregate → archive, raw PURGE
- `cycle_summaries` — 7 ngày → daily aggregate → archive, raw PURGE
- `llm_usage_logs` — 7 ngày → daily aggregate → archive, raw PURGE
- `audit_logs` — 30 ngày → archive → purge 1 năm
- `predictions` — 7 ngày → archive → purge 1 năm
- `income_records` — 30 ngày → archive → purge 1 năm

**Learning knowledge base (giữ vĩnh viễn):**
- `trade_insights`, `distilled_rules`, `pattern_stats`, `symbol_profiles`

---

### Archive Table Structure

Tất cả archive tables có **cùng schema** với table gốc + thêm 1 column:

| Column | Type | Ý nghĩa |
|--------|------|---------|
| ... all original columns ... | ... | Giống table gốc |
| `archived_at` | TEXT | Thời điểm move sang archive (NOW() khi archive) |

**Archive tables:**
- `predictions_archive`
- `position_state_log_archive`
- `trade_details_archive`
- `audit_logs_archive`
- `llm_usage_archive`
- `cycle_summaries_archive`
- `market_data_archive`
- `signal_outcomes_archive` (cho balance_snapshots)

**Indexes trên archive tables:** `INDEX(user_id, archived_at)` — cho query historical data.

---

### Archive Job — Cron Schedule

```
ArchiveWorker runArchive():
  Schedule: Mỗi ngày lúc 3:00 AM (giờ server)

  For each archive rule:
    1. SELECT rows WHERE created_at < NOW() - INTERVAL 'X days'
    2. If rows > 0:
       a. BEGIN TRANSACTION
       b. INSERT INTO archive_table SELECT *, NOW() FROM source_table WHERE ...
       c. DELETE FROM source_table WHERE created_at < NOW() - INTERVAL 'X days'
       d. COMMIT
       e. Log: "Archived {count} rows from {table} (older than {X} days)"
    3. If error:
       a. ROLLBACK
       b. Alert admin: "Archive failed for {table}: {error}"
```

**Aggregate before delete:**
- `balance_snapshots`: GROUP BY DATE(created_at), user_id, exchange → AVG(total_balance_usdt), MIN(drawdown_from_peak_pct), MAX(drawdown_from_peak_pct) → INSERT vào archive
- `cycle_summaries`: GROUP BY DATE(started_at), user_id, exchange → SUM(predictions_created), SUM(entries_executed), AVG(cycle_duration_seconds) → INSERT vào archive
- `llm_usage_logs`: GROUP BY DATE(created_at), user_id, provider → SUM(prompt_tokens), SUM(completion_tokens), SUM(cost_usd), COUNT(success) → INSERT vào archive

---

## ER Diagram (simplified)

```
users
  ├── user_exchanges ──┬── proxies
  │                    └── (encrypted API keys)
  ├── user_configs (versioned)
  ├── user_preferences
  │
  ├── predictions ──┬── positions ──┬── position_state_log
  │                 │               └── trade_details
  │                 └── trades ─────┘
  │
  ├── trade_insights ── distilled_rules
  ├── pattern_stats
  ├── symbol_profiles
  │
  ├── balance_snapshots
  ├── exchange_balances
  │
  ├── sessions
  ├── audit_logs
  ├── llm_usage_logs
  ├── cycle_summaries
  └── income_records

market_data_cache (shared, no user FK)
global_market_context (shared, single row)
sr_levels (per-user, per-exchange)
symbol_cooldowns (per-user, per-exchange)
exchange_health (shared, infrastructure-level)

archive tables (parallel structure, archived_at column)
  ├── predictions_archive
  ├── position_state_log_archive
  ├── trade_details_archive
  ├── audit_logs_archive
  ├── llm_usage_archive
  ├── cycle_summaries_archive
  └── market_data_archive
```

---

## Migration Strategy (Legacy → New)

| Legacy Table | New Table | Notes |
|----------|-----------|-------|
| `agents` | **Remove** | Không có AI agents |
| `ai_debate_sessions` | **Remove** | Deterministic scoring |
| `ai_agent_votes` | **Remove** | Deterministic scoring |
| `ai_debate_messages` | **Remove** | Deterministic scoring |
| `ai_final_decisions` | → `predictions` | Simplified, no AI debate |
| `pending_predictions` | → `predictions` | Rename + add user_id, exchange |
| `open_positions` | → `positions` | Add user_id, exchange, state, peak_price |
| `trade_records` | → `trades` | Add user_id, exchange, market_context columns |
| `post_mortems` | → `trade_insights` | Rename + per-user |
| `trade_insights` | → `trade_insights` | Add user_id, exchange |
| `distilled_rules_v2` | → `distilled_rules` | Add user_id, exchange, conditions JSONB |
| `symbol_profiles` | → `symbol_profiles` | Add user_id, exchange |
| `agent_stats` | → `pattern_stats` | Replace with pattern counting |
| `agent_symbol_stats` | → `symbol_profiles` | Merge stats |
| `llm_logs` | → `llm_usage_logs` | Add user_id, cycle_number |
| `channels`, `messages`, `tasks` | **Remove** | Dùng Telegram |
| `entry_score_logs` | → `trade_details` | Merge vào trade_details |
| `contra_position_logs` | → `trade_details` | Merge vào trade_details |
| `sr_levels` | → `sr_levels` | Add exchange |
| `edge_flow_logs` | → `cycle_summaries` | New: cycle performance tracking |
| `symbol_cooldowns` | → `symbol_cooldowns` | Add user_id, exchange |
| `capital_snapshots` | → `balance_snapshots` | Enhanced with drawdown tracking |
| — | → `users` | New |
| — | → `user_exchanges` | New |
| — | → `user_configs` | New |
| — | → `user_preferences` | New |
| — | → `position_state_log` | New: state machine audit trail |
| — | → `global_market_context` | New: Fear&Greed, BTC summary |
| — | → `exchange_balances` | New: per-exchange balance |
| — | → `exchange_health` | New: exchange API status |
| — | → `proxies` | New |
| — | → `audit_logs` | New |
| — | → `sessions` | New |
| — | → `cycle_summaries` | New |
| — | → `income_records` | New: funding fees, commissions |
| — | → `*_archive` (7 tables) | New: archive mechanism |
