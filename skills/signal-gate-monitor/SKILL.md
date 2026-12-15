---
name: signal-gate-monitor
description: 'SOC Commander cho Signal Gate AI V3 — PostgreSQL multi-tenant, position/balance monitoring. Trigger: @sg-monitor, "SOC Cycle", "Giám sát hệ thống"'
---

# Signal Gate SOC Monitor — V3

Skill cho `@sg-monitor` — giám sát Signal Gate AI V3 (PostgreSQL, 33 tables).

**⚠️ V3 ONLY:** Dùng `indexV3.ts` → `bootstrapV3()`. KHÔNG dùng V2.

## Safety Invariants — KHÔNG BAO GIỜ VI PHẠM

1. **Read-only**: psql + grep log. Cấm sửa data DB.
2. **Incident Response 6 bước**: Dừng → RCA → Fix → Restart → Verify → Resume. KHÔNG chỉ report rồi bỏ qua.
3. **FREEZE**: Crash-loop >3/10p → EMERGENCY STOP flow. Memory >1200MB → EMERGENCY STOP → investigate. (xem section Stop/Restart/Startup)
4. **KHÔNG** pkill/kill/npm start — chỉ dùng `stop.sh`/`start.sh`.
5. **Multi-tenant**: MỌI query `WHERE user_id = ?`. Test user: `test-001`.
6. **MỌI FAIL → PHẢI có action**: Không có "investigate" chung chung. Nếu issue → FREEZE/STOP. Nếu warning → log + monitor tighter. Nếu OK → continue.

## Core Paths

```
DB:     PostgreSQL (DATABASE_URL từ .env)
Logs:   backend/logs/backend.log, logs/structured.jsonl, logs/error.log
        logs/security.jsonl, logs/performance.jsonl, logs/exit-audit.log
Run:    scripts/start.sh (PM2 if installed, fallback nohup)
        scripts/stop.sh  (PM2 if installed, fallback port kill)
PM2:    pm2 start ecosystem.config.js | pm2 list | pm2 logs signal-gate
```

## SOC Pipeline — Chạy tuần tự

Khi phát hiện issue → **PHẢI** execute Incident Response 6 bước (xem section Incident Response).

| Phase | Check | Threshold | Action nếu FAIL |
|-------|-------|-----------|-----------------|
| **0: Critical** | Memory, crash-loop, worker restarts | Mem>1200MB / crash>3 | FREEZE → Incident Response |
| **0b: V3 Safety** | allowAutoMainnet, SLGuardian, ReconcileWorker | Guard missing | Block mainnet → Incident |
| **1: Health** | `curl :3101/health`, log freshness | Unreachable / stale>10m | Startup → Incident |
| **2: Integrity** | Stuck predictions >15m, duplicates | Stuck>3 | FREEZE → RCA → fix worker → restart |
| **2b: Positions** | Open positions, SL breach, drawdown, state dist | SL below entry → 🚨 | FREEZE → fix → reconcile → restart |
| **2c: Scoring** | L1 regime, L2 direction, L4 SKIP rate | SKIP>80% | Log + monitor 2 cycles → persist → Incident |
| **2d: Learning** | Distilled rules, pattern_stats growth | 0 rules → ⚠️ | Log + check forensic pipeline → report |
| **2e: Reconcile** | DB vs Exchange gaps | gaps>0 → 🚨 | FREEZE → RCA → reconcile → restart |
| **2f: Safety Events** | Emergency closes, scale-outs, SL recreations, recovery mode, circuit breaker | Any → review | Review log → if pattern → Incident |
| **2g: Position Safety** | Positions without SL, PnL<-3%, stale, recovery zone | No SL → 🚨🚨 | FREEZE → fix → restart |
| **3: Balance/PnL** | Total balance, realized PnL, win rate, drawdown | Drawdown>10% → 🚨 | FREEZE → RCA |
| **4b: Provider** | AI calls (nếu có), timeout rate | Calls>0 → investigate | Check provider health |
| **4e: Extras** | Symbol cooldowns, entry scores, circuit breaker | Streak≥3 / CB triggered | Log + extend cooldown / report CB |
| **5: Exchange** | Exchange health, reconciliation gaps | Down → 🚨 | Circuit breaker → Incident |
| **6: Trades** | Recent exits, exit reasons (TIME_EXPIRED, RECOVERY_CLOSE), PnL per trade | Loss pattern | Review exit logic → fix → restart |
| **7: Cronjob** | Tính interval từ state → CronCreate | — | — |

## Cronjob Scheduling (Claude CLI tools — KHÔNG code TypeScript)

Dùng `CronList` → `CronDelete` → `CronCreate` ở cuối mỗi cycle.

**Mandatory prompt format:**
```
@lisa @sg-monitor SOC Cycle (auto)
```

⚠️ PHẢI có cả `@lisa` (orchestrator) + `@sg-monitor` (skill loader). Thiếu 1 trong 2 → AI không đọc đúng skill.

**Flow:**
```
1. CronList → kiểm tra đã có job chưa
   - Có job → CronDelete <ID> → tạo mới (anti-duplicate)
   - Không có job → CronCreate ngay

2. Tính interval từ system state:
   - psql: SELECT COUNT(*) FROM positions WHERE user_id='$user_id' AND state NOT IN ('CLOSED','CANCELLED')
   - psql: SELECT COUNT(*) FROM predictions WHERE user_id='$user_id' AND status='PENDING'
   - Match với bảng mapping bên dưới

3. CronCreate → xác nhận job mới → log cron expression vào cycle output
```

| State | Query result | Cron | Interval |
|-------|-------------|------|----------|
| Idle | 0 pos + 0 pending | `0,15,30,45 * * * *` | 15m |
| Watch | 0 pos + 1-5 pending | `*/5 * * * *` | 5m |
| Active | 1-3 pos + 0-5 pending | `*/5 * * * *` | 5m |
| Heavy | >3 pos OR >5 pending | `*/2 * * * *` | 2m |
| Incident | Any phase FAIL | `*/1 * * * *` | 1m |

**Ví dụ:**
```
CronCreate({
  cron: "*/5 * * * *",
  prompt: "@lisa @sg-monitor SOC Cycle (auto)",
  recurring: true
})
```

**⚠️ Anti-duplicate:** Luôn CronList trước → nếu có job với prompt chứa "SOC Cycle" → CronDelete → CronCreate mới. Không tạo chồng.

## Stop / Restart / Startup — Quy trình bắt buộc

⚠️ Đây là step quan trọng nhất — sai → mất position, mất data, balance leak.

### Decision Tree — Chọn đúng action

```
System state → Chọn action:
├── Backend DOWN (health unreachable / log stale >10m)
│   └── → STARTUP flow (dưới)
│
├── Backend UP nhưng có bug cần fix code
│   └── → FULL RESTART flow (xem section Stop/Restart/Startup)
│
├── Backend UP, chỉ cần restart worker (không fix code)
│   └── → QUICK RESTART flow
│
├── Crash-loop (>3 lần/10p) HOẶC Memory >1200MB
│   └── → FREEZE: EMERGENCY STOP flow
│
└── Emergency (balance leak, no-SL position active)
    └── → EMERGENCY STOP: stop.sh NGAY → KHÔNG start → RCA → báo user
```

### FULL RESTART flow (stop → fix → start → verify)

Dùng khi: Có bug cần sửa code trước khi restart.

```
STEP 1 — STOP:
  a. CronDelete                          # Dừng monitoring cycle
  b. ./scripts/stop.sh                   # Dừng backend (auto-detect PM2/nohup)
  c. pm2 list                            # Nếu dùng PM2: confirm signal-gate stopped
     ps aux | grep "node.*backend"       # Nếu nohup: confirm trống

STEP 2 — RCA:
  a. tail -200 backend/logs/backend.log  # Log cuối trước khi stop
     tail -20 backend/logs/error.log     # Error traces
  b. psql $DATABASE_URL -c "<query>"     # Check DB state
  c. grep "<pattern>" backend/src/       # Tìm code gây bug

STEP 3 — FIX:
  a. Edit code                           # Sửa root cause
  b. CODE REVIEW: Đọc lại file đã sửa    # Verify intent, no side effects
  c. npx tsc --noEmit                    # Compile check → 0 errors
  d. git add <files> && git commit       # Commit với message mô tả fix

STEP 4 — START:
  a. ./scripts/start.sh                  # Auto-detect PM2 → compile + start
  b. sleep 10                            # Đợi bootstrap
  c. curl -s http://localhost:3101/health
     → Phải có: 200 OK
  d. tail -30 backend/logs/backend.log
     → Phải có: "[BOOTSTRAP V3] Complete"
  e. Nếu PM2: pm2 logs signal-gate --lines 30

STEP 5 — VERIFY:
  a. Chạy SOC Cycle đầy đủ
  b. Phase từng bị FAIL → giờ phải PASS
  c. Monitor 1-2 cycles liên tiếp → không tái phát

STEP 6 — RESUME:
  a. CronCreate với prompt "@lisa @sg-monitor SOC Cycle (auto)"
  b. Log cron expression vào cycle output
```

### QUICK RESTART flow (stop → start → verify)

Dùng khi: Không có code change, chỉ cần restart (memory cleanup, worker hang).

```
  a. CronDelete
  b. ./scripts/stop.sh
  c. pm2 list  # Nếu PM2: confirm stopped
     ps aux | grep "node.*backend" → confirm trống  # Nếu nohup
  d. ./scripts/start.sh
  e. sleep 10
  f. curl -s http://localhost:3101/health → 200 OK
  g. tail -10 backend/logs/backend.log → "[BOOTSTRAP V3] Complete"
  h. CronCreate → resume monitoring
```

### STARTUP flow (backend lần đầu / sau crash)

Dùng khi: Backend chưa chạy (Phase 1 fail — health unreachable).

```
  a. pm2 list                          # Nếu PM2: check signal-gate status
     ps aux | grep "node.*backend"     # Nếu nohup: check process
     → Nếu có → STOP trước (./scripts/stop.sh)
  b. ./scripts/start.sh                # Auto-detect PM2 → compile + node dist/
  c. sleep 15                          # Bootstrap V3 + compile cần thời gian
  d. curl -s http://localhost:3101/health
     → 200 OK = success
     → Fail = xem log → RCA → KHÔNG retry blind
  e. tail -30 backend/logs/backend.log
     → "[BOOTSTRAP V3] Complete" = success
     → Error = grep error → fix → retry 1 lần duy nhất
  f. Check compiled mode:
     → Log có "[BOOTSTRAP V3] Starting" + "node dist/index.js" = production mode
     → Nếu có "falling back to ts-node" = compile failed, investigate
  g. CronCreate → resume monitoring
```

### EMERGENCY STOP flow

Dùng khi: Balance leak, position không có SL, crash-loop.

```
  a. CronDelete                          # Dừng monitoring ngay
  b. ./scripts/stop.sh                   # Dừng backend NGAY
  c. ps aux | grep "node.*backend"       # Confirm stopped
  d. tail -200 backend/logs/backend.log  # Capture log trước khi quên
  e. psql $DATABASE_URL -c "<query>"     # Snapshot DB state
  f. KHÔNG start.sh — RCA trước
  g. Báo user: tình trạng + impact + ETA fix
  h. Fix → tsc → commit → FULL RESTART flow
```

### Post-Start Checklist — BẮT BUỘC check sau mỗi start.sh

| # | Check | Command | Expected |
|---|-------|---------|----------|
| 1 | Process running | `pm2 list` hoặc `ps aux \| grep "node.*backend"` | 1 process (PM2 or nohup) |
| 2 | Health endpoint | `curl -s http://localhost:3101/health` | 200 OK |
| 3 | Bootstrap complete | `tail -10 backend/logs/backend.log` | `[BOOTSTRAP V3] Complete` |
| 4 | Production mode | `grep "node dist/index.js" backend/logs/backend.log` | Có log (hoặc "falling back" = compile fail) |
| 5 | No errors | `grep -c "ERROR" backend/logs/backend.log` (last 50 lines) | 0 |
| 6 | Workers started | `grep -c "V3 workers started\|Worker.*started" backend/logs/backend.log` (last 50 lines) | >0 |
| 7 | DB connected | `grep "PostgreSQL connection verified" backend/logs/backend.log` | Có log |
| 8 | Structured logs | `wc -l backend/logs/structured.jsonl` | >0 (file đang ghi) |
| 9 | AlertManager | `grep "AlertManager initialized" backend/logs/backend.log` | Có log |

→ Nếu bất kỳ check nào FAIL → KHÔNG CronCreate → RCA → retry max 1 lần.

### Safety Rules — KHÔNG BAO GIỜ

| ❌ Không làm | ✅ Thay bằng |
|-------------|-------------|
| `pkill -f node` | `./scripts/stop.sh` |
| `kill <pid>` | `./scripts/stop.sh` (hoặc `pm2 stop signal-gate`) |
| `npm start` | `./scripts/start.sh` (hoặc `pm2 start ecosystem.config.js`) |
| `pm2 restart` blind sau crash-loop | RCA → fix → restart |
| Start.sh khi process đang chạy | stop.sh trước → confirm trống → start.sh |
| Retry >1 lần sau startup fail | Báo user → Incident Response |

## AI-First Decision Tree — Route nhanh 4 scenario phổ biến

Khi phát hiện issue → route theo sơ đồ này, KHÔNG scan toàn bộ tables.

```
CRITICAL: Position không có SL (Phase 2g → FAIL)
├── FREEZE → EMERGENCY STOP flow (xem section Stop/Restart/Startup)
├── RCA: psql → SELECT id,symbol FROM positions WHERE stop_loss IS NULL AND state NOT IN ('CLOSED','CANCELLED')
├── FIX: Nếu ReconcileWorker miss → fix reconcileWorkerV3.ts → npx tsc --noEmit → commit
├── RESTART → FULL RESTART flow
└── VERIFY: Chạy SOC Cycle → Phase 2g → PASS

CRITICAL: Reconcile gap > 0 (Phase 2e → FAIL)
├── FREEZE → EMERGENCY STOP flow
├── RCA: grep "ReconcileWorkerV3" logs → tail -100 → check missing/phantom
├── FIX: Nếu sync bug → fix → npx tsc --noEmit → commit
├── RESTART → FULL RESTART flow
└── VERIFY: SOC Cycle → Phase 2e → PASS

CRITICAL: Leverage exposure > 5x balance (Balance Checks → FAIL)
├── FREEZE → EMERGENCY STOP flow
├── RCA: psql → SELECT symbol,size,leverage FROM positions WHERE state='MONITORING'
├── FIX: Manual close excess positions → adjust EntryWorker max positions
├── RESTART → FULL RESTART flow
└── VERIFY: SOC Cycle → Balance Checks → PASS

CRITICAL: Exit failure rate > 20% (Trade Quality → FAIL)
├── FREEZE → EMERGENCY STOP flow
├── RCA: psql → SELECT exit_reason,COUNT(*) FROM trades GROUP BY exit_reason → pattern?
├── FIX: Nếu exit logic bug → fix → npx tsc --noEmit → commit
├── RESTART → FULL RESTART flow
└── VERIFY: SOC Cycle → Trade Quality → PASS

WARNING: Win rate < 30% / Streak 3 losses / SKIP > 80%
├── Log: Ghi nhận vào cycle output
├── Monitor: Chạy 2 cycles liên tiếp → nếu persist → escalate thành Incident
└── Report: Báo user nếu persist > 4 cycles

INFO: Position duration > 60m / Entry cooldown streak ≥ 3 / Avg duration > 30m
├── Log: Ghi nhận + extend cooldown nếu cần
└── Report: Tổng hợp trong cycle output → user quyết định

WARNING: Recovery Mode triggered (log: `[RecoveryMode]`)
├── Check: distance to SL < 1.5% + Discord alert sent
├── If PnL < -1% → emergency close triggered → verify closed
├── If PnL >= -1% → monitor closely → check if SL moving (trailing active)
└── Report: Log recovery mode count in cycle output

WARNING: Circuit Breaker triggered (log: `[EntryWorker] Circuit Breaker`)
├── Check: >= 5 entries in last hour
├── Expected: pause until next hour window
├── If entries continue → bug in circuit breaker → FREEZE → fix
└── Report: Log circuit breaker event in cycle output
```

## Dynamic Monitor Tasks — Thêm/Xóa task tạm thời

Khi phát hiện issue đặc biệt cần theo dõi sâu → thêm task monitor. Khi issue resolved → xóa task.

### Lifecycle

```
1. IDENTIFY: Phát hiện pattern mới (bug, anomaly, edge case)
2. ADD:     Tạo row mới trong table đúng section (xem Location Guide bên dưới)
3. MONITOR: Chạy SOC Cycle → check task mới → log kết quả vào cycle output
4. RESOLVE: Khi issue fixed/stable 5+ cycles → REMOVE task khỏi SKILL.md
5. CLEANUP: Git commit: "chore: remove dynamic monitor task — <issue> resolved"
```

### Location Guide — Task mới thêm vào đâu?

| Loại task | Thêm vào section | Phase mapping |
|-----------|-----------------|---------------|
| Position-related (SL, state, duration, size) | Position Checks | 2b / 2g |
| Entry/exit flow (pending, fill, cooldown) | Entry Detection | 2 / 4e |
| Balance/margin/leverage/funding | Balance Checks | 3 |
| Safety events (emergency, reconcile, force close) | Safety Events | 2f / 6 |
| Trade quality (PnL, exit reason, slippage) | Trade Quality Metrics | 6 |

### Row Template — Copy-paste rồi điền

**Cho table có Query/Log** (Position, Entry, Safety):
```
| **<Tên task>** | `<query hoặc grep log>` | <điều kiện FAIL> → 🚨/⚠️ | <Action: FREEZE/log/report> |
```

**Cho table có Method** (Balance):
```
| **<Tên task>** | `<cách lấy data>` | <điều kiện FAIL> → 🚨/⚠️ | <Action> |
```

**Cho table có Query** (Trade Quality):
```
| **<Tên task>** | `<SQL query>` | <điều kiện FAIL> → 🚨/⚠️ | <Action> |
```

### Severity Classification

| Tag | Ý nghĩa | Khi nào dùng |
|-----|---------|-------------|
| 🚨🚨 | Critical — tài sản bị đe dọa | Position không có SL, balance leak, reconcile gap |
| 🚨 | Warning — cần FREEZE + RCA | Lỗ pattern, exit failure spike, leverage quá cao |
| ⚠️ | Info — monitor + report | Duration dài, streak loss, skip rate cao |

### Rules

1. **Tên task**: Prefix `**Dynamic: <mô tả ngắn>**` để dễ find/remove sau
2. **Phase mapping**: Thêm comment `<!-- → Phase X -->` ở đầu row nếu cần
3. **Tối đa 3 dynamic tasks** cùng lúc — nếu nhiều hơn → gộp thành permanent
4. **Remove sau 5 cycles stable** — không để task chết trong SKILL.md
5. **Không sửa permanent rows** — dynamic task thêm vào cuối table, không chèn giữa

### Ví dụ

```markdown
| **Dynamic: SL không set sau reconcile** | `SELECT id FROM positions WHERE stop_loss IS NULL AND state='RECOVERED'` | >0 → 🚨🚨 | FREEZE → set SL manually → reconcile |
```

Khi resolved → xóa row trên → commit: `chore: remove dynamic monitor task — SL after reconcile resolved`

---

## Position & Balance Monitoring — Asset Protection

⚠️ **ƯU TIÊN CAO NHẤT** — impact trực tiếp đến tài sản.

### Position Checks (MỖI cycle)
<!-- → Dùng cho Phase 2b (Positions) + Phase 2g (Position Safety) -->

| Check | Query/Log | FAIL | Action |
|-------|-----------|------|--------|
| Open positions count | `SELECT COUNT(*) FROM positions WHERE user_id=? AND state NOT IN ('CLOSED','CANCELLED')` | >5 | FREEZE → close excess → RCA |
| Positions without SL | `SELECT id,symbol FROM positions WHERE user_id=? AND stop_loss IS NULL AND state NOT IN ('CLOSED','CANCELLED')` | >0 → 🚨🚨 | FREEZE → set SL → reconcile → restart |
| PnL < -3% | Log: `[SLGuardian]` hoặc `unrealized_pnl_pct` | <-3% | Verify SLGuardian triggered → if not → FREEZE → fix |
| DD from peak | `drawdown_from_peak` column | >0.5 | Log + monitor 2 cycles → persist → Incident |
| DB vs Exchange | Log: `ReconcileWorkerV3` | gaps>0 → 🚨 | FREEZE → manual reconcile → restart |
| **State transitions** | `SELECT from_state,to_state FROM position_state_log WHERE user_id=? ORDER BY created_at DESC LIMIT 5` | Stuck >5m → ⚠️ | Check worker log → if hung → FREEZE → restart |
| **Position duration** | `SELECT symbol, (now()-created_at) as age FROM positions WHERE state NOT IN ('CLOSED','CANCELLED')` | >60m → ⚠️ | Check thesis → if expired → FREEZE → close |
| **Scale-out tracking** | Log: `[ExitManagerV3] Scale Out` | Partial → track remaining size | Verify SL recreated → if not → FREEZE → fix |
| **Recovery Mode** | Log: `[RecoveryMode]` + `[RecoveryMode]` distance | distanceToSL < 1.5% → ⚠️ | Verify Discord alert → if PnL<-1% → verify emergency close |
| **Time-based exit** | Log: `[TimeStop]` + trendBias | TIME_EXPIRED exit → review | Verify exit executed → log reason |

### Entry Detection (Khi có pending predictions)
<!-- → Dùng cho Phase 2 (Integrity) + Phase 4e (Extras) -->

| Check | Query/Log | FAIL | Action |
|-------|-----------|------|--------|
| Pending predictions | `SELECT COUNT(*) FROM predictions WHERE user_id=? AND status='PENDING'` | >0 → monitor | Monitor next cycle → if stuck >15m → FREEZE → investigate |
| Entry triggered | Log: `[EntryWorker] Entry triggered` | Score < min → skip | Log + continue — expected behavior |
| Entry cooldown | `SymbolCooldownRegistry` — same symbol streak | ≥3 → ⚠️ | Log + extend cooldown → report user |
| Circuit Breaker | Log: `[EntryWorker] Circuit Breaker` | >=5 entries/hr → pause | Expected behavior — entries resume next hour |
| Position created | Log: `[EntryWorker] Position created: {symbol}` | No SL set → 🚨 | FREEZE → set SL manually → reconcile |
| Entry fill failed | Log: `[OrderExecutorV3]` error | Retry failed → cancel | Cancel pending → log → continue |

### Balance Checks
<!-- → Dùng cho Phase 3 (Balance/PnL) -->

| Check | Method | FAIL | Action |
|-------|--------|------|--------|
| Total balance | `curl :3101/balance` → `total` | Delta từ baseline | Investigate → if leak → FREEZE |
| Unrealized PnL | Calculate from positions | <-5% total | FREEZE → check positions → RCA |
| Realized PnL today | `SUM(pnl_usdt) FROM trades WHERE closed_at>=today` | <-5% | Review recent trades → if pattern → Incident |
| Win rate today | `COUNT(pnl>0)/COUNT(*) FROM trades WHERE closed_at>=today` | <30% | Log + monitor 2 cycles → persist → report |
| Drawdown from peak | `drawdown_from_peak_pct FROM balance_snapshots ORDER BY created_at DESC LIMIT 1` | >10% → 🚨 | FREEZE → RCA → no auto-restart |
| **Leverage exposure** | `SUM(size * entry_price * leverage) FROM positions WHERE state='MONITORING'` | >5x balance | FREEZE → reduce positions → RCA |
| **Available margin %** | `available / total * 100` | <20% → ⚠️ | Log + block new entries → monitor |
| **Funding drag** | `SUM(total_funding_usdt) FROM trades WHERE closed_at>=today` | Negative cumulative | Log → check holding duration → report |

### Safety Events (grep log)
<!-- → Dùng cho Phase 2f (Safety Events) + Phase 6 (Trades) -->

| Event | Log Pattern | DB Check | Action |
|-------|-------------|----------|--------|
| Emergency close | `[SLGuardianV3] EMERGENCY` | `trades WHERE exit_reason='EMERGENCY'` | Review reason → if valid → continue. If false trigger → FREEZE → fix |
| SL recovery | `[SLGuardian] Recovered SL` | `audit_logs WHERE event='SL_RECOVERED'` | Verify SL active → if failed → FREEZE |
| Scale-out (50%) | `[ExitManagerV3] Scale Out` | `trades WHERE exit_reason='SCALE_OUT' AND is_partial=true` | Verify remaining size has SL → if not → FREEZE |
| Scale-out SL recreate | `[ExitManagerV3] SL recreated after scale-out` | Position size reduced, SL reset | Confirm in DB → SL should say "MTF Chandelier" (not hardcoded 5%) |
| **Recovery Mode** | `[RecoveryMode]` + `postMonitorAlert` | distanceToSL < 1.5% → alert | Verify Discord alert sent → if PnL<-1% → verify emergency close executed |
| **Time-based exit** | `[TimeStop]` with trendBias | TIME_EXPIRED exit | Verify trendBias != NEUTRAL (MTF aligned) → log exit reason |
| Thesis invalid | `[PositionWorkerV3] Thesis invalid` | `audit_logs WHERE event='THESIS_INVALID'` | Position should close → verify → if stuck → FREEZE |
| Drawdown exit | `[PositionWorkerV3] DRAWDOWN_EXIT` | `trades WHERE exit_reason='DRAWDOWN_EXIT'` | Review drawdown logic → if bug → FREEZE → fix |
| Edge erosion | `[ScoreSystem] Edge.*<.*MIN_EDGE` | `trades WHERE exit_reason='EDGE_EROSION'` | Log + review scoring → adjust if needed |
| **Reconcile force close** | `[ReconcileWorkerV3] MISSING ON EXCHANGE` | `trades WHERE exit_reason='MISSING_ON_EXCHANGE'` | FREEZE → RCA why position vanished → restart |
| **Reconcile recover** | `[ReconcileWorkerV3] MISSING IN DB` | Position `state='RECOVERED'` | Verify recovered position has correct SL → if not → FREEZE |
| **Entry failed** | `[EntryWorker]` + `error` / `failed` | Pending stuck >15m | Cancel pending → check root cause → fix → restart |

### Trade Quality Metrics (MỖI cycle — có trades hôm nay)
<!-- → Dùng cho Phase 6 (Trades) -->

| Check | Query | FAIL | Action |
|-------|-------|------|--------|
| Avg PnL per trade | `AVG(pnl_usdt) FROM trades WHERE closed_at>=today` | Negative | Review exit reasons → if pattern → FREEZE → adjust strategy |
| Win/loss streak | `SELECT exit_reason,pnl_usdt>0 as win FROM trades WHERE closed_at>=today ORDER BY closed_at DESC LIMIT 5` | 3 losses liên tiếp → ⚠️ | Log + monitor 2 cycles → persist → report |
| Exit success rate | `COUNT(*) FILTER (WHERE exit_reason IN ('TP_HIT','SCALE_OUT')) / COUNT(*)` | <30% → Strategy issue | Review scoring/entry → fix → restart |
| Exit failure rate | `COUNT(*) FILTER (WHERE exit_reason IN ('EMERGENCY','MISSING_ON_EXCHANGE','THESIS_INVALID')) / COUNT(*)` | >20% → 🚨 | FREEZE → RCA → fix → restart |
| New exit reasons | `COUNT(*) FILTER (WHERE exit_reason IN ('TIME_EXPIRED','RECOVERY_CLOSE')) / COUNT(*)` | High rate → ⚠️ | TIME_EXPIRED: check timeStop logic. RECOVERY_CLOSE: verify recovery mode working |
| Avg duration | `AVG(duration_minutes) FROM trades WHERE closed_at>=today` | >30m → Entries too early | Review entry timing → adjust → report |
| Slippage check | `AVG(ABS(slippage_usdt)) FROM trades WHERE closed_at>=today` | >$0.50 → Liquidity issue | Log + check exchange liquidity → report |

### SQL Queries — Position/Balance

Cho vào `references/sql-queries.md` để đọc khi cần. Key queries:

```sql
-- Open positions with PnL
SELECT symbol, side, state, entry_price, stop_loss, unrealized_pnl_pct, drawdown_from_peak, leverage, size
FROM positions WHERE user_id='test-001' AND state NOT IN ('CLOSED','CANCELLED') ORDER BY created_at DESC;

-- Positions without SL (CRITICAL)
SELECT id, symbol, side, entry_price, leverage FROM positions
WHERE user_id='test-001' AND stop_loss IS NULL AND state NOT IN ('CLOSED','CANCELLED');

-- Today's PnL
SELECT COALESCE(SUM(pnl_usdt),0) as pnl, COUNT(*) as trades,
       COUNT(*) FILTER (WHERE pnl_usdt>0) as wins FROM trades
WHERE user_id='test-001' AND closed_at >= to_char(current_date,'YYYY-MM-DD"T"HH24:MI:SS');

-- Latest balance snapshot
SELECT total_balance_usdt, available_usdt, drawdown_from_peak_pct, created_at
FROM balance_snapshots WHERE user_id='test-001' ORDER BY created_at DESC LIMIT 1;

-- Recent trades (24h)
SELECT symbol, side, exit_reason, pnl_usdt, pnl_pct, duration_minutes, closed_at FROM trades
WHERE user_id='test-001' AND closed_at >= to_char(now()-interval '24 hours','YYYY-MM-DD"T"HH24:MI:SS') ORDER BY closed_at DESC;
```

### Position States

| State | Normal? | Watch |
|-------|---------|-------|
| NEW | ✅ Short-lived | Stuck >5min |
| MONITORING | ✅ | PnL changes |
| PROFIT_ZONE | ✅ | May trail |
| TRAIL_ACTIVE | ✅ | May close soon |
| LOCK_BE | ✅ | Safety achieved |
| RECOVERING | ⚠️ | Must complete |
| RECOVERED | ⚠️ | From reconcile — verify SL |
| EXITING | ⚠️ | Must close |
| CLOSED/CANCELLED | ✅ | Terminal |

## Post-Cycle Output Template

```markdown
## Cycle #___ — Status: ✅/🚨/⚠️

| Health | Mem ___MB | Workers ___ | V3 ✅/🚨 | Lat ___ms | Exch ✅/🚨 |
|--------|-----------|-------------|---------|----------|-----------|

### Entry & Positions
| Phase | Pending | Open | NoSL | PnL<3% | DD% | Gaps | Stuck | Dur |
|-------|---------|------|------|--------|-----|------|-------|-----|
| Entry | ___ | ___ | ___ | ___ | ___% | ___ | ___ | ___ |

### Balance & PnL
| Total | Avail | Unrealized | Realized | Win% | DD% | LevExp | Margin% |
|-------|-------|------------|----------|------|------|--------|---------|
| $___ | $___ | $___ (___%) | $___ | ___% | ___% | ___x | ___% |

### Position Detail
| Symbol | Side | State | Entry | PnL% | Peak | DD | SL | Dur |
|--------|------|-------|-------|------|------|----|----|-----|
| N/A nếu không có |

### Scoring, Trades & Quality
| L1 Regime | L2 Dir | SKIP% | Trades | AvgPnL | W/L | Fail% | Slippage |
|-----------|--------|-------|--------|--------|-----|-------|----------|
| ___ | ___ | ___% | ___ | $___ | ___W/___L | ___% | $___ |

**Safety:** [emergency, SL recovery, scale-outs, reconcile force closes, entry failures, recovery mode, circuit breaker]
**Pre-SL Protections:** [recovery triggers: ___, time exits: ___, CB activations: ___]
**Transitions:** [from→to changes, stuck states]
**New exits:** [TIME_EXPIRED: ___, RECOVERY_CLOSE: ___]
**Next cycle:** ___ phút
```

⚠️ KHÔNG BỎ TRỐNG — không có data → "N/A".

## Reference Map

| Cần gì | File | Notes |
|--------|------|-------|
| SQL queries | `references/sql-queries.md` | PostgreSQL syntax — `$user_id` trong mọi query |
| Thresholds | `references/thresholds.md` | V3 thresholds: memory, positions, scoring, PnL, learning, pre-SL protections |
| Model baseline | `references/model-benchmark.md` | V3 architecture — AI không dùng cho decision |
| 7-Layer scoring | `docs/architecture/scoring-system/` | L1-L4 scoring rules |
| Position worker | `backend/src/workers/positionWorkerV3.ts` | Exit pipeline, thesis, recovery mode, time stop |
| SL Guardian | `backend/src/execution/slGuardianV3.ts` | Emergency close, PnL<-3%, MTF Chandelier trailing |
| Exit Manager | `backend/src/position/exitManagerV3.ts` | Scale-out, early exit, MTF Chandelier SL recreation |
| Reconcile Worker | `backend/src/workers/reconcileWorkerV3.ts` | DB↔Exchange sync |
| Entry Worker | `backend/src/workers/entryWorker.ts` | Entry flow, cooldown, circuit breaker |
| Thesis Validator | `backend/src/position/thesisValidator.ts` | Thesis validation, synthetic thesis for recovered positions |
| Pre-SL Protection spec | `docs/architecture/domains/position.md` | Section 7: Pre-SL Protections |
| Balance monitor | `backend/src/observation/balanceMonitor.ts` | Balance, leverage, PnL |
| AlertManager | `backend/src/observation/alertManager.ts` | System alerts: crash, balance drop, reconcile, entry streak |
| LogArchiveManager | `backend/src/observation/logArchive.ts` | Log rotation + archive cleanup |
| Position repo | `backend/src/db/repositories/positionRepository.ts` | DB schema operations |
| Trade repo | `backend/src/db/repositories/tradeRepository.ts` | Trade record operations |
| MarketDataStore | `backend/src/market/marketDataStore.ts` | L1/L2 market cache |
| Bootstrap V3 | `backend/src/bootstrapV3.ts` | Wire tất cả V3 components |

## Mainnet Pre-Launch Checklist

| # | Check | Expected |
|---|-------|----------|
| 1 | `grep "indexV3" backend/src/index.ts` | Không dùng V2 |
| 2 | `grep "testnet:" config/secrets.yaml` | `false` cho mainnet |
| 3 | `grep "allowAutoMainnet:" config/my-settings.yaml` | `true` cho mainnet |
| 4 | `grep "checkMainnetPermission" backend/src/execution/slGuardianV3.ts` | Có method |
| 5 | `grep "pnlPct.*-3" backend/src/execution/slGuardianV3.ts` | Có logic PnL<-3% |
| 6 | `grep "startupReconcile" backend/src/bootstrapV3.ts` | Có call |
| 7 | `psql $DATABASE_URL -c "SELECT 1"` | Connected |
| 8 | `cat config/models.yaml | grep "provider:"` | Provider configured |
| 9 | `grep "MarketDataStore initialized" backend/logs/backend.log` | Log tồn tại |

## Code Review Checklist

MỌI code fix/commit:

1. Đọc lại code đã sửa — verify intent, no side effects
2. Check edge cases — null, empty, type mismatch
3. `npx tsc --noEmit` → 0 errors
4. Data flow: input → transform → output, no broken contracts
5. Log messages: đủ context để debug
6. No hardcoded values — config from controller layer
7. Multi-tenant: `WHERE user_id` trong mọi query
8. Commit message: `fix: root cause + fix`
