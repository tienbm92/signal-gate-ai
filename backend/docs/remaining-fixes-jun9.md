# Plan: 3 Remaining Fixes — Balance Snapshot, Fee Backfill, Source Recovery

> Created: 2026-06-09 | Owner: Lisa | Priority: P0

## Status: Issue 1 ✅ DONE | Issue 2 ✅ DONE | Issue 3 ✅ DONE

---

## Issue 1: Balance Snapshot System — 0 Rows in DB

**Root cause:** `dist/controller.js` line 1610 calls `this.recordBalanceSnapshot(...)` nhưng method này **không được định nghĩa** ở đâu cả. Code đã từng được patch trực tiếp vào compiled JS nhưng phần method definition bị thiếu hoặc bị overwrite khi recompile. Table `balance_snapshots` đã tồn tại trong DB với schema đầy đủ.

### Prerequisites — Đọc docs

- [ ] `docs/balance-snapshot-workflow.md` — balance snapshot workflow doc
- [ ] `docs/daily-pnl-calculation.md` — daily PnL calculation algorithm
- [ ] `src/db/migrations/0000_init.sql` lines 291-540 — schema `balance_snapshots` table
- [ ] `src/config/dynamicPerformanceAdjuster.ts` lines 145-175 — code đọc balance_snapshots để tính dailyPnl
- [ ] `dist/controller.js` lines 1600-1650 — nơi gọi `recordBalanceSnapshot()`
- [ ] `dist/controller.js` lines 2340-2360 — SQL INSERT trong method definition (nếu còn)

### Step 1: Determine approach (15 min)

**Option A — Patch dist/controller.js (quick fix):**
- Thêm method definition `recordBalanceSnapshot()` trực tiếp vào compiled JS
- Pros: Nhanh, không cần compile
- Cons: Dễ bị overwrite khi recompile, khó maintain

**Option B — Add to source + recompile (proper fix):**
- Tạo file `src/workers/balanceSnapshotWorker.ts` — standalone worker chạy mỗi cycle
- Hoặc inject method vào class đúng chỗ trong source
- Recompile và deploy
- Pros: Đúng cách, bền vững
- Cons: Cần tìm đúng source file để thêm

**Decision:** Làm Option B — tạo standalone worker, vì controller.ts source bị mất, không thể patch vào class đó được.

### Step 2: Create balance snapshot worker (30 min)

- [ ] Create `src/workers/balanceSnapshotWorker.ts`
  - Query `exchange_balances` lấy balance hiện tại
  - INSERT vào `balance_snapshots` với correct columns
  - Called từ main cycle loop
- [ ] Wire vào cycle: tìm nơi trong source gọi balance check, thêm call vào worker
- [ ] Compile: `npm run compile`
- [ ] Verify: check dist output có code mới

### Step 3: Deploy & verify (10 min)

- [ ] Backup dist: `cp dist/controller.js dist/controller.js.bak.$(date +%Y%m%d)`
- [ ] `pm2 restart signal-gate`
- [ ] Wait 1 cycle (15 min) hoặc trigger manual
- [ ] Verify: `SELECT COUNT(*) FROM balance_snapshots;` → phải > 0
- [ ] Check logs: `pm2 logs signal-gate --lines 20 --nostream | grep -i snapshot`

---

## Issue 2: Backfill 327 Trades Missing Fees

**Root cause:** 327 trades vẫn có `entry_fee_usdt = 0 AND exit_fee_usdt = 0`. 1,194 trades đã có fees (từ migration trước). Cần backfill nốt 327 còn lại.

### Prerequisites — Đọc docs

- [ ] `docs/daily-pnl-fee-fix-plan.md` — previous fee fix plan and formula
- [ ] `src/db/migrations/0000_init.sql` — trades table schema, fee columns
- [ ] `src/db/repositories/tradeRepository.ts` — cách fee được tính và lưu

### Step 1: Analyze which 327 trades are missing (10 min)

- [ ] Query: `SELECT id, symbol, size, entry_price, exit_price, created_at FROM trades WHERE entry_fee_usdt = 0 AND exit_fee_usdt = 0 LIMIT 10;`
- [ ] Check pattern: có phải trades cũ nhất không? trades từ period nào?
- [ ] Determine formula: dùng lại `size × price × leverage × 0.04%` (Binance taker rate) như lần trước

### Step 2: Write and apply backfill SQL (15 min)

- [ ] Write SQL migration:
  ```sql
  UPDATE trades SET
    entry_fee_usdt = COALESCE(entry_fee_usdt, 0) + 
      CASE WHEN entry_fee_usdt = 0 THEN ABS(size * entry_price * leverage * 0.0004) ELSE 0 END,
    exit_fee_usdt = COALESCE(exit_fee_usdt, 0) + 
      CASE WHEN exit_fee_usdt = 0 AND exit_price IS NOT NULL THEN ABS(size * exit_price * leverage * 0.0004) ELSE 0 END,
    total_fees_usdt = COALESCE(total_fees_usdt, 0) +
      CASE WHEN entry_fee_usdt = 0 THEN ABS(size * entry_price * leverage * 0.0004) ELSE 0 END +
      CASE WHEN exit_fee_usdt = 0 AND exit_price IS NOT NULL THEN ABS(size * exit_price * leverage * 0.0004) ELSE 0 END,
    net_pnl_usdt = pnl_usdt - 
      (COALESCE(total_fees_usdt, 0) +
       CASE WHEN entry_fee_usdt = 0 THEN ABS(size * entry_price * leverage * 0.0004) ELSE 0 END +
       CASE WHEN exit_fee_usdt = 0 AND exit_price IS NOT NULL THEN ABS(size * exit_price * leverage * 0.0004) ELSE 0 END)
  WHERE entry_fee_usdt = 0 AND exit_fee_usdt = 0;
  ```
- [ ] Dry run first: `SELECT COUNT(*) ...` để confirm đúng 327 rows
- [ ] Wrap in transaction: `BEGIN; ... UPDATE ...; COMMIT;`
- [ ] Verify: `SELECT COUNT(*) FROM trades WHERE entry_fee_usdt = 0 AND exit_fee_usdt = 0;` → phải = 0

### Step 3: Verify net PnL accuracy (10 min)

- [ ] Compare before/after: `SELECT COALESCE(SUM(net_pnl_usdt),0) FROM trades;`
- [ ] Check for negative anomalies: trades với net_pnl_usdt quá negative so với pnl_usdt
- [ ] Update memory: ghi lại kết quả backfill

---

## Issue 3: controller.ts Source File Missing

**Root cause:** `dist/controller.js` tồn tại (159KB) nhưng `src/controller.ts` **không tồn tại** trong source tree. Có thể:
- File bị xóa nhầm
- Code đã được refactor thành nhiều file nhỏ (domains/, workers/, execution/, etc.)
- dist/controller.js là bundled output từ build tool

### Prerequisites — Đọc docs

- [ ] `docs/enhanced-exit-system-plan.md` — architecture reference
- [ ] `docs/fix-plan.md` — recent fix plan reference
- [ ] `package.json` scripts — check build process (tsc vs bundler)
- [ ] `tsconfig.json` — check compilation settings
- [ ] `src/index.ts` hoặc `src/indexV3.ts` — entry point, xem import structure
- [ ] `src/server.ts` — xem controller được tạo/import từ đâu

### Step 1: Investigate (20 min)

- [ ] Check tsconfig.json: `cat tsconfig.json | grep -E "outDir|rootDir|files"`
- [ ] Check if dist/controller.js maps to any src file: `grep -l "class.*Controller" src/**/*.ts 2>/dev/null`
- [ ] Check if it's a bundle: `head -5 dist/controller.js` — nếu có webpack/bundle header thì là bundled
- [ ] Map dist/controller.js methods to source files:
  - `handlePerformance` → `src/config/dynamicPerformanceAdjuster.ts` ✅
  - `runCycle` → có thể trong `src/workers/` hoặc `src/`
  - PreFlight, Scanner, Executor → `src/execution/`, `src/position/`

### Step 2: Assessment & Decision (10 min)

**Scenario A — Code đã được refactor thành nhiều files:**
- dist/controller.js là legacy, không cần src/controller.ts nữa
- Source đã được split: entry→domains/entry/, exit→domains/exit/, etc.
- Action: **KHÔNG cần recovery**, document architecture mới

**Scenario B — File bị mất thật:**
- Cần reconstruct từ dist/controller.js (decompile) hoặc git history
- Action: Check git log cho file này

**Scenario C — Controller code nằm trong file khác:**
- Có thể rename hoặc move sang file khác
- Action: Find where the controller class is defined now

### Step 3: Execute based on assessment

- [x] **Result (A):** Code đã được refactor thành nhiều files trong V2→V3 migration
  - Commit `1b7b864` (2026-05-03) — "hoàn tất V2 → V3 migration — xóa legacy files"
  - `dist/controller.js` là dead V2 code, không được import bởi bất kỳ file nào
  - V3 system chạy qua `bootstrapV3.ts` → workers: EntryWorker, ScannerWorkerV3, PositionWorkerV3, ReconcileWorkerV3
  - **Action:** KHÔNG cần recovery. Có thể xóa `dist/controller.js` (deferred)

---

## Summary

| # | Issue | Estimate | Priority | Approach |
|---|-------|----------|----------|----------|
| 1 | Balance snapshot (0 rows) | ~55 min | P0 | Tạo standalone worker, deploy |
| 2 | Backfill 327 trades fees | ~35 min | P0 | SQL migration, verify |
| 3 | controller.ts missing | ~30 min | P1 | Investigate → decide |

**Total estimate:** ~2 hours

**Execution order:** Issue 1 → Issue 2 → Issue 3
