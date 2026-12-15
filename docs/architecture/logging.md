# Logging & Observability

## Winston Transports

| Transport | File | Format | Rotation | Retention |
|-----------|------|--------|----------|-----------|
| Console | stdout/stderr | Colored text | N/A | N/A |
| Backend | `logs/backend.log` | Text | 10MB/day | 7d |
| Structured | `logs/structured.jsonl` | JSON lines | 20MB/day | 30d |
| Errors | `logs/error.log` | Text + stack | 5MB/day | 7d |
| Security | `logs/security.jsonl` | JSON | 5MB/day | 90d |
| Performance | `logs/performance.jsonl` | JSON | 10MB/day | 30d |
| Exit Audit | `logs/exit-audit.log` | JSON | 2MB/day | 90d |

## Correlation ID

Dùng `AsyncLocalStorage` để track request xuyên suốt hệ thống:

```typescript
import { withCorrelation, setCorrelationId, getLogContext } from './observation/logger';

withCorrelation({ correlationId: 'abc-123' }, () => {
    // All logs in this block carry the correlation ID
    logInfo('Processing trade');
});
```

## Process Lifecycle

### Signal Handlers (dedup via `_signalHandlersRegistered`)

| Signal | Action |
|--------|--------|
| SIGTERM | Flush logs → exit(0) |
| SIGINT | Flush logs → exit(0) |
| uncaughtException | Log error → flush → exit(1) |
| unhandledRejection | Log error → flush → exit(1) |
| SIGHUP | Reopen all file transports (log rotation trigger) |

### Graceful Shutdown

`flushAndExit()` gọi `winstonLogger.end()` và chờ `finish` event trước khi `process.exit()`. Fallback: `setTimeout` 2s force exit.

## Security Events

Gọi `logSecurity()` cho:
- API auth failures (-2015 từ Binance)
- Unauthorized access attempts
- Config validation blocks

## Performance Tracking

Gọi `logPerformance()` cho:
- Order placement latency (`executorV3.createOrder`)
- Worker cycle duration (`entryWorker.cycle`)
- LLM response time
- DB query duration

## Crash Diagnostics

Watchdog (trong `start.sh`) poll RSS memory mỗi 30s → ghi temp file. Khi process chết, đọc RSS cuối cùng từ temp file → ghi `crash.log`.

## Log Archive

`LogArchiveManager.runMaintenance()`:
- Move `.gz` files older than 14d → `logs/archive/`
- Delete archive files older than 90d
- Called on startup + can be triggered manually
