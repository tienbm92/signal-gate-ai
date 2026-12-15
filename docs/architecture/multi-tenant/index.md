# Multi-Tenant Architecture

> Per-user config, Telegram auth, proxy routing, admin-managed users

---

## User Management

### User Creation Flow (Admin-Only)

**KHÔNG có social login / tự đăng ký.** Hệ thống là invite-only — admin tạo user, user xác thực qua Telegram Mini App.

```
Admin → POST /api/admin/users
  → Input: telegram_user_id (numeric), display_name, notes
  → DB: INSERT users (status='pending', role='user')
  → Response: user_id

User mở Telegram Mini App
  → Telegram gửi initData (signed)
  → Backend: HMAC-SHA256 validate initData
  → Extract telegram_user_id từ initData
  → Lookup trong DB WHERE telegram_user_id = ?
  → Nếu tìm thấy + status = 'pending' → status = 'active', tạo JWT
  → Nếu không tìm thấy → reject (user không tồn tại)
```

### Database Schema

```sql
CREATE TABLE users (
  id TEXT PRIMARY KEY,              -- UUID, system-generated
  telegram_user_id TEXT UNIQUE,     -- Telegram numeric ID
  telegram_username TEXT,
  telegram_display_name TEXT,
  telegram_init_data_hash TEXT,     -- Hash lần cuối login
  role TEXT DEFAULT 'user',         -- 'user' / 'admin'
  status TEXT DEFAULT 'pending',    -- 'pending' / 'active' / 'paused' / 'suspended'
  last_login TEXT,
  invited_by TEXT REFERENCES users(id),
  notes TEXT,                       -- Admin notes
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE user_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  timezone TEXT DEFAULT 'UTC',
  language TEXT DEFAULT 'vi',
  notification_telegram BOOLEAN DEFAULT true,
  notification_discord BOOLEAN DEFAULT false,
  alert_trade_entry BOOLEAN DEFAULT true,
  alert_trade_exit BOOLEAN DEFAULT true,
  alert_drawdown BOOLEAN DEFAULT true,
  alert_cycle_summary BOOLEAN DEFAULT true,
  default_exchange TEXT,            -- NULL = tất cả exchanges
  updated_at TEXT
);

CREATE TABLE user_exchanges (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id),
  exchange TEXT,                    -- 'binance', 'bybit', 'okx'
  api_key_encrypted TEXT,           -- AES-256 encrypted
  api_secret_encrypted TEXT,
  proxy_id TEXT REFERENCES proxies(id),
  enabled BOOLEAN DEFAULT true,
  leverage INTEGER DEFAULT 5,
  max_position_size_usd DECIMAL,
  current_cycle INTEGER DEFAULT 0,  -- Cycle number riêng cho exchange này
  created_at TEXT,
  UNIQUE(user_id, exchange)
);

CREATE TABLE user_configs (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id),
  exchange TEXT,                    -- Exchange áp dụng config này
  version INTEGER,
  config JSONB,                     -- Full strategy config (7 domains)
  strategy_preset TEXT DEFAULT 'balanced',
  applied_at_cycle INTEGER,
  changed_by TEXT,
  change_reason TEXT,
  created_at TEXT,
  UNIQUE(user_id, exchange, version)
);
```

### Config Hot-Reload

```
User changes config (Telegram hoặc API)
    ↓
Validate (bounds, logical checks)
    ↓
INSERT new version (NOT update existing row)
    ↓
INSERT audit_log(action='config_change', entity_type='config', old_value=prev_json, new_value=new_json, changed_by)
    ↓
Worker detects config change at NEXT cycle boundary
    ↓
Apply new config, notify user: "Strategy updated at cycle #452"
```

### Config Structure (per user, per exchange)

```json
{
  "userId": "uuid",
  "exchange": "binance",
  "version": 3,
  "appliedAt": "2026-04-30T10:00:00Z",
  "strategy": "custom",
  "domains": {
    "market": { "mfr": { ... }, "direction": { ... } },
    "signal": { "minScore": 5, "evidence": { ... } },
    "decision": { "alignment": { ... }, "confirmation": { ... } },
    "entry": { "tier0": { ... }, "tier1": { ... }, "tier2": { ... }, "risk": { ... } },
    "position": { "states": { ... }, "trailing": { ... }, "drawdown": { ... } },
    "learning": { "distillation": { ... } }
  }
}
```

---

## Telegram Auth

### Flow

```
User opens Mini App → Telegram sends initData (signed)
    ↓
Backend validates initData hash (HMAC-SHA256 with bot token)
    ↓
Extract telegram_user_id from initData
    ↓
Lookup user WHERE telegram_user_id = ?
    ↓
Found + status = 'active' → Create JWT session (24h)
Found + status = 'pending' → Activate user + Create JWT
Not found → Reject (user not in system)
    ↓
JWT attached to all subsequent API calls
```

### Security

- `initData` chỉ valid trong 1 giờ (Telegram constraint)
- JWT session: 24h, refresh khi reopen Mini App
- `telegram_init_data_hash` lưu trong DB để validate session
- Critical actions (change leverage > 10x, pause trading) → optional PIN

---

## Proxy Architecture

### Proxy Pool

```sql
CREATE TABLE proxies (
  id TEXT PRIMARY KEY,
  url TEXT,                       -- socks5://user:pass@host:port
  status TEXT DEFAULT 'active',   -- active / degraded / down
  health_check_at TEXT,
  assigned_users INTEGER DEFAULT 0,
  max_users INTEGER DEFAULT 10,
  region TEXT,                    -- 'us-east', 'eu-west', etc
  created_at TEXT
);
```

### Routing

```
User request → Proxy Router → Find active proxy for user
                    ↓
           If proxy down → failover to next available
                    ↓
           Sticky: same user → same proxy (avoid IP change mid-trade)
```

### Health Check

- Ping proxy every 30s via test endpoint
- Mark down after 3 consecutive failures
- Auto-failover to next available proxy
- Alert admin when proxy down

---

## Exchange Health

### Exchange API Status Tracking

```sql
CREATE TABLE exchange_health (
  exchange TEXT PRIMARY KEY,
  status TEXT DEFAULT 'healthy',    -- healthy / degraded / down / maintenance
  last_check_at TEXT,
  consecutive_failures INTEGER DEFAULT 0,
  rate_limit_remaining INTEGER,
  rate_limit_reset_at TEXT,
  error_message TEXT,
  last_successful_call TEXT,
  updated_at TEXT
);
```

### Usage

- Worker check `exchange_health.status` TRƯỚC khi gọi API
- Nếu `'down'` → skip tất cả users trên exchange đó, alert admin
- Nếu `'degraded'` → giảm tần suất gọi API 50%
- Mỗi API call thành công → reset `consecutive_failures = 0`
- Mỗi API call lỗi → `consecutive_failures++`, >= 3 = degraded, >= 10 = down

---

## Cycle Execution (Multi-User)

```
Worker runCycle():
  1. Fetch active users from DB (status = 'active')
  2. Check exchange_health — skip exchanges that are 'down'
  3. Fetch market data ONCE per exchange (shared cache)
     └─ BTC/ETH/SOL klines, funding, OI, orderbook
  4. For each user (sequential):
     a. Load user config (hot-reload check)
     b. Load user exchanges (enabled exchanges, skip 'down')
     c. Run pipeline: Market → Signal → Decision → Entry → Position → Learning
        └─ Uses SHARED market data + PER-USER config
     d. Execute orders per exchange (via proxy)
     e. Save results + cycle_summary
  5. Update exchange_health stats
  6. Invalidate stale market data cache
  7. Report summary
```

### Rate Limit Strategy

- Sequential per user → no concurrent API calls per exchange
- Spread user cycles: User A at :00, User B at :02, User C at :04
- Each user has independent cycle timing
- **Market data fetched once** → 10 users = 1x fetch, not 10x
- Track rate limit usage via `exchange_health.rate_limit_remaining`

---

## Access Control

### Roles

| Role | Permissions |
|------|-------------|
| **User** | View own positions, change own config, pause/resume trading, view own PnL |
| **Admin** | Create/delete users, manage proxies, view all users, system config, emergency stop all |

### Admin Endpoints

```
POST   /api/admin/users           → Create new user (invite-only)
GET    /api/admin/users           → List all users + status
PATCH  /api/admin/users/:id       → Update user status, notes
GET    /api/admin/users/:id/detail → Full user detail + exchanges + positions
POST   /api/admin/proxies         → Add proxy
POST   /api/admin/emergency       → Emergency stop all trading
GET    /api/admin/exchange-health → View exchange API status
```
