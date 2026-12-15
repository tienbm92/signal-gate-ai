# SG-Monitor Winrate Improvement Plan

> Created: 2026-05-15 | Updated: 2026-05-17
> Context: 24h analysis — 128 trades, 44.5% WR, +$2.59 net → 48h analysis — 99 trades, 35.4% WR, -$4.33 net
> Root cause: Emergency SL kills positions too early, evidence weights không phân biệt trade tốt/tệ
> **Phase 2 plan:** [`plans/winrate-improvement-phase2.md`](plans/winrate-improvement-phase2.md) — Score system overhaul + SL protection

## Data Summary (2026-05-14 to 2026-05-15)

| Metric | Value |
|--------|-------|
| Total trades (24h) | 128 |
| Winrate | 44.5% (57W / 71L) |
| Net PnL | +$2.59 |
| Avg net/trade | $0.02 |

**Critical findings:**
- EMERGENCY_SL_GUARD: 31 trades, 6.5% WR, avg -$0.19 → biggest loss driver
- Duration ≤3min: 34 trades, 21% WR → positions killed too early
- Duration 10min+: 57 trades, 60% WR, +$7.72 → longer = better
- Bad symbols: AIGENSYNUSDT (17t, 24% WR), AINUSDT (16t, 31% WR), BTCUSDT SHORT (7t, 29% WR)
- Bad hours: 21h (13% WR), 23h (33% WR) vs 12-14h (62-71% WR)

---

## PHASE 1 — Immediate Fixes (deploy ASAP)

### [x] P1-1: Emergency threshold dynamic theo gate score
- **Files:** `backend/src/execution/slGuardianV3.ts`
- **Current:** Hardcode theo leverage: 5x→-8%, 4x→-10%, 3x→-10%, <3x→-15%
- **Target:** Dynamic theo score (lưu gate_score vào position/trade để SLGuardian đọc):
  - Score 75+ → -12% (cho position breathe)
  - Score 60-74 → -8%
  - Score 40-59 → -6%
  - Score <40 → -4% (cut nhanh, score thấp không đáng tin)
- **Test:** Verify threshold calc với sample scores, check DB query for gate_score
- **Status:** ✅ Done — code written, tsc compiles clean, awaiting deploy

### [ ] P1-2: Entry min_score 35 → 50
- **Files:** `backend/src/domains/entry/config.ts`
- **Current:** `min_score: 35` — quá thấp, trade score 36-46 lọt qua dễ
- **Target:** `min_score: 50`
- **Test:** Verify tier1Technical check rejects scores <50

### [x] P1-3: Minimum position age trước emergency close
- **Files:** `backend/src/execution/slGuardianV3.ts`
- **Current:** Không có grace period — position 1 phút tuổi bị close được
- **Target:** Grace period 5 phút — skip emergency close nếu position age < 5 min
- **Test:** Check position createdAt vs current time before emergency threshold check
- **Status:** ✅ Done — combined with P1-1, 5min grace period added to emergency check

### [x] P1-4: Dynamic cooldown per symbol
- **Files:** New: `backend/src/domains/entry/symbolCooldown.ts`, integrate vào entry worker
- **Logic:**
  - Thua ≥3 lần liên tiếp trong 2h → cooldown 1-2h cho symbol đó
  - Winrate <30% trong 24h → tăng +15 min_score cho symbol đó
  - Tự động reset khi performance cải thiện
  - KHÔNG blacklist vĩnh viễn — market regime thay đổi
- **Storage:** In-memory Map hoặc Redis (nếu có), persist qua restart nếu có thể
- **Test:** Verify cooldown map updates on trade close, entry worker respects cooldown
- **Status:** ✅ Done — SymbolCooldownRegistry enhanced with lossStreak, recordLoss, get24hWinRate, getMinScoreAdjustment. PositionWorkerV3 calls recordLoss on negative pnl exit. EntryWorker Tier1 applies score boost for low winrate symbols.

### [x] P1-5: Giảm entry frequency khung 21h-23h
- **Files:** `backend/src/domains/entry/config.ts` hoặc entry worker
- **Target:** 
  - 21h-23h: min_score +20 (tức 70 thay vì 50)
  - Hoặc giảm max positions allowed trong khung này
  - Configurable qua file
- **Test:** Verify time-based score adjustment works correctly
- **Status:** ✅ Done — getTimeBasedScoreAdjustment() returns +10 for 21h-23h VN time. Applied in runTier1CodeFilter alongside symbol winrate boost.

---

## PHASE 2 — Optimization (sau khi Phase 1 ổn định 2-3 cycles)

### [ ] P2-1: SL distance theo ATR per symbol
- **Files:** `backend/src/execution/slGuardianV3.ts`, `backend/src/utils/helpers.ts` (đã có `calculateSlDistanceFromAtr`)
- **Current:** `DEFAULT_SL_DISTANCE_PCT = 5` — cố định cho mọi symbol
- **Target:** ATR-based calculation per symbol
- **Test:** Verify ATR fetch + SL calculation for different symbols

### [ ] P2-2: Drawdown threshold dynamic theo score
- **Files:** Drawdown exit logic
- **Current:** Hardcode drawdown threshold
- **Target:** Score cao → tolerance rộng hơn, score thấp → cut nhanh hơn

### [ ] P2-3: Breakeven trigger linh hoạt
- **Files:** `backend/src/domains/position/breakeven.ts`, `slGuardianV3.ts`
- **Current:** PnL ≥2% + time ≥30min (hardcode)
- **Target:** Score cao → PnL ≥1.5% + 20min (breakeven sớm hơn)

---

## PHASE 3 — Refactor dài hạn

### [ ] P3-1: Config system hóa — move tất cả hardcode values ra config file
### [ ] P3-2: Backtest framework — test threshold mới trên historical data
### [ ] P3-3: Market regime detection — adjust thresholds theo trend/choppy/volatile

---

## Execution Log

| Date | Task | Status | Notes |
|------|------|--------|-------|
| 2026-05-15 | Data analysis | ✅ Done | 128 trades, 44.5% WR, identified root causes |
| 2026-05-15 | Plan creation | ✅ Done | This file |
| 2026-05-15 | P1-1: Emergency threshold dynamic | ✅ Done | slGuardianV3.ts — getEmergencyThreshold() method, compiles clean |
| 2026-05-15 | P1-3: Min position age (5min) | ✅ Done | Combined with P1-1 in same file |
| 2026-05-15 | P1-2: Entry min_score 35→50 | ✅ Done | config.ts + presets.ts (conservative=60, balanced=50, aggressive=40), tests updated |
| 2026-05-15 | P1-4: Dynamic cooldown per symbol | ✅ Done | symbolCooldown.ts: lossStreak, recordLoss, get24hWinRate, getMinScoreAdjustment. positionWorkerV3 records loss on exit. |
| 2026-05-15 | P1-5: Time-based score adjustment (21h-23h) | ✅ Done | entryWorker: getTimeBasedScoreAdjustment +10 for risky hours, applied in runTier1CodeFilter |
