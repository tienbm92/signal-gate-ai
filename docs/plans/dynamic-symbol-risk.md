# Dynamic Symbol Risk — Replace Hard Blacklist

> **Created:** 2026-05-24
> **Author:** @lisa
> **Status:** ✅ DONE — Deployed 2026-05-24
> **Replaces:** Phase 0 Symbol Blacklist (hard filter)
> **Feedback:** Jonathan (2026-05-23) — "Tại sao cần blacklist? Tại sao cần unlock? Điều này là cơ hội và xác suất."

---

## Problem Statement

Blacklist hiện tại loại vĩnh viễn 5 symbols (BSB, PLAY, EDEN, CGPT, UBU):
- → Không thể phát sinh trade → không có data để review
- → Không bao giờ biết khi nào nên unlock → deadlock
- → Logic conflict: blacklist rồi làm sao review?

**Root cause:** Không phải symbol tệ — mà là **thời điểm entry sai** (night WR 17.6% vs morning 57.1%).

---

## Solution: Dynamic Risk Multiplier per Symbol

Thay vì "in or out", mỗi symbol có **risk tier** dựa trên performance thực tế:

| Tier | Criteria | Multiplier | Action |
|------|----------|-----------|--------|
| **HIGH** | WR>50%, PnL>0 | 1.0x | Normal size |
| **MID** | WR 35-50% OR PnL≈0 | 0.5x | Half size |
| **LOW** | WR<35%, PnL<0 | 0.1x | Micro position (collect data) |
| **FREEZE** | WR<20%, PnL<0, ≥10 losses | 0x | No entry (chỉ cực tệ) |

**Auto-unlock:** FREEZE tự động chuyển về LOW sau `reviewCooldownDays` (7 days), cho phép thu thập data mới.

---

## Phase 1: Symbol Risk Engine — Core Logic

### Task 1.1: Write Unit Tests (RED)

**Prerequisites — Đọc docs liên quan:**
- [x] `docs/plans/wr-improvement-phase3-research.md` — Section 1.2 (symbol performance data)
- [x] `backend/src/dataFilter/__tests__/symbolBlacklist.test.ts` — existing test patterns

**Result:** ✅ 10 test cases written → all FAIL (RED confirmed)

### Task 1.2: Write Implementation Code (GREEN)

**Prerequisites — Đọc docs liên quan:**
- [x] Task 1.1 completion — tests đã viết và confirm fail
- [x] `backend/src/config/score-config.json` — structure hiện tại
- [x] `backend/src/config/scoreConfigLoader.ts` — config load mechanism

**Files created:**
- `backend/src/dataFilter/symbolRiskEngine.ts` — classify, adjustSize, shouldSkipEntry

**Result:** ✅ 29/29 tests pass (GREEN confirmed)

### Task 1.3: TypeScript Compile

**Result:** ✅ `npx tsc --noEmit` → 0 errors

### Commit: `08f64ef` feat: Phase 1 — Symbol Risk Engine core logic (TDD RED→GREEN)

---

## Phase 2: Integration — Scanner + Entry Worker

### Task 2.1: SymbolRiskService + Tests

**Prerequisites — Đọc docs liên quan:**
- [x] Phase 1 completion
- [x] `backend/src/dataFilter/symbolRiskEngine.ts` — interfaces

**Files created:**
- `backend/src/dataFilter/symbolRiskService.ts` — computeSymbolPerformance, classifyAllSymbols, filterFreezeSymbols
- `backend/src/dataFilter/__tests__/symbolRiskService.test.ts` — 12 tests

**Result:** ✅ 12/12 tests pass

### Task 2.2: Scanner Integration

**Prerequisites — Đọc docs liên quan:**
- [x] `backend/src/workers/scannerWorkerV3.ts` — scanMarket method
- [x] `backend/src/dataFilter/symbolBlacklist.ts` — current filter logic (to replace)
- [x] `backend/src/db/repositories/tradeRepository.ts` — trade history access

**Change:** Replaced `filterBlacklist()` with `computeSymbolPerformance` + `filterFreezeSymbols`. Scanner now fetches closed trades (30d), classifies symbols, removes FREEZE from scan list.

### Task 2.3: Entry Worker Integration

**Prerequisites — Đọc docs liên quan:**
- [x] `backend/src/workers/entryWorker.ts` — calculatePositionSize method
- [x] `backend/src/config/positionSizer.ts` — position size calculation
- [x] `backend/src/dataFilter/symbolRiskService.ts` — getMultiplierForSymbol

**Change:** Added `updateRiskMap()` (15min TTL) + `getRiskMultiplier()` to EntryWorker. Position size multiplied by risk tier.

**Result:** ✅ Working in production — AGTUSDT down-tiered HIGH→MID→LOW, size reduced from 5.76% → 0.44%

### Commits:
- `f61e616` feat: Phase 1+2 — Dynamic Symbol Risk Engine + Scanner Integration (TDD)
- `87612ee` feat: Phase 2.2 — Entry Worker risk multiplier integration

---

## Phase 3: Config Migration + Docs Update

### Task 3.1: Docs Update

**Prerequisites — Đọc docs liên quan:**
- [x] `docs/index.md` — Known Issues section
- [x] `docs/index.md` — V3 Migration status table
- [x] `docs/index.md` — Section 10 Design Discussion Notes

**Result:** ✅ docs/index.md updated — Known Issues: Blacklist → RESOLVED

### Commit: `401be1d` docs: update index.md — Dynamic Symbol Risk Engine resolved

---

## Plan-Level Checklist

**Code Quality:**
- [x] TypeScript strict: naming conventions, error handling, no `any`
- [x] No duplicate logic — reused symbolRiskEngine in both scanner and entry worker
- [x] Thread safety: risk map cached with TTL, no race conditions

**Tests:**
- [x] Unit tests written (RED → GREEN)
- [x] All tests pass: 41/41 (29 engine + 12 service)
- [x] Edge cases covered: no data, FREEZE cooldown, configurable thresholds, floor clamping

**Build:**
- [x] TypeScript compile: `npx tsc --noEmit` → 0 errors
- [x] Full build: `npm run compile` → 306 files, 0 errors

**Code Review:**
- [x] Manual review complete
- [x] No config regressions
- [x] Rollback plan: set `symbolRisk.enabled: false` → fallback to blacklist

**Deploy Verification:**
- [x] Backend restart clean (PID 8552)
- [x] Health check: OK
- [x] Log check: SymbolRisk engine active — AGTUSDT down-tiered correctly, VVVUSDT classified HIGH
- [x] Production verification: 9 trades entered with correct risk multipliers

---

## Deployment Order

| Step | Phase | Risk | Rollback |
|------|-------|------|----------|
| 1 | Phase 1: Core engine | LOW | Remove files, revert |
| 2 | Phase 2.1: Scanner | LOW | Restore filterBlacklist |
| 3 | Phase 2.2: Entry worker | LOW | Remove risk multiplier |
| 4 | Phase 3: Docs | NONE | N/A |

---

## Success Criteria

| Metric | Current | Target | Actual |
|--------|---------|--------|--------|
| Symbols permanently blocked | 5 | 0 | 0 (only FREEZE with auto-unlock) |
| Unit tests | 0 | 41/41 | ✅ 41/41 |
| Risk engine active in prod | No | Yes | ✅ Active since 14:38 |
| Tier classification working | No | Yes | ✅ 202 symbols classified |
| Plan checklist | 0/19 | 19/19 | ✅ 19/19 complete |

---

## Related Docs

| Doc | Purpose |
|-----|---------|
| `docs/plans/wr-improvement-phase3-research.md` | Original research data |
| `docs/index.md` §10 | Design discussion notes |
| `backend/src/dataFilter/symbolRiskEngine.ts` | Core engine code |
| `backend/src/dataFilter/symbolRiskService.ts` | Scanner/entry bridge |
| `backend/src/workers/scannerWorkerV3.ts` | Scanner integration |
| `backend/src/workers/entryWorker.ts` | Entry worker integration |
