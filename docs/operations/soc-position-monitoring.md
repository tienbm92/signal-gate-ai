# 🔮 PositionWorker SOC Monitoring Workflow

> **Version**: 1.0 — Position-First Monitoring (Asset Protection)
>
> **Updated**: 2026-04-05
>
> **Priority**: P0 — Impact trực tiếp đến tài sản đang vào lệnh trên sàn

---

## 📋 Overview

```
┌──────────────────────────────────────────────────────────────┐
│   POSITIONWORKER SOC MONITORING (TÀI SẢN FIRST)              │
├──────────────────────────────────────────────────────────────┤
│  Frequency: 2 phút/cycle (mặc định)                          │
│  Dynamic: 30s (PnL < -3%), 5 phút (no positions)             │
│  Scope: Open Positions, SL/TP, PnL, Recovery, DCA            │
│  Agents: @lisa (SOC Commander) + @NodeDeveloper (RCA)        │
│  Mode: Tier 1 (Standard) / Tier 2 (Emergency) / Tier 3 (Critical) │
└──────────────────────────────────────────────────────────────┘
```

### ⚠️ TẦM QUAN TRỌNG

**PositionWorker là layer TRỰC TIẾP bảo vệ tài sản:**

| Worker | Impact | Frequency | Risk if Failed |
|--------|--------|-----------|----------------|
| **PositionWorker** | **Quản lý lệnh ĐÃ VÀO sàn** | 2 phút | **MẤT TIỀN** (không cut SL, không take TP) |
| EntryWorker | Trigger entry | 2 phút | Opportunity loss (không vào lệnh) |
| ScannerWorker | Generate signals | 5 phút | Opportunity loss (không có signal) |

**👉 PositionWorker failure = RỦI RO TÀI SẢN THẬT (không phải opportunity loss)**

---

## 🚨 TIER SYSTEM

### Tier 1 — Standard Monitoring (0 positions hoặc PnL > 0)

```bash
# Mode thường — 5 phút/cycle
@lisa @sg-monitor SOC Cycle (auto)
```

**Checks:**
- ✅ PositionWorker running (PID check)
- ✅ Open positions count (DB vs Binance sync)
- ✅ Last cycle completion (< 5 phút)
- ✅ Memory stable (< 500MB RSS)

---

### Tier 2 — Enhanced Monitoring (1-3 positions, PnL > -3%)

```bash
# Có positions đang chạy — 2 phút/cycle
@lisa @sg-monitor SOC Cycle (auto)
```

**Checks:**
- ✅ All Tier 1 checks
- ✅ PnL tracking (real-time)
- ✅ SL/TP distance check
- ✅ AI Monitor activity (batch logs)
- ✅ Trailing stop updates

---

### Tier 3 — Emergency Mode (PnL < -3% HOẶC > 3 positions)

```bash
# Khẩn cấp — 30 giây/cycle
@lisa @sg-monitor --emergency
```

**Trigger Conditions:**
- Any position PnL < -3% → Recovery Specialist activated
- Any position PnL < -5% → DCA Specialist consideration
- > 3 positions open → High risk exposure
- PositionWorker cycle failed > 2 lần

**Checks:**
- ✅ All Tier 2 checks
- 🚨 Recovery Specialist calls
- 🚨 DCA Specialist calls
- 🚨 Real-time PnL alerts
- 🚨 SL/TP execution verification
- 🚨 Binance vs DB sync (emergency if mismatch)

---

## 📊 MONITORING CHECKLIST

### 1. Health Check (MỌI TIER)

```bash
# 1. Process check
ps aux | grep "node.*backend" | grep -v grep

# 2. Port check
lsof -ti:3101

# 3. Health endpoint
curl -s http://localhost:3101/health | jq '.'
```

**Expected:**
```json
{
  "status": "ok",
  "type": "backend_server",
  "providers": {
    "alibaba_qwen": true,
    "kilo_acp": true
  }
}
```

---

### 2. PositionWorker Activity

```bash
# Check logs for cycle completion
tail -100 backend/logs/backend.log | grep -E "\[PositionWorker\].*(Cycle completed|Cycle failed)"

# Check for SL/TP execution
tail -100 backend/logs/backend.log | grep -E "\[PositionWorker\].*(SL hit|TP hit|Updating trailing)"

# Check AI Monitor activity
tail -100 backend/logs/backend.log | grep -E "\[PositionWorker\].*(AI Monitor|BatchPositionMonitor)"
```

**Healthy Signs:**
- ✅ Cycle completed every 2 phút
- ✅ No "Cycle failed" errors
- ✅ SL/TP hits logged correctly
- ✅ AI Monitor calls successful (minimax-m2.5:free → qwen3.5-plus retry)

---

### 3. Database Sync Check

```bash
# DB positions count
sqlite3 backend/data/signal-gate.db "SELECT COUNT(*) FROM trade_records WHERE status='open';"

# Get open positions details
sqlite3 backend/data/signal-gate.db "SELECT symbol, side, entry_price, sl_price, tp_price, pnl_pct FROM trade_records WHERE status='open' ORDER BY opened_at DESC;"
```

**🚨 CRITICAL ALERT:**
```
If Binance has positions BUT DB has 0:
  → PositionWorker not syncing
  → Positions NOT being monitored
  → EMERGENCY RECOVERY REQUIRED
```

---

### 4. PnL Tracking

```bash
# Total unrealized PnL
sqlite3 backend/data/signal-gate.db "SELECT SUM(pnl_pct) FROM trade_records WHERE status='open';"

# Individual positions at risk (PnL < -3%)
sqlite3 backend/data/signal-gate.db "SELECT symbol, side, pnl_pct, sl_price, tp_price FROM trade_records WHERE status='open' AND pnl_pct < -3 ORDER BY pnl_pct ASC;"
```

**Action Thresholds:**
- **PnL < -3%**: Recovery Specialist triggered
- **PnL < -5%**: DCA Specialist consideration
- **PnL > +10%**: Take profit consideration
- **PnL > +20%**: Strong take profit signal

---

### 5. Memory & Performance

```bash
# Memory status from logs
tail -50 backend/logs/backend.log | grep -E "\[MemoryMonitor\]"

# PositionWorker cycle duration
tail -100 backend/logs/backend.log | grep -E "\[PositionWorker\].*Cycle completed in"
```

**Healthy Range:**
- RSS: 300-500 MB
- Heap: < 800 MB
- Cycle Duration: < 30 giây
- GC runs: Normal (not frequent)

---

## 🤖 AI AGENTS IN POSITION MONITORING

### PositionWorker AI Flow

```
┌─────────────────────────────────────────────────────────────┐
│  POSITION MONITORING FLOW (2-minute cycle)                  │
├─────────────────────────────────────────────────────────────┤
│                                                              │
│  1. SL/TP Check (Rule-based, instant)                       │
│     ├─ SL hit → Close immediately                           │
│     ├─ TP hit → Close immediately                           │
│     └─ Missing SL/TP → Recover (if not contra)              │
│                                                              │
│  2. Recovery Mode (PnL < -3%)                               │
│     ├─ Recovery Specialist → HOLD / CUT_LOSS / CLOSE       │
│     └─ If CUT_LOSS → Execute immediately                    │
│                                                              │
│  3. DCA Consideration (PnL < -5%)                           │
│     ├─ DCA Specialist → YES / NO                            │
│     └─ If YES → Calculate tier & exit strategy              │
│                                                              │
│  4. AI Monitor (Normal positions, PnL > -3%)                │
│     ├─ Batch AI call (minimax-m2.5:free)                    │
│     ├─ Retry with qwen3.5-plus if parse fail                │
│     └─ Decision: HOLD / CLOSE / TAKE_PROFIT / CUT_LOSS     │
│                                                              │
│  5. Trailing Stop Update                                     │
│     └─ If trailing_stop_active → Update SL                  │
│                                                              │
└─────────────────────────────────────────────────────────────┘
```

### Models Used

| Agent | Model | Provider | Usage |
|-------|-------|----------|-------|
| **Batch AI Monitor** | `kilo/minimax/minimax-m2.5:free` | Kilo FREE | First attempt |
| **Batch AI Monitor (Retry)** | `bailian/qwen3.5-plus` | Kilo BYOK | Final retry |
| **Recovery Specialist** | `bailian/glm-5` | Kilo BYOK | PnL < -3% |
| **DCA Specialist** | `bailian/glm-5` | Kilo BYOK | PnL < -5% |

---

## 🚨 EMERGENCY SCENARIOS

### Scenario 1: PositionWorker Stopped

**Symptoms:**
- No `[PositionWorker]` logs for > 5 phút
- Process not running
- Health endpoint down

**Actions:**
```bash
# 1. Restart backend
cd signal-gate-ai/backend
npm start

# 2. Verify sync
sqlite3 backend/data/signal-gate.db "SELECT COUNT(*) FROM trade_records WHERE status='open';"

# 3. Check Binance
curl -s http://localhost:3101/health
```

---

### Scenario 2: DB vs Binance Mismatch

**Symptoms:**
- DB has 0 positions, Binance has positions
- Logs show: "CRITICAL: Binance has X positions but DB has 0!"

**Actions:**
```bash
# 1. Check emergency recovery in logs
tail -100 backend/logs/backend.log | grep -E "EMERGENCY|Recovery"

# 2. Manual sync trigger (if needed)
# PositionWorker tự động sync ở cycle tiếp theo

# 3. Verify
sqlite3 backend/data/signal-gate.db "SELECT * FROM trade_records WHERE status='open';"
```

---

### Scenario 3: SL/TP Not Executing

**Symptoms:**
- PnL crosses SL/TP but position not closed
- No "SL hit" or "TP hit" logs

**Possible Causes:**
1. Price fetch failed (API rate limit)
2. Optimistic lock conflict (concurrent update)
3. Adapter reduceOnly failed

**Actions:**
```bash
# 1. Check error logs
tail -100 backend/logs/backend.log | grep -E "Optimistic lock|reduceOnly failed|Batch fetch prices failed"

# 2. Manual close (emergency)
# Use exchange UI or API directly

# 3. Investigate root cause
```

---

### Scenario 4: Memory Leak Detected

**Symptoms:**
- RSS growing > 50MB/cycle
- Heap not GC'd
- Cycle duration increasing

**Actions:**
```bash
# 1. Check current memory
tail -20 backend/logs/backend.log | grep -E "\[MemoryMonitor\]"

# 2. If RSS > 450MB → Smart restart triggered automatically

# 3. If restart failed → Manual restart
pkill -f "node.*backend"
cd signal-gate-ai/backend
npm start
```

---

## 📈 METRICS DASHBOARD

### Key Metrics to Track

| Metric | Normal | Warning | Critical |
|--------|--------|---------|----------|
| **Open Positions** | 0-3 | 4-5 | > 5 |
| **Total PnL** | > -5% | -5% to -10% | < -10% |
| **PositionWorker Cycle** | < 30s | 30-60s | > 60s |
| **Memory RSS** | < 500MB | 500-800MB | > 800MB |
| **SL/TP Execution** | 100% | < 100% | Failed > 1 |
| **AI Monitor Success** | 100% | Retry needed | Fallback used |

---

## 🔧 CRONJOB SETUP

### Auto-Monitoring (Session-only)

```typescript
// Lisa creates recurring job với dynamic interval
CronCreate({
    cron: "*/2 * * * *",  // 2 phút
    prompt: "@lisa @sg-monitor chạy PositionWorker SOC monitoring",
    recurring: false,  // one-shot, Lisa reschedule
    durable: false
})
```

### Dynamic Interval Logic

```
System State              → Interval
─────────────────────────────────────
0 positions               → 5 phút
1-3 positions, PnL > -3%  → 2 phút
PnL < -3% OR > 3 positions → 30 giây
Emergency mode            → 30 giây
```

---

## 📞 ESCALATION PATH

```
Tier 1 (Standard)
  └─ @lisa @sg-monitor → Auto SOC cycle

Tier 2 (Enhanced)
  └─ @lisa @sg-monitor → Alert on PnL changes

Tier 3 (Emergency)
  ├─ @lisa @sg-monitor --emergency
  ├─ @NodeDeveloper → RCA if failures
  └─ Discord webhook → Real-time alerts
```

---

## ✅ PRE-SLEEP CHECKLIST

```
□ PositionWorker running (PID check)
□ Open positions count matches Binance
□ No positions with PnL < -5% unattended
□ SL/TP set for ALL positions
□ Last cycle completed < 5 phút ago
□ Memory RSS < 500MB
□ Cronjob active (CronList)
□ Discord webhook configured
```

---

## 📚 REFERENCES

| Document | Purpose |
|----------|---------|
| `backend/src/workers/positionWorker.ts` | Implementation |
| `backend/src/agents/recoverySpecialist.ts` | Recovery logic |
| `backend/src/agents/dcaSpecialist.ts` | DCA logic |
| `docs/soc_state.md` | SOC state tracking |
| `config/models.yaml` | AI model config |

---

## CHANGELOG

| Date | Change |
|------|--------|
| 2026-04-05 | Created PositionWorker SOC workflow |
