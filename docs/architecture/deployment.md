# Deployment — Signal Gate AI (local macOS)

## Process Management

### PM2 (Preferred)

```bash
# Install
npm install -g pm2

# Start
cd backend && pm2 start ecosystem.config.js

# Status
pm2 list
pm2 logs signal-gate
pm2 monit

# Restart
pm2 restart signal-gate

# Stop
pm2 stop signal-gate
pm2 delete signal-gate
```

### PM2 Config (`ecosystem.config.js`)

| Setting | Value | Purpose |
|---------|-------|---------|
| `max_memory_restart` | 1G | Auto-restart if RSS exceeds 1GB |
| `restart_delay` | 5000ms | Wait 5s before restart |
| `max_restarts` | 10 | Max restarts before giving up |
| `min_uptime` | 30s | Must run 30s to count as healthy |

### Fallback: nohup (when PM2 not installed)

`start.sh` tự động detect PM2. Nếu không có → fallback `nohup node dist/index.js` + crash watchdog.

## Build Flow

```
start.sh → npm run compile → node dist/index.js
                                   ↓ (fallback if compile fails)
                           npx ts-node -T src/index.ts
```

## Log Locations

| Log | Path | Content |
|-----|------|---------|
| Application | `logs/backend.log` | Main log (text) |
| Structured | `logs/structured.jsonl` | Machine-parseable JSON |
| Errors | `logs/error.log` | Error + stack traces |
| Security | `logs/security.jsonl` | Auth failures, unauthorized |
| Performance | `logs/performance.jsonl` | Order latency, cycle duration |
| Exit Audit | `logs/exit-audit.log` | Trade exit events, shutdown events |
| PM2 Error | `logs/pm2-error.log` | PM2 stderr |
| PM2 Output | `logs/pm2-out.log` | PM2 stdout |
| Crash | `logs/crash.log` | Watchdog crash reports (RSS + last log) |
| Compile | `logs/compile.log` | TypeScript compilation output |

## Commands

| Action | Command |
|--------|---------|
| Start | `cd backend && ./scripts/start.sh` |
| Stop | `cd backend && ./scripts/stop.sh` |
| Restart | `cd backend && ./scripts/stop.sh && ./scripts/start.sh` |
| Production | `cd backend && npm run start:prod` |
| Health check | `curl http://localhost:3101/health` |
| Logs | `tail -f backend/logs/backend.log` |

## NODE_OPTIONS

```
--max-old-space-size=4096  # 4GB heap limit
--expose-gc               # Manual GC after each worker cycle
```
