# Scheduler Module — scheduler/

> Continuous auto-scan loop với circuit breaker.

---

## File

| File | Lines | Mô tả |
|------|:-----:|--------|
| `scanScheduler.ts` | 177 | Continuous scan loop manager |

---

## ScanScheduler

### Design

**Continuous loop** (KHÔNG `setInterval`) — đảm bảo no overlap + fresh data.

```
start()
    │
    ▼
┌── Scan cycle ────────────────┐
│  1. Run scanFunction(token)  │ ← 10min timeout
│  2. Wait cycleDelay          │ ← interruptible (check mỗi 1s)
│  3. Loop back               │
└──────────────────────────────┘
    │
    ▼ (stop() hoặc circuit breaker)
stopped
```

### Key Features

| Feature | Detail |
|---------|--------|
| **Timeout** | 10 phút/cycle — `CancellationToken` |
| **Circuit breaker** | 10 consecutive failures → auto-stop |
| **Interruptible delay** | Check `_isRunning` mỗi 1s trong delay |
| **No overlap** | Loop design guarantee scan N+1 chỉ chạy sau N xong |

### Constants

| Constant | Value | Mô tả |
|----------|-------|--------|
| `DEFAULT_CYCLE_DELAY_MS` | 60,000 | 60s giữa cycles (override bởi trade mode) |
| `MAX_CONSECUTIVE_FAILURES` | 10 | Circuit breaker threshold |
| Cycle timeout | 600,000 | 10 phút max/cycle |

### API

```typescript
class ScanScheduler {
    constructor(
        cycleDelaySeconds: number,  // Converted to ms internally (*1000)
        scanFn: ScanFunction        // (token: CancellationToken) => Promise<void>
    )

    start(): void           // Bắt đầu loop
    stop(): void            // Dừng sau cycle hiện tại
    dispose(): void         // Cleanup resources

    get isRunning: boolean
    get isScanning: boolean
    get cycles: number      // Tổng cycles đã chạy
    get nextCycleInfo: string  // "Scanning..." | "Next in 45s" | "Stopped"
}
```

### Trade Mode Delays

| Mode | Cycle Delay | Mô tả |
|------|------------|--------|
| `low` | 120s | 1-2 trades/ngày |
| `middle` | 60s | 1-3 trades/ngày (recommended) |
| `high` | 30s | 3-8 trades/ngày |
| `veryHigh` | 15s | 10-30 trades/ngày ⚠️ |

### Integration

```
Controller.handleScan()
    │
    ├── First call → scheduler.start()
    │   └── Loop: scanFunction → Controller.runScanCycle() → delay → repeat
    │
    └── /stop command → scheduler.stop()
```
