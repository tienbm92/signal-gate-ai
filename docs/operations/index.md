# Operations — Signal Gate AI

> Reference docs cho monitoring, troubleshooting, SOC pipeline.

---

## Navigation

| Cần làm gì? | Đọc doc |
|-------------|---------|
| SOC Monitor (12-phase health check) | `skills/signal-gate-monitor/SKILL.md` |
| Position monitoring | [soc-position-monitoring.md](soc-position-monitoring.md) |
| Performance learning loop | [performance-learning.md](performance-learning.md) |
| **Daily PnL calculation** | [daily-pnl-calculation.md](daily-pnl-calculation.md) |
| **Balance snapshot workflow** | [balance-snapshot-workflow.md](balance-snapshot-workflow.md) |
| **Production readiness checklist** | [production-readiness-checklist.md](production-readiness-checklist.md) |
| Start/stop/restart | `../../scripts/start.sh`, `../../scripts/stop.sh` |
| SOC state tracking | [soc_state.md](soc_state.md) |
| Provider workflow (Kilo ACP) | [provider-workflow.md](provider-workflow.md) |

---

## Quick Commands

```bash
# Start
./scripts/start.sh

# Stop
./scripts/stop.sh

# Health check
curl -s http://localhost:3101/health

# Logs
tail -f backend/logs/backend.log

# Memory
ps aux | grep node

# DB check
sqlite3 backend/data/signal-gate.db ".tables"
```

---

## Monitoring Pipeline

SOC Monitor 12-phase — chi tiết: `skills/signal-gate-monitor/SKILL.md`

---

## Incident Response Workflow

1. **DỪNG** — `./scripts/stop.sh`, xóa cron monitoring
2. **INVESTIGATE** — `tail -200 backend/logs/backend.log`, check DB
3. **FIX** — Code change → `npx tsc --noEmit` → commit
4. **RESTART** — `./scripts/start.sh` → health check
5. **VERIFY** — SOC cycle đầy đủ → confirm pass
6. **UPDATE** — Update skill/docs nếu bug mới
