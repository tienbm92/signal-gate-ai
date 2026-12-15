# Lisa Code Review Checklist — Signal Gate AI

> **Đặc thù cho Signal Gate AI trading system. Mandatory trước mọi PR/commit.**

---

## 🔴 CRITICAL (Block merge — auto-reject nếu fail)

### SG-1: Data Propagation Across Trade Creation Paths

Tất cả các path tạo trade record PHẢI propagate đủ fields từ prediction/position:

| Field | entryWorker | executorV3 | reconcileWorkerV3 | tradeHistorySyncV3 | tradeRepository.updateExit | tradeRepository.fallback |
|-------|-------------|------------|-------------------|--------------------|-----------------------------|---------------------------|
| `gateScoreAtEntry` | ✅ | ✅ | ✅ | N/A (EXTERNAL) | ✅ | ✅ |
| `entryFeeUsdt` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `exitFeeUsdt` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `predictionId` | ✅ | ✅ | ✅ | N/A | ✅ | ✅ |
| `positionId` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

**Check**: Khi thêm field mới vào `trades` table, PHẢI update TẤT CẢ các path trong bảng trên.

### SG-2: Schema Change → All Code Paths Audit

Khi thay đổi DB schema (thêm/sửa/xóa column):

```
Checklist:
- [ ] db/schema/*.ts: Đã cập nhật Drizzle schema
- [ ] db/migrations/: Đã tạo migration SQL
- [ ] db/repositories/*.ts: Đã cập nhật repository methods
- [ ] workers/entryWorker.ts: Đã cập nhật tradeRepo.create()
- [ ] workers/reconcileWorkerV3.ts: Đã cập nhật tradeRepo.create() + positionRepo.insertRecoveredPosition()
- [ ] workers/tradeHistorySyncV3.ts: Đã cập nhật tradeRepo.create() (nếu applicable)
- [ ] execution/executorV3.ts: Đã cập nhật logTradeToDb()
- [ ] db/repositories/tradeRepository.ts: Đã cập nhật updateExit() (cả exit path + fallback path)
- [ ] position/exitManagerV3.ts: Đã cập nhật tradeRepo.updateExit() calls
- [ ] workers/positionWorkerV3.ts: Đã cập nhật tradeRepo.updateExit() calls
- [ ] execution/slGuardianV3.ts: Đã cập nhật tradeRepo.updateExit() calls
- [ ] 1 integration test xác nhận field propagate qua TẤT CẢ paths
```

### SG-3: Defense Layers Integrity

Khi thay đổi code liên quan đến defense (score, gate, circuit breaker, cooldown):

- [ ] `gateScoreToEdge.ts`: Gate score scale đúng (0-10 → ×10 nếu cần)
- [ ] `gateScoreGate.ts`: Gate threshold logic không bị bypass
- [ ] `exitEvaluator.ts`: Score-driven thresholds hoạt động với NULL gate score
- [ ] `profitProtection.ts`: Gate score-based tier thresholds đúng
- [ ] `emergencyOverride.ts`: Gate score-based override logic đúng
- [ ] `symbolCooldown.ts`: Consecutive loss detection không bị bypass
- [ ] `unifiedCircuitBreaker.ts`: Circuit breaker hoạt động với NULL gate score
- [ ] `FREEZE`: Check FREEZE không bị bypass ở entry path

### SG-4: NULL Safety cho Defense Fields

Khi defense field (gate_score, mfr_score, v.v.) có thể NULL:

```typescript
// ❌ SAI: Không handle NULL — gây crash hoặc logic sai
const threshold = getThreshold(gateScore); // gateScore = undefined → ??? 

// ✅ ĐÚNG: Fallback về default tier khi NULL
const effectiveScore = gateScore ?? DEFAULT_GATE_SCORE;
const threshold = getThreshold(effectiveScore);
```

- [ ] Tất cả consumer của `gateScoreAtEntry` có NULL fallback
- [ ] Tất cả consumer của `mfr_score` có NULL fallback
- [ ] Default values an toàn (không quá aggressive, không quá conservative)

### SG-5: Graphify Query Before File Read

- [ ] Đã chạy `graphify query` trước khi đọc file source code
- [ ] Đã rebuild graphify nếu code change > 10 files

---

## 🟡 HIGH (Phải fix trước merge)

### SG-6: Integration Test Coverage

Test below ở mức integration (không mock DB):

- [ ] `tradeRepository.updateExit()`: Gate score propagation test
- [ ] `reconcileWorkerV3.recoverPosition()`: Gate score recovery test
- [ ] `entryWorker.processPrediction()`: Full entry → trade flow test
- [ ] `tradeHistorySyncV3`: External trade sync test
- [ ] `exitManagerV3`: Exit flow với gate score-based thresholds

### SG-7: Unit Test Coverage

- [ ] New function/class: ≥ 60% statement coverage
- [ ] State machine transitions: 100% coverage (tất cả valid + invalid)
- [ ] Error handling paths: 100% coverage
- [ ] NULL/undefined edge cases: Tested

### SG-8: TypeScript Safety

- [ ] `npx tsc --noEmit` → 0 errors
- [ ] Không có `any` type (dùng `unknown` nếu cần)
- [ ] Mọi function có return type explicit
- [ ] Không có `as` assertion không cần thiết
- [ ] `strictNullChecks` enabled

### SG-9: Dead Code Prevention

- [ ] Không tạo file mới mà không import từ production code
- [ ] File cũ bị thay thế: Đã xóa (KHÔNG giữ lại "để tham khảo")
- [ ] Barrel exports (index.ts): Đã update nếu xóa file
- [ ] Test file cho code đã xóa: Đã xóa hoặc migrate

### SG-10: Transaction Safety

- [ ] Multi-table operations trong transaction (Drizzle `db.transaction()`)
- [ ] Có rollback/compensation logic khi fail
- [ ] Không mixed Drizzle raw query + ORM trong cùng transaction

---

## 🟢 MEDIUM (Improve quality)

### SG-11: Logging Standards

- [ ] Log level đúng: error/warn/info/debug per Section 5.1
- [ ] Structured log format với context: userId, exchange, symbol, cycleNumber
- [ ] Không log API keys, JWT, PII, secrets
- [ ] Log trade decisions với đủ context để debug (gate_score, edge, reason)

### SG-12: Error Handling

- [ ] Expected failures → Result pattern (không throw)
- [ ] Unexpected errors → throw custom error class
- [ ] Retry strategy đúng category (Section 2.2)
- [ ] Error context có đủ info để debug (symbol, userId, cycleNumber)

### SG-13: Performance

- [ ] Không N+1 queries (dùng batch query hoặc JOIN)
- [ ] Không `SELECT *` — chỉ SELECT columns cần
- [ ] Heavy operations trong background (không block main loop)
- [ ] Cache pattern đúng cho frequently-read data

### SG-14: Configuration

- [ ] Magic numbers extracted ra config (YAML, không hardcode)
- [ ] Config hot-reload aware (không cache config forever)
- [ ] Default values an toàn cho production

---

## 🔵 LOW (Nice to have)

### SG-15: Documentation

- [ ] Public API/method có JSDoc comment
- [ ] Complex logic có explanation (why, không phải what)
- [ ] ADR cho architectural decisions quan trọng

### SG-16: Refactoring

- [ ] Extracted module có interface rõ ràng
- [ ] Thin orchestrator pattern: worker gọi domain interface, không chứa business logic
- [ ] File size: < 500 lines cho domain, < 1000 lines cho worker

---

## Lisa's Review Output Format

```markdown
## 🔍 Lisa Code Review: <PR/branch name>

| Metric | Value |
|--------|-------|
| Files changed | X |
| Issues found | X |
| Severity | 🔴 X, 🟡 X, 🟢 X |
| Test coverage | X% |

## 🔴 Critical Issues (Block merge)

### [SG-XX] <Issue title>
- **File**: `src/...`
- **Severity**: 🔴
- **Issue**: <mô tả>
- **Fix**: <code example>

## 🟡 High Priority (Fix before merge)
...

## 🟢 Medium (Improve quality)
...

## ✅ Highlights
- <Điểm tốt>
```

---

## Quick Reference

| Cần check... | Section |
|-------------|---------|
| Data propagation | SG-1 |
| Schema change audit | SG-2 |
| Defense layers | SG-3 |
| NULL safety | SG-4 |
| Graphify first | SG-5 |
| Integration tests | SG-6 |
| Unit tests | SG-7 |
| TypeScript | SG-8 |
| Dead code | SG-9 |
| Transaction safety | SG-10 |
| Logging | SG-11 |
| Error handling | SG-12 |
| Performance | SG-13 |
| Configuration | SG-14 |
| Documentation | SG-15 |
| Refactoring | SG-16 |