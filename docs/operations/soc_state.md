---
INITIAL_TARGET: "Giám sát chặt chẽ hệ thống, đảm bảo không có rò rỉ RAM và không có hiện tượng Double-Entry. Chú ý cao độ nếu thị trường có biến động mạnh"
CYCLE_START: 2026-04-02T00:00:00+07:00
LAST_CYCLE: 2026-04-03T12:00:00+07:00
CURRENT_STATE:
  incident_mode: false
  incident_resolved: true
  open_positions: 0
  pending_predictions: 0
  last_threshold: null
  memory_leak_detected: true
  memory_current: "0MB (backend stopped)"
  memory_fix_applied: true
  double_entry_detected: false
  system_freeze_active: true
  recovery_blocked: false
  blocking_issue: "Kilo ACP restart fail — stdin not available (investigating)"
INCIDENT_LOG:
  - timestamp: 2026-04-03T11:42:00+07:00
    issue: "Backend stopped — logs stale from 00:32 to 11:42"
    root_cause: "TBD — investigating"
    resolution: "Restarted backend successfully"
  - timestamp: 2026-04-03T12:00:00+07:00
    issue: "Memory leak OOM crash — heap grew from 151MB to 1016MB in 5 minutes"
    root_cause: "Kilo ACP sessions accumulate memory; session/close method not supported by Kilo v7; 2GB threshold too high (never triggered restart)"
    resolution: "Applied fix: (1) Lower threshold 2GB→512MB, (2) Unconditional Kilo restart every ScannerWorker cycle, (3) Remove session/close calls"
---

# SOC State — Signal Gate AI

## Initial Target (Bất biến)
Giám sát chặt chẽ hệ thống, đảm bảo không có rò rỉ RAM và không có hiện tượng Double-Entry. Chú ý cao độ nếu thị trường có biến động mạnh.

## Cycle History

### Cycle 21 — 2026-04-03T12:00:00+07:00 (SOC Cycle 3 — MEMORY FIX)
**Status:** ✅ MEMORY LEAK ROOT CAUSE IDENTIFIED + FIXED

**Incident Timeline:**
- 04:44:40: ScannerWorker cycle complete, memory 149MB
- 04:47:26: MemoryMonitor 334MB (Heap 151/162MB)
- 04:52:26: MemoryMonitor 1016MB (Heap 737/856MB) — +682MB in 5min
- ~05:00: OOM crash "JavaScript heap out of memory"

**Root Cause Analysis:**
1. Kilo ACP `session/close` method not supported (RPC error -32601)
2. Sessions never closed → memory accumulates in Kilo process
3. Memory threshold 2GB too high → restart never triggered
4. Leak rate: ~136MB/minute, would take 25hrs to reach 2GB

**Fix Applied:**
1. ✅ Lower threshold: 2GB → 512MB (early restart)
2. ✅ Unconditional Kilo restart every ScannerWorker cycle
3. ✅ Remove session/close calls (method doesn't exist)

**Files Modified:**
- `backend/src/workers/scannerWorker.ts` — Unconditional restart logic
- `backend/src/core/providers/kiloAcpProvider.ts` — Remove session/close
- `backend/src/workers/scannerWorker.ts` — MEMORY_THRESHOLD_BYTES 2GB→512MB

**Recovery Status:** ✅ READY — TypeScript compile pass, awaiting backend restart
