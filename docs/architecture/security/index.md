# Security Architecture

> API key protection, audit trail, rate limiting

---

## API Key Encryption

### At Rest

```
API keys stored encrypted with AES-256-GCM
Encryption key stored in environment variable (never in code/DB)
IV (initialization vector) stored alongside encrypted data
```

### In Transit

```
All API calls via HTTPS
Internal service-to-service: JWT authenticated
Proxy → Exchange: HTTPS (proxy doesn't decrypt)
```

### Key Rotation

```
Encryption key rotated every 90 days
Old keys remain decryptable via key versioning
Rotation is automatic — no downtime
```

---

## API Key Validation

Before storing user's exchange API key:

```
1. Test API key with read-only endpoint (ping/balance)
2. Check permissions:
   ✅ Enable Futures Trading
   ✅ Enable Reading
   ❌ Enable Withdrawals → REJECT
   ❌ Enable Transfer → REJECT
3. Check IP whitelist (if user set one):
   Must include system proxy IP
4. Store encrypted only if all checks pass
```

---

## Audit Trail

### What's Logged

```sql
CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  action TEXT,             -- 'entry', 'exit', 'config_change', 'sl_adjust', 'emergency_close'
  entity_type TEXT,        -- 'trade', 'position', 'config', 'user'
  entity_id TEXT,
  old_value JSON,          -- Before state
  new_value JSON,          -- After state
  source TEXT,             -- 'system', 'telegram', 'api'
  timestamp TEXT,
  ip_address TEXT
);
```

### Events Logged

| Event | Details |
|-------|---------|
| Trade entry | Symbol, direction, size, price, leverage |
| Trade exit | Symbol, PnL, exit reason (SL/TP/emergency) |
| Config change | Old config, new config, changed fields |
| SL adjustment | Old SL, new SL, reason |
| Emergency close | Symbol, PnL, reason |
| Proxy failover | Old proxy, new proxy, reason |
| Auth event | Login, logout, session expire |

---

## Telegram Auth Security

### init_data Validation

```
1. Extract init_data string from Telegram Mini App
2. Parse into key-value pairs
3. Compute HMAC-SHA256 of data_check_string using bot token
4. Compare with hash in init_data
5. If match → extract telegram_user_id
6. Lookup user WHERE telegram_user_id = ?
7. If found → create JWT session
8. If not found → reject (user not in system, invite-only)
```

### Session Management

```
JWT token: 24h expiry
Refresh: On Mini App reopen (new init_data)
Critical actions: Optional PIN for leverage > 10x, pause trading
Store: telegram_init_data_hash in users table for validation
```

---

## Rate Limiting

### Per-User

```
API calls: 60 requests/minute
Telegram bot: 30 messages/minute
Config changes: 5 changes/minute
```

### Per-Exchange

```
Respect exchange rate limits:
  Binance: 2400 weight/minute
  Bybit: 100 requests/second (varies)
  OKX: 20 requests/2 seconds

Worker spreads calls across users to avoid hitting limits
```

---

## Access Control

### Roles

| Role | Permissions |
|------|-------------|
| **User** | View own positions, change own config, pause/resume trading |
| **Admin** | View all users, manage proxies, system config, emergency stop all |

### API Endpoints

```
GET    /api/positions          → User's positions
POST   /api/config             → Update user config
GET    /api/config/history     → Config version history
POST   /api/trading/pause      → Pause trading
POST   /api/trading/resume     → Resume trading
GET    /api/balance            → Account balance
GET    /api/pnl                → PnL history

ADMIN:
GET    /api/admin/users        → All users
GET    /api/admin/proxies      → Proxy pool status
POST   /api/admin/emergency    → Emergency stop all
```
