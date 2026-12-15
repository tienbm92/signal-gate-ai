# Phase 12 — Balance Growth Optimization

> **Goal:** Turn Signal Gate from a slow-bleed system into a consistent balance growth engine.
> **Date created:** 2026-06-02
> **Status:** Planned → In Progress
> **Current balance:** ~70 USDT
> **Target:** +2-5 USDT/day net growth

---

## 📊 Root Cause Analysis (Data-Driven)

### The Core Problem

| Metric | External Trades | Auto Trades |
|--------|----------------|-------------|
| Count | 299 | 1,256 |
| Total PnL | **+106.91** ✅ | **-68.19** ❌ |
| Avg Win | **$3.60** | $0.23 |
| Avg Loss | -$2.43 | -$0.42 |
| Win Rate | 43.8% | 45.9% |
| Risk/Reward | **1.48** ✅ | **0.55** ❌ |

**Finding:** Win rates are nearly identical (~45%). The ROOT CAUSE is avg win: auto system cuts winners at $0.23 while external holds at $3.60 — **15.6x difference**.

### Exit Reason PnL Breakdown (Top Losers)

| Exit Reason | Count | Total PnL | Avg PnL |
|-------------|-------|-----------|---------|
| STOP_LOSS | 51 | **-65.28** | -1.28 |
| EMERGENCY_SL_GUARD | 72 | **-26.58** | -0.37 |
| emergency_override (bypass age guard) | ~21 | ~-20 | -0.95 |
| STALE_FORCE_CLOSED | 48 | -3.98 | -0.08 |
| EARLY_EXIT: EDGE_EROSION | ~40 | +5.00 | +0.13 |
| DRAWDOWN_EXIT | ~60 | +3.00 | +0.05 |

**STOP_LOSS alone: -65.28 USDT = 93% of total system loss.** Each SL (-$1.28 avg) destroys ~5.6 auto wins ($0.23 avg).

### Worst Symbols (Total PnL < -5 USDT)

| Symbol | Trades | Total PnL | Win Rate | Root Cause |
|--------|--------|-----------|----------|------------|
| SKYAIUSDT | 19 | **-55.52** | 47% | Huge avg loss (-$5.89) from 1-2 bad trades |
| DUSDT | 2 | **-52.26** | 0% | 2 catastrophic losses (-$26.13 each) |
| XLMUSDT | 20 | **-22.99** | 65% | High WR but avg loss (-$4.72) >> avg win (+$0.05) |
| 1000PEPEUSDT | 5 | **-21.88** | 0% | All losses (-$4.38 avg) |
| 1000LUNCUSDT | 10 | **-18.90** | 40% | avg loss (-$8.56) >> avg win (+$8.12) |
| PLAYUSDT | 39 | **-32.47** | 36% | High trade count, consistent bleed |
| DRIFTUSDT | 7 | **-14.60** | 0% | All losses (-$2.43 avg) |
| ESPORTSUSDT | 36 | **-12.27** | 61% | avg loss (-$1.38) >> avg win (+$0.32) |
| PRLUSDT | 4 | **-11.88** | 0% | All losses (-$2.97 avg) |
| EDENUSDT | 19 | **-10.23** | 37% | Consistent bleed |

**Total from these 10 symbols: -240+ USDT**

### Best Symbols (Total PnL > +5 USDT)

| Symbol | Trades | Total PnL | Win Rate |
|--------|--------|-----------|----------|
| TONUSDT | 17 | +64.67 | 53% |
| BSBUSDT | 37 | +46.24 | 35% |
| NOTUSDT | 5 | +51.92 | 80% |
| ZEREBROUSDT | 3 | +48.52 | 67% |
| ONDOUSDT | 20 | +20.45 | 55% |
| FILUSDT | 27 | +15.39 | 26% |

### Daily PnL History (Last 14 Days)

| Date | Trades | Daily PnL | Win Rate |
|------|--------|-----------|----------|
| 2026-06-02 | 30 | +0.14 | 70% |
| 2026-06-01 | 94 | -2.10 | 53% |
| 2026-05-31 | 47 | +0.50 | 57% |
| 2026-05-30 | 95 | +0.88 | 48% |
| 2026-05-29 | 33 | -0.98 | 30% |
| 2026-05-28 | 31 | **-30.99** | 68% |
| 2026-05-27 | 23 | -13.09 | 39% |
| 2026-05-26 | 48 | -11.44 | 40% |
| 2026-05-25 | 57 | -1.78 | 60% |
| 2026-05-24 | 95 | -6.53 | 37% |
| 2026-05-23 | 96 | +4.91 | 57% |
| 2026-05-22 | 180 | -1.65 | 51% |
| 2026-05-21 | 124 | -19.06 | 31% |
| 2026-05-20 | 49 | -10.74 | 35% |

**14-day total: ~-71 USDT loss.** Only 4 out of 14 days profitable.

---

## 🎯 Tasks by Priority

### 🧪 UNIT TEST REQUIREMENTS (Mandatory)

**Every task that changes logic MUST have unit tests.** Config-only changes need validation tests. New code needs full test coverage.

**Test runner:** vitest (see existing: `backend/src/**/__tests__/*.test.ts`)
**Pattern:** Mock DB/exchange, test pure functions, assert expected outputs.
**Quality gate:** `npm run test` → all pass before deploy.

---

### P0: STOP BLEEDING (Do NOW — highest impact, lowest risk)

#### Task 12.0.1: Blacklist Worst Symbols
**Priority:** P0 | **Effort:** 15 min | **Risk:** Low (defensive only)
**File:** `config/score-config.json` → `symbolFilter.blacklist`

**Action:** Add to existing blacklist (already has BSBUSDT, PLAYUSDT, EDENUSDT, CGPTUSDT, UBUSDT):
```
SKYAIUSDT     (-55.52 USDT)
DUSDT         (-52.26 USDT)
XLMUSDT       (-22.99 USDT)
1000PEPEUSDT  (-21.88 USDT)
1000LUNCUSDT  (-18.90 USDT)
DRIFTUSDT     (-14.60 USDT)
ESPORTSUSDT   (-12.27 USDT)
PRLUSDT       (-11.88 USDT)
```

**Unit tests:**
- [ ] Config validation test: verify JSON parse + Zod schema validates with new blacklist
- [ ] Symbol filter test: create test with mock scanner, verify blacklisted symbols rejected
  - File: `backend/src/domains/signal/__tests__/symbolFilter.test.ts`
  - Test cases: blacklisted symbol → reject, whitelisted symbol → pass, existing blacklist preserved

**Checklist:**
- [ ] Update `config/score-config.json` → `symbolFilter.blacklist`
- [ ] Verify existing blacklist entries preserved
- [ ] Run unit tests → all pass
- [ ] `pm2 restart signal-gate`
- [ ] Monitor logs for blacklist enforcement
- [ ] Verify scanner rejects blacklisted symbols
- [ ] Update docs (see Task 12.0.9)

---

#### Task 12.0.2: Tighten Stop Loss Limits
**Priority:** P0 | **Effort:** 10 min | **Risk:** Low (reduces risk per trade)
**File:** `config/score-config.json` → `dynamicAdjustments.exitThresholds`

**Current config (too wide):**
```json
"high": { "emergencySlPct": -15, "drawdownExitPct": 8 },
"mid":  { "emergencySlPct": -12, "drawdownExitPct": 5 },
"low":  { "emergencySlPct": -8,  "drawdownExitPct": 3 }
```

**New config (tighter — protects against catastrophic SL):**
```json
"high": { "emergencySlPct": -10, "drawdownExitPct": 5 },
"mid":  { "emergencySlPct": -8,  "drawdownExitPct": 4 },
"low":  { "emergencySlPct": -5,  "drawdownExitPct": 3 }
```

**Expected impact:** Reduce avg STOP_LOSS loss from -1.28 → ~-0.60 USDT (53% reduction)

**Unit tests:**
- [ ] ExitThresholdResolver test update: verify new threshold values returned correctly
  - File: `backend/src/config/__tests__/exitThresholdResolver.test.ts` (update existing)
  - Test cases: high score → emergencySlPct=-10, drawdownExitPct=5; mid → -8/4; low → -5/3
  - Test boundary scores: 70→high, 69→mid, 50→mid, 49→low
- [ ] Edge case test: verify drawdownExitPct < emergencySlPct (sanity check)

**Checklist:**
- [ ] Update `config/score-config.json` → `exitThresholds.high/mid/low`
- [ ] Update exitThresholdResolver tests for new values
- [ ] Run unit tests → all pass
- [ ] `pm2 restart signal-gate`
- [ ] Monitor next 10 SL events for reduced loss size
- [ ] Update docs (see Task 12.0.9)

---

#### Task 12.0.3: Reduce Position Size
**Priority:** P0 | **Effort:** 5 min | **Risk:** Low (less exposure per trade)
**File:** `config/score-config.json` → `dynamicAdjustments.positionSizing`

**Current config:**
```json
"basePct": 8.0,
"maxPctPerPosition": 20.0
```

**New config (conservative for $70 balance):**
```json
"basePct": 4.0,
"maxPctPerPosition": 10.0
```

**Expected impact:** Position size ~$2.80 instead of ~$5.60. Same % SL = half the dollar loss.

**Unit tests:**
- [ ] PositionSizer test update: verify new basePct produces correct sizes
  - File: `backend/src/config/__tests__/positionSizer.test.ts` (update existing or create)
  - Test cases: balance $70, score 8 → sizePct ~4%×scoreMultiplier; verify maxPct cap at 10%
  - Test cases: balance $40 (low tier) → 3% base; balance $1000 (high tier) → 10% base
  - Test: volatility adjustment (high ATR → size reduced)

**Checklist:**
- [ ] Update `config/score-config.json` → `positionSizing.basePct` and `maxPctPerPosition`
- [ ] Update positionSizer tests for new values
- [ ] Run unit tests → all pass
- [ ] `pm2 restart signal-gate`
- [ ] Monitor next 5 entries for position size reduction
- [ ] Update docs (see Task 12.0.9)

---

### P1: IMPROVE RISK/REWARD (Do today — structural fix)

#### Task 12.1.1: Enable Tiered Trailing Stop
**Priority:** P1 | **Effort:** 30 min | **Risk:** Medium (changes exit behavior)
**Files:** `config/score-config.json`, `backend/src/execution/slGuardianV3.ts`

**Current config:** `trailing.tiers: []` → **DISABLED**

**New config (enable tiered trailing):**
```json
"trailing": {
  "enabled": true,
  "minMoveIntervalMs": 120000,
  "tiers": [
    { "pnlThreshold": 1.0, "action": "breakeven" },
    { "pnlThreshold": 3.0, "distance": 1.5, "action": "trail" },
    { "pnlThreshold": 5.0, "distance": 1.0, "action": "trail" },
    { "pnlThreshold": 10.0, "distance": 0.5, "action": "trail" }
  ]
}
```

**Expected impact:** Transform losing trades into breakeven when they briefly go positive. This is the #1 lever to close the gap between external avg win ($3.60) and auto avg win ($0.23).

**Unit tests:**
- [ ] Trailing tier calculation test: verify correct tier selected for each PnL level
  - File: `backend/src/execution/__tests__/slGuardianV3-trailing.test.ts` (new or update)
  - Test cases: PnL +0.5% → no action; +1.0% → breakeven; +3.0% → trail 1.5%; +5% → trail 1%; +10% → trail 0.5%
  - Test: tier progression (move from tier 1→2→3 as PnL grows)
  - Test: minMoveIntervalMs respected (no SL moves within 2 min)
  - Test: breakeven action sets SL = entry price (no loss possible)
- [ ] Edge case test: PnL goes up then down → trailing SL follows, doesn't move backward

**Checklist:**
- [ ] Update `config/score-config.json` → `trailing.tiers`
- [ ] Review `slGuardianV3.ts` — verify trailing tier logic reads from config
- [ ] Write/update trailing stop unit tests → all pass
- [ ] `pm2 restart signal-gate`
- [ ] Monitor next 10 exits for trailing behavior
- [ ] Verify no "reduce_only_rejected" errors from trailing moves
- [ ] Update docs (see Task 12.0.9)

---

#### Task 12.1.2: Increase Score Threshold
**Priority:** P1 | **Effort:** 5 min | **Risk:** Low (fewer entries, higher quality)
**File:** `config/score-config.json` → `signal.minScore`

**Current:** `minScore: 7`
**New:** `minScore: 8`

**Expected impact:** ~40% fewer trades. Higher quality entries. Reduce noise trades.

**Unit tests:**
- [ ] Score gate test: verify minScore=8 rejects score 7, accepts score 8
  - File: `backend/src/domains/signal/__tests__/scoreGate.test.ts` (update existing)
  - Test: signal score 7 → rejected; score 8 → accepted; score 10 → accepted
  - Test: interaction with entryThresholds (mid score gets +5 boost)

**Checklist:**
- [ ] Update `config/score-config.json` → `signal.minScore`
- [ ] Update score gate tests
- [ ] Run unit tests → all pass
- [ ] `pm2 restart signal-gate`
- [ ] Monitor entry rejection rate (should increase)
- [ ] Update docs (see Task 12.0.9)

---

#### Task 12.1.3: Add Daily Trade Limit
**Priority:** P1 | **Effort:** 45 min | **Risk:** Low (defensive guard)
**Files:** `config/score-config.json`, `backend/src/config/dailyLossGuard.ts`, `backend/src/workers/entryWorker.ts` (or equivalent)

**New config section (add to `dynamicAdjustments`):**
```json
"dailyTradeLimit": {
  "enabled": true,
  "maxTradesPerDay": 30,
  "action": "pause_entries",
  "reason": "daily_trade_limit_reached"
}
```

**Unit tests:**
- [ ] DailyTradeGuard unit tests (new file):
  - File: `backend/src/config/__tests__/dailyTradeGuard.test.ts`
  - Test cases: trade count 29 → allow; 30 → pause; 31 → reject
  - Test: reset at midnight (new day → counter resets)
  - Test: config disabled → never blocks
  - Test: integration with entry worker — entry blocked when limit reached
  - Test: DB query returns correct count for today's trades

**Implementation needed:**
- [ ] Add config schema in `config/schemas/scoreConfig.ts`
- [ ] Create `backend/src/config/dailyTradeGuard.ts` (mirror of dailyLossGuard pattern)
- [ ] Write unit tests → all pass
- [ ] Wire into entry worker — check before each entry
- [ ] `pm2 restart signal-gate`
- [ ] Verify guard triggers at 30 trades/day

---

### P2: IMPROVE SYSTEM RELIABILITY (Do this week — fix bugs)

#### Task 12.2.1: Fix ReconcileWorkerV3 — Exchange API Inconsistency
**Priority:** P2 | **Effort:** 2 hours | **Risk:** Medium (touches position sync)
**File:** `backend/src/exchange/reconciliation.ts`

**Problem:** Exchange returns 0 positions but DB has 1 → force close happens incorrectly.

**Root cause:** Exchange API latency/timeout during position listing.

**Fix:**
- Add exponential backoff retry (3 attempts, 10s/30s/60s)
- Before force-close, verify with a second API call (get position by symbol)
- Add position cache layer — track positions in memory + DB + exchange
- If exchange says 0 but cache says 1, wait and retry instead of immediate force-close

**Unit tests:**
- [ ] Reconciliation retry test (new file):
  - File: `backend/src/exchange/__tests__/reconciliation-retry.test.ts`
  - Test cases: exchange returns 0 → retry 1 (10s) → retry 2 (30s) → retry 3 (60s) → give up
  - Test cases: exchange returns 0 → retry succeeds on 2nd attempt → no force-close
  - Test: position verification call before force-close (verify by symbol)
  - Test: position cache layer (Map) → tracks DB positions, compares with exchange
  - Test: cache says 1, exchange says 0 → wait, don't force-close immediately

**Checklist:**
- [ ] Read `backend/src/exchange/reconciliation.ts` fully
- [ ] Identify force-close decision point
- [ ] Add retry logic with exponential backoff
- [ ] Add position verification call before force-close
- [ ] Add position cache layer (in-memory Map)
- [ ] Write unit tests → all pass
- [ ] `pm2 restart signal-gate`
- [ ] Monitor for "EXCHANGE API INCONSISTENT" errors (should reduce to 0)
- [ ] Update docs (see Task 12.0.9)

---

#### Task 12.2.2: Fix reduce_only_rejected Errors
**Priority:** P2 | **Effort:** 2 hours | **Risk:** Medium (touches order execution)
**File:** `backend/src/execution/slGuardianV3.ts`, `backend/src/exchange/orderExecutor.ts`

**Problem:** Frequent `reduce_only_rejected` errors in PM2 logs → position state mismatch between DB and exchange.

**Root cause:** System tries to close a position that exchange already closed (or vice versa).

**Fix:**
- Before sending reduce_only order, query exchange for current position
- If exchange shows 0 position, mark as ALREADY_CLOSED and skip
- Add position reconciliation before every exit action
- Handle Binance's async order processing delays (add 2-3s wait after fill)

**Unit tests:**
- [ ] Reduce-only rejection test (new file):
  - File: `backend/src/execution/__tests__/slGuardianV3-reduceOnly.test.ts`
  - Test cases: position on exchange = 0 → skip reduce_only order, mark ALREADY_CLOSED
  - Test cases: position on exchange > 0 → proceed with reduce_only order
  - Test: position reconciliation before exit action
  - Test: async fill delay handling (2-3s wait after fill)
  - Test: mock exchange adapter returns 0 position → system handles gracefully

**Checklist:**
- [ ] Read `slGuardianV3.ts` fully — identify all reduce_only order paths
- [ ] Add position check before reduce_only orders
- [ ] Add "already closed" exit reason for clean tracking
- [ ] Handle async fill delays
- [ ] Write unit tests → all pass
- [ ] `pm2 restart signal-gate`
- [ ] Monitor PM2 logs for "reduce_only_rejected" (should reduce to 0)
- [ ] Update docs (see Task 12.0.9)

---

#### Task 12.2.3: Reduce STALE_FORCE_CLOSED Incidents
**Priority:** P2 | **Effort:** 30 min | **Risk:** Low (tuning config)
**File:** `config/score-config.json` → `exitThresholds`

**Current stale detection:** `staleTimeStopMin: 180` (3 hours) → too aggressive
**New:** `staleTimeStopMin: 360` (6 hours) + only force-close when at loss

**Changes:**
- high: `staleTimeStopMin: 360`
- mid: `staleTimeStopMin: 240`
- low: `staleTimeStopMin: 180` (keep as-is for low score)
- Add condition: only stale-close if PnL < 0 (don't close profitable positions)

**Unit tests:**
- [ ] StaleDetector test update:
  - File: `backend/src/domains/position/__tests__/staleDetector.test.ts` (update existing or create)
  - Test cases: position age 350 min, high score → NOT stale (360 min threshold)
  - Test cases: position age 370 min, high score → STALE
  - Test: PnL > 0 → NOT stale-close even if age exceeded
  - Test: PnL < 0, age exceeded → stale-close

**Checklist:**
- [ ] Update `config/score-config.json` → `staleTimeStopMin` for each tier
- [ ] Verify `staleDetector.ts` reads stale threshold from config
- [ ] Add PnL > 0 guard — don't stale-close profitable positions
- [ ] Write/update staleDetector tests → all pass
- [ ] `pm2 restart signal-gate`
- [ ] Monitor STALE_FORCE_CLOSED count (should reduce by ~50%)
- [ ] Update docs (see Task 12.0.9)

---

### P3: ENHANCE PROTECTION (Do this week — safety net)

#### Task 12.3.1: Tighten Daily Loss Guard
**Priority:** P3 | **Effort:** 5 min | **Risk:** Low (more conservative)
**File:** `config/score-config.json` → `dynamicAdjustments.dailyLossGuard`

**Current thresholds (too wide for $70 balance):**
```json
"thresholds": [
  { "pnlPct": -5.0, "action": "pause_entries" },
  { "pnlPct": -8.0, "action": "stop_trading" }
]
```

**New thresholds (protect small balance):**
```json
"thresholds": [
  { "pnlPct": -3.0, "action": "pause_entries", "reason": "daily_loss_warning" },
  { "pnlPct": -5.0, "action": "stop_trading", "reason": "daily_loss_critical" }
]
```

**Expected impact:** Prevent disaster days like 5/28 (-30.99 USDT = -42% balance).

**Unit tests:**
- [ ] DailyLossGuard test update: verify new thresholds trigger correctly
  - File: `backend/src/config/__tests__/dailyLossGuard.test.ts` (update existing)
  - Test cases: PnL -2.9% → OK; -3.0% → pause; -4.9% → pause; -5.0% → stop
  - Test: balance calculation (startBalance - currentBalance)
  - Test: fallback when no history today (use current balance - daily PnL)

**Checklist:**
- [ ] Update `config/score-config.json` → `dailyLossGuard.thresholds`
- [ ] Update dailyLossGuard tests for new thresholds
- [ ] Run unit tests → all pass
- [ ] `pm2 restart signal-gate`
- [ ] Test guard triggers at -3% (verify logs)
- [ ] Update docs (see Task 12.0.9)

---

#### Task 12.3.2: Add Emergency Balance Guard
**Priority:** P3 | **Effort:** 1 hour | **Risk:** Low (defensive)
**Files:** `config/score-config.json`, new file `backend/src/safety/balanceGuard.ts`

**Purpose:** Auto-stop all trading if balance drops below critical level.

**Config:**
```json
"balanceGuard": {
  "enabled": true,
  "criticalBalance": 50.0,
  "warningBalance": 60.0,
  "action": "stop_all_trading"
}
```

**Implementation:**
- Check balance before each entry
- If balance < critical → reject all entries, alert
- If balance < warning → pause entries, log warning
- Run balance check every 5 minutes via cron

**Unit tests:**
- [ ] BalanceGuard unit tests (new file):
  - File: `backend/src/safety/__tests__/balanceGuard.test.ts`
  - Test cases: balance $70 → OK; $60 → warning (pause entries); $50 → critical (stop all)
  - Test cases: balance $55 → warning triggered, entries blocked
  - Test cases: balance $45 → critical triggered, all trading stopped
  - Test: config disabled → never blocks
  - Test: integration with entry worker — entry rejected when balance < warning
  - Test: integration with position cycle — alert when balance < critical

**Checklist:**
- [ ] Add config schema
- [ ] Create `backend/src/safety/balanceGuard.ts`
- [ ] Write unit tests → all pass
- [ ] Wire into entry worker — check before each entry
- [ ] Wire into position cycle — check every 5 minutes
- [ ] `pm2 restart signal-gate`
- [ ] Test guard triggers at warning/critical levels
- [ ] Update docs (see Task 12.0.9)

---

### P4: OPTIMIZE ENTRY/EXIT (Do next week — performance tuning)

#### Task 12.4.1: Enable Dynamic Symbol Priority
**Priority:** P4 | **Effort:** 2 hours | **Risk:** Low (scoring adjustment)
**Files:** `backend/src/workers/scannerWorker.ts`, `config/score-config.json`

**Purpose:** Boost scores for profitable symbols, penalize losing ones (without full blacklist).

**Implementation:**
- Track per-symbol WR and avg PnL over last 7 days
- Apply score bonus: +1 for symbols with WR > 50% and avg PnL > 0
- Apply score penalty: -2 for symbols with WR < 35% and avg PnL < 0
- Re-evaluate every 24 hours

**Unit tests:**
- [ ] Symbol priority test (new file):
  - File: `backend/src/workers/__tests__/scannerWorker-symbolPriority.test.ts`
  - Test cases: symbol WR 60%, avg PnL +0.50 → score +1 boost
  - Test cases: symbol WR 30%, avg PnL -0.50 → score -2 penalty
  - Test cases: symbol with < 3 trades → no adjustment
  - Test: 7-day lookback window (trades outside window ignored)
  - Test: score boost/penalty clamped (min -3, max +2)

**Checklist:**
- [ ] Read scannerWorker.ts — identify score adjustment point
- [ ] Create symbol performance tracker (read from trades table)
- [ ] Write unit tests → all pass
- [ ] Apply dynamic score adjustments
- [ ] Log all adjustments for audit
- [ ] `pm2 restart signal-gate`
- [ ] Monitor symbol distribution shifts
- [ ] Update docs (see Task 12.0.9)

---

#### Task 12.4.2: Improve Scale-Out Logic
**Priority:** P4 | **Effort:** 1 hour | **Risk:** Medium (changes exit behavior)
**File:** `config/score-config.json` → `profitProtection`

**Current:** Scale-out triggers at peak 10-15% → too early, captures tiny profits
**New:** Delay first scale-out to +20%, keep more position for trend continuation

**Config changes:**
```json
"profitProtection": {
  "high": { "peakThreshold": 20, "scaleOutRatio": 0.3 },
  "mid":  { "peakThreshold": 25, "scaleOutRatio": 0.3 },
  "low":  { "peakThreshold": 15, "scaleOutRatio": 0.5 }
}
```

**Expected impact:** Increase avg win from $0.23 → $0.50+ by letting winners run longer.

**Unit tests:**
- [ ] ProfitProtection test update:
  - File: `backend/src/position/__tests__/profitProtection.test.ts` (update existing or create)
  - Test cases: high score, peak 19% → no scale-out; peak 20% → scale-out 30%
  - Test cases: mid score, peak 24% → no scale-out; peak 25% → scale-out 30%
  - Test cases: low score, peak 14% → no scale-out; peak 15% → scale-out 50%
  - Test: position held longer after scale-out (verify PnL capture increases)

**Checklist:**
- [ ] Update `config/score-config.json` → `profitProtection` thresholds
- [ ] Update profitProtection tests for new thresholds
- [ ] Run unit tests → all pass
- [ ] `pm2 restart signal-gate`
- [ ] Monitor avg win metric over next 50 trades
- [ ] Update docs (see Task 12.0.9)

---

### P5: DOCUMENTATION ALIGNMENT (Do alongside all phases)

#### Task 12.0.9: Update All Docs to Match Code
**Priority:** P5 (continuous) | **Effort:** 3 hours total | **Risk:** None

**Docs to update:**

1. **`docs/plans/score-driven-exits.md`** — Update exit thresholds to match current config values
2. **`docs/plans/dynamic-position-sizing.md`** — Update position sizing formula and current config
3. **`docs/planning/master-plan.md`** — Add Phase 12 section
4. **`docs/planning/index.md`** — Add Phase 12 link
5. **`docs/architecture/domains/position.md`** — Document trailing stop tiers, reconciliation fixes
6. **`docs/architecture/workflows/position-flow.md`** — Update flow with new guard rails
7. **`docs/trading/risk-management.md`** (new) — Document all risk controls: blacklist, daily loss guard, balance guard, position sizing
8. **`docs/operations/production-config.md`** (new) — Current production config values + rationale

**Checklist:**
- [ ] Review each doc file against current `score-config.json` values
- [ ] Update threshold values in docs to match code
- [ ] Update config tables in docs to show current production values
- [ ] Add new docs (risk-management.md, production-config.md)
- [ ] Add Phase 12 section to master-plan.md
- [ ] Add Phase 12 link to planning/index.md
- [ ] Commit all doc changes

---

## 📋 Execution Order

```
IMMEDIATE (today):
  12.0.1  Blacklist worst symbols         ← 15 min, config-only
  12.0.2  Tighten stop loss limits         ← 10 min, config-only
  12.0.3  Reduce position size             ← 5 min, config-only
  12.1.2  Increase score threshold         ← 5 min, config-only
  12.3.1  Tighten daily loss guard         ← 5 min, config-only
  12.1.1  Enable tiered trailing stop      ← 30 min, config + verify code
  12.2.3  Reduce stale force close         ← 30 min, config + verify code

THIS WEEK:
  12.1.3  Add daily trade limit            ← 45 min, new code
  12.2.1  Fix ReconcileWorkerV3            ← 2 hours, code fix
  12.2.2  Fix reduce_only_rejected         ← 2 hours, code fix
  12.3.2  Add emergency balance guard      ← 1 hour, new code

NEXT WEEK:
  12.4.1  Dynamic symbol priority          ← 2 hours, scoring adjustment
  12.4.2  Improve scale-out logic          ← 1 hour, config tuning

CONTINUOUS:
  12.0.9  Update docs to match code        ← 3 hours total, ongoing
```

---

## 📊 Success Metrics

| Metric | Baseline | Target (30 days) |
|--------|----------|------------------|
| Balance | ~70 USDT | >120 USDT |
| Daily PnL | -$2.50 | +$2.00 to +$5.00 |
| Win Rate | 45.5% | 48-52% |
| Avg Win | $0.23 | $0.50+ |
| Avg Loss | $0.42 | $0.30 or less |
| R/R Ratio | 0.55 | 1.5+ |
| Trades/day | 78 | 20-30 |
| STOP_LOSS avg | -$1.28 | -$0.60 or less |
| Daily loss days | 10/14 | <3/30 |
| reduce_only_rejected errors | Frequent | 0 |
| Exchange API inconsistent | Every 5 min | 0 |

---

## ⚠️ Rollback Plan

If balance drops >5% after any config change:
1. Revert `config/score-config.json` to backup (save before each change)
2. `pm2 restart signal-gate`
3. Monitor 24 hours
4. Re-evaluate approach

**Backup command (run before each config change):**
```bash
cp ~/TienBM/IOS-APP/signal-gate-ai/config/score-config.json \
   ~/TienBM/IOS-APP/signal-gate-ai/config/score-config.json.bak.$(date +%Y%m%d_%H%M%S)
```

---

## 🧪 Unit Test Summary — All Required Tests

**Rule:** No deploy without passing tests. Every logic change → new/updated test.

| Task | Test File | Type | Test Cases |
|------|-----------|------|------------|
| 12.0.1 Blacklist | `signal/__tests__/symbolFilter.test.ts` | **NEW** | Blacklisted reject, whitelisted pass, existing preserved |
| 12.0.2 SL Limits | `config/__tests__/exitThresholdResolver.test.ts` | **UPDATE** | 3 tiers, boundary scores, default fallback |
| 12.0.3 Position Size | `config/__tests__/positionSizer.test.ts` | **UPDATE** | Size calculation, tier caps, volatility adj |
| 12.1.1 Trailing Stop | `execution/__tests__/slGuardianV3-trailing.test.ts` | **NEW** | 4 tiers, progression, breakeven, minMoveInterval |
| 12.1.2 Score Threshold | `signal/__tests__/scoreGate.test.ts` | **UPDATE** | Score 7 reject, 8+ accept, entryThresholds interaction |
| 12.1.3 Daily Trade Limit | `config/__tests__/dailyTradeGuard.test.ts` | **NEW** | 29/30/31 trades, midnight reset, disabled mode |
| 12.2.1 Reconcile Retry | `exchange/__tests__/reconciliation-retry.test.ts` | **NEW** | Exponential backoff, verify before force-close, cache layer |
| 12.2.2 Reduce-Only Fix | `execution/__tests__/slGuardianV3-reduceOnly.test.ts` | **NEW** | Position check, ALREADY_CLOSED, async fill delay |
| 12.2.3 Stale Detection | `position/__tests__/staleDetector.test.ts` | **NEW** | Tiered thresholds, PnL>0 guard, age boundaries |
| 12.3.1 Daily Loss Guard | `config/__tests__/dailyLossGuard.test.ts` | **UPDATE** | New thresholds -3%/-5%, fallback balance calc |
| 12.3.2 Balance Guard | `safety/__tests__/balanceGuard.test.ts` | **NEW** | Warning/critical levels, disabled mode, entry rejection |
| 12.4.1 Symbol Priority | `workers/__tests__/scannerWorker-symbolPriority.test.ts` | **NEW** | WR-based boost/penalty, 7-day window, clamping |
| 12.4.2 Scale-Out Logic | `position/__tests__/profitProtection.test.ts` | **UPDATE** | Tiered thresholds, delayed scale-out |

**Total: 13 test files** (5 new, 8 updates)

### Test File Locations
```
backend/src/config/__tests__/
  ├── exitThresholdResolver.test.ts     (update)
  ├── positionSizer.test.ts             (update or create)
  ├── dailyTradeGuard.test.ts           (new)
  └── dailyLossGuard.test.ts            (update)
backend/src/execution/__tests__/
  ├── slGuardianV3-trailing.test.ts     (new)
  └── slGuardianV3-reduceOnly.test.ts   (new)
backend/src/domains/signal/__tests__/
  ├── symbolFilter.test.ts              (new)
  └── scoreGate.test.ts                 (update or create)
backend/src/exchange/__tests__/
  └── reconciliation-retry.test.ts      (new)
backend/src/domains/position/__tests__/
  ├── staleDetector.test.ts             (new)
  └── profitProtection.test.ts          (update or create)
backend/src/safety/__tests__/
  └── balanceGuard.test.ts              (new)
backend/src/workers/__tests__/
  └── scannerWorker-symbolPriority.test.ts (new)
```

### Test Pattern (follow existing conventions)
```typescript
import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock dependencies (DB, exchange, config loader)
vi.mock('../db/connection');
vi.mock('../observation/logger');

describe('FeatureName', () => {
  beforeEach(() => {
    // Reset mocks, clear caches
  });

  describe('functionName', () => {
    it('should do X when Y', () => {
      // Arrange
      // Act
      // Assert
      expect(result).toBe(expected);
    });
  });
});
```

### Running Tests
```bash
# All tests
cd backend && npm run test

# Single test file
cd backend && npx vitest run src/config/__tests__/exitThresholdResolver.test.ts

# Watch mode (during development)
cd backend && npx vitest
```
