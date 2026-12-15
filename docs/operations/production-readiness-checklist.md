# Production Readiness Checklist — Signal Gate AI

> **Created:** 2026-06-08
> **Purpose:** Gate checklist before allowing real users to use the trading system
> **Rule:** User phải được kiểm duyệt trước khi activate trading

---

## Overview

Signal Gate AI is a fully automated trading system. Before opening to real users, ALL items in this checklist must be verified. No exceptions.

**Status:** 🔴 NOT READY (as of 2026-06-08)

---

## P0: MUST FIX Before Any User

### 1. Accurate PnL Reporting
- [ ] **Daily PnL calculation fixed** — balance-based, not sum of trade %
  - Doc: [`docs/operations/daily-pnl-calculation.md`](../operations/daily-pnl-calculation.md)
  - Plan: [`docs/plans/daily-pnl-fee-fix-plan.md`](../plans/daily-pnl-fee-fix-plan.md) Phase 2
- [ ] **Fee tracking working** — entry/exit fees from exchange API
  - Doc: [`docs/database/index.md`](../database/index.md) — fee columns spec
  - Plan: Phase 1
- [ ] **net_pnl_usdt = pnl_usdt - fees - funding** — verified in DB
- [ ] **Balance snapshot system working** — `balance_snapshots` table populated
  - Doc: [`docs/operations/balance-snapshot-workflow.md`](../operations/balance-snapshot-workflow.md)
  - Plan: Phase 4.2
- [ ] **Recovery trades flagged separately** — not counted in daily PnL

### 2. User Approval Flow
- [ ] **User registration requires admin approval**
  - New users sign up → status = `pending_review`
  - Admin reviews → approves/rejects
  - Only approved users can activate trading
- [ ] **Risk disclosure before activation**
  - User must acknowledge: "You can lose money. This is automated trading."
  - Checkbox or signature required
  - Timestamp + IP logged in `audit_logs`
- [ ] **User config presets**
  - `conservative` — min_score 60, max_position 5%, max_leverage 3x
  - `balanced` — min_score 50, max_position 10%, max_leverage 5x
  - `aggressive` — min_score 40, max_position 15%, max_leverage 10x
  - User selects preset during onboarding

### 3. Per-User Isolation
- [ ] **All queries use `WHERE user_id = ?`** — verified in codebase
- [ ] **No cross-user data leaks** — test with 2 users, verify isolation
- [ ] **Per-user config stored in DB** — `user_configs` table, hot-reload
- [ ] **Per-user balance tracking** — `exchange_balances` per user_id

### 4. Safety Controls
- [ ] **Per-user circuit breaker** — not global
  - Daily loss limit per user: -5% of user balance
  - Max concurrent positions per user: configurable
  - Cooldown after circuit breaker: 24h
- [ ] **Rate limiting per user** — prevent API abuse
- [ ] **Global kill switch** — admin can stop all trading immediately

---

## P1: SHOULD FIX Before Public Launch

### 5. Admin Dashboard
- [ ] **User management** — list, approve/reject, suspend users
- [ ] **Balance monitoring** — per-user balance, daily PnL, drawdown
- [ ] **Trade history** — per-user trades with fees, net PnL
- [ ] **Alerts** — circuit breaker triggered, large drawdown, system errors
- [ ] **System health** — backend status, cycle frequency, error rate

### 6. Audit Logging
- [ ] **User actions logged** — login, config change, manual close
- [ ] **System actions logged** — entry, exit, SL adjust, emergency close
- [ ] **Admin actions logged** — user approve/reject, config override, kill switch
- [ ] **Immutable logs** — audit_logs table, append-only, no DELETE

### 7. Monitoring & Alerting
- [ ] **Balance drop alert** — user balance drops >10% in 24h
- [ ] **System down alert** — backend not responding for >5 min
- [ ] **Error rate alert** — >5% of cycles fail
- [ ] **Trade frequency alert** — >50 trades/hour (possible loop)

### 8. Data Privacy
- [ ] **API keys encrypted** — AES-256-GCM (already implemented per `docs/standards/index.md`)
- [ ] **No PII in logs** — user names, emails, phone numbers not logged
- [ ] **Data retention policy** — user data deleted on account closure
- [ ] **Compliance** — check local regulations for automated trading systems

---

## P2: NICE TO HAVE

### 9. User Experience
- [ ] **Telegram Mini App** — balance, PnL, active positions, trade history
- [ ] **Push notifications** — trade entry/exit, circuit breaker, daily summary
- [ ] **Performance chart** — balance over time, drawdown visualization
- [ ] **Trade analysis** — win rate, avg PnL, best/worst trades, symbol performance

### 10. Scalability
- [ ] **Multi-exchange support** — Binance, Bybit, OKX (architecture ready)
- [ ] **Horizontal scaling** — multiple backend instances
- [ ] **Database connection pooling** — handle multiple users efficiently

---

## Verification Process

### Step 1: Code Review
```bash
# Verify all queries use user_id
grep -rn "WHERE.*user_id" backend/src/ | wc -l
# vs
grep -rn "SELECT.*FROM" backend/src/ | grep -v "user_id" | wc -l
```

### Step 2: Test with 2 Users
1. Create 2 test users with different balances
2. Run trading for 24h
3. Verify: User A's trades don't appear in User B's history
4. Verify: User A's balance doesn't affect User B's daily PnL

### Step 3: Load Test
1. Simulate 10 users trading simultaneously
2. Verify: No race conditions, no data corruption
3. Verify: Backend handles load without crashes

### Step 4: Admin Flow Test
1. Register new user → verify `pending_review` status
2. Admin approves → user can activate trading
3. Admin rejects → user cannot trade
4. Admin suspends → user's positions closed, trading stopped

### Step 5: Safety Test
1. Trigger circuit breaker (simulate large loss)
2. Verify: Trading stops for that user only
3. Verify: Alert sent to admin
4. Verify: User can resume after cooldown

---

## Sign-Off

| Item | Status | Verified By | Date |
|------|--------|-------------|------|
| P0-1: Accurate PnL | ❌ | | |
| P0-2: User Approval | ❌ | | |
| P0-3: Per-User Isolation | ❌ | | |
| P0-4: Safety Controls | ❌ | | |
| P1-5: Admin Dashboard | ❌ | | |
| P1-6: Audit Logging | ❌ | | |
| P1-7: Monitoring | ❌ | | |
| P1-8: Data Privacy | ❌ | | |

**All P0 items must be ✅ before first user is approved.**

---

## Related

- [`docs/architecture/multi-tenant/index.md`](../architecture/multi-tenant/index.md) — multi-user architecture
- [`docs/architecture/security/index.md`](../architecture/security/index.md) — security requirements
- [`docs/database/index.md`](../database/index.md) — audit_logs, user_configs tables
- [`docs/plans/daily-pnl-fee-fix-plan.md`](../plans/daily-pnl-fee-fix-plan.md) — Phase 4: Production Readiness
