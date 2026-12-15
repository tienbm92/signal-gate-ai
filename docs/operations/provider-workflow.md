# Kilo ACP Provider — Production Workflow

> **Mục đích**: Quy trình chuẩn khi code change ở `KiloAcpProvider` để đảm bảo không break restart functionality.

---

## 🚨 Bài Học Từ Incident 2026-04-03

### Vấn Đề
Kilo ACP Provider restart fail với lỗi:
```
[WARN] [KiloACP] Cannot send: stdin does not exist
[ERROR] [KiloACP] ❌ All init retries failed
```

### Root Causes
1. **Exit handler race condition** — `this._process = null` trong exit handler overwrite process mới
2. **_stop() không clear reference** — Process reference vẫn giữ sau khi kill
3. **restart() gọi sai method** — Gọi `_initialize()` thay vì `_start()` để spawn process

### Fixes Applied
```typescript
// 1. Exit handler — Track PID
const processPid = this._process.pid;
this._process.on('exit', (code) => {
    if (this._process?.pid === processPid) {
        // Only clear if this is the current process
        this._initialized = false;
        this._msgId = 0;
        this._pendingRequests.clear();
    }
});

// 2. _stop() — Clear reference after kill
this._process.kill('SIGTERM');
await sleep(2000);
if (this._process && !this._process.killed) {
    this._process.kill('SIGKILL');
}
await sleep(1000);
this._process = null; // ✅ Clear reference

// 3. restart() — Call _start() to spawn new process
await this._start(); // ✅ Spawns new process
```

---

## ✅ PRE-COMMIT CHECKLIST

### Bắt Buộc Trước Khi Commit Provider Changes

- [ ] **TypeScript compile pass**: `npx tsc --noEmit`
- [ ] **Run standalone test**: `npx ts-node -T src/test-kilo-provider.ts`
- [ ] **Verify restart flow**: Test phải pass cả 5 bước
- [ ] **Check exit handler**: Không set `this._process = null` trực tiếp
- [ ] **Check _stop()**: Must set `this._process = null` sau khi kill
- [ ] **Check restart()**: Must gọi `_start()` không phải `_initialize()`

---

## 🧪 TEST PROCEDURE

### Step 1: Run Test Script
```bash
cd ~/Tienbm92/IOS-APP/signal-gate-ai/backend
npx ts-node -T src/test-kilo-provider.ts
```

### Step 2: Verify Output
Đảm bảo output có **TẤT CẢ** các dòng sau:

```
✅ Provider created
✅ Chat response: ...
✅ Health: installed=true, running=true
✅ Restart successful
✅ Chat after restart: ...
```

### Step 3: Check No Errors
Không có dòng nào sau đây trong log:
```
❌ [ERROR] [KiloACP] Cannot send
❌ [ERROR] [KiloACP] Timeout
❌ [ERROR] [KiloACP] All init retries failed
```

### Step 4: Test Duration
- **Initialize**: < 5s
- **Chat**: < 30s
- **Restart**: < 30s (15s cooldown + 15s spawn)
- **Total**: < 2 minutes

---

## 📁 FILES CẦN TEST

| File | Test Coverage |
|------|---------------|
| `kiloAcpProvider.ts` | Initialize, chat, restart |
| `scannerWorker.ts` | Kilo restart after cycle |
| `entryWorker.ts` | Kilo chat for Tier 3 |
| `positionWorker.ts` | Kilo chat for SL decision |

---

## 🔧 COMMON ISSUES & FIXES

### Issue: "stdin does not exist"
**Cause**: Process reference not cleared after kill
**Fix**: Add `this._process = null` at end of `_stop()`

### Issue: "Timeout waiting for initialize"
**Cause**: Exit handler race condition
**Fix**: Track PID, only clear state if PID matches

### Issue: Restart fail sau 15s cooldown
**Cause**: Calling `_initialize()` instead of `_start()`
**Fix**: Change `await this._initialize()` to `await this._start()`

---

## 📊 MONITORING METRICS

### Healthy Provider
| Metric | Threshold | Alert If |
|--------|-----------|----------|
| Initialize time | < 5s | > 10s |
| Chat response time | < 30s | > 60s |
| Restart time | < 30s | > 45s |
| Restart success rate | 100% | < 95% |
| Memory after restart | < 200MB | > 500MB |

---

## 📚 REFERENCE FILES

| File | Purpose |
|------|---------|
| `src/test-kilo-provider.ts` | Standalone test script |
| `docs/provider-workflow.md` | This document |
| `docs/kilo-acp-architecture.md` | Architecture details |
| `backend/package.json` | Test scripts |

---

## 🚀 DEPLOYMENT FLOW

```
1. Code change ở provider
   │
   ▼
2. Run TypeScript check
   │
   ▼
3. Run test script
   │
   ▼
4. Verify all ✅ in output
   │
   ▼
5. Commit với message:
   "fix: [description]
   
   Test: npx ts-node -T src/test-kilo-provider.ts
   Result: ✅ All tests pass"
   │
   ▼
6. Deploy backend
   │
   ▼
7. Monitor first restart cycle
```

---

## Changelog

| Date | Change |
|------|--------|
| 2026-04-03 | Created after restart race condition fix |
