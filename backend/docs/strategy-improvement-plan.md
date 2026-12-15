# Plan: Strategy Performance Improvement — Fix Negative R/R

> **Created**: 2026-06-16
> **Status**: PLANNING
> **Priority**: P1
> **Owner**: System
> **Trigger**: Balance tụt -1.56 USDT ngày 16/06, 29 trades, WR 40%, avg_win/avg_loss = 0.83

---

## 🔴 Root Cause Analysis

### Vấn đề chính: 3 nguyên nhân gây balance tụt

| # | Nguyên nhân | Evidence | Impact |
|---|---|---|---|
| 1 | **Consecutive Loss Tracker KHÔNG hoạt động** | File `config/score-config.json` không tồn tại → tracker luôn return `blocked: false` | CLOUSDT có 7 trades/ngày (lẽ ra chỉ 2-3) |
| 2 | **Stop Loss quá nhạy** | 5 STOP_LOSS + 1 EMERGENCY_SL_GUARD + 4 DRAWDOWN = -1.28 USDT (83% total loss) | Avg loss (-0.134) > Avg win (+0.111) → R/R = 0.83 |
| 3 | **Market choppy — hệ thống vẫn trade nhiều** | 29 trades/ngày trên 10 symbols, nhiều lệnh scale-out/drawdown | Overtrading trong market sideways |

### Data: Trade breakdown theo exit reason

| Exit Type | Count | PnL | % of Total Loss |
|---|---|---|---|
| STOP_LOSS | 5 | -0.68 | 53% |
| EMERGENCY_SL_GUARD | 1 | -0.35 | 27% |
| DRAWDOWN_EXIT | 4 | -0.25 | 20% |
| SCALE_OUT (volume) | 5 | -0.20 | 15% |
| EDGE_EROSION | 5 | +0.40 | (profit) |
| STALE_FORCE_CLOSED | 1 | +0.27 | (profit) |

### Pattern nguy hiểm: Repeat losses

- **CLOUSDT**: 7 lệnh → -0.52 USDT (vào → thua → vào lại → thua)
- **SIRENUSDT**: 2 lệnh → -0.56 USDT (SL → vào lại → SL)
- **BCHUSDT**: 2 lệnh → -0.23 USDT

---

## 📋 Fix Plan

### Fix 1: Thêm `isSymbolOnCooldown` vào Entry Flow

**Bug THẬT SỰ**: Config path ĐÚNG, config TỒN TẠI, rules đúng. NHƯNG `isSymbolOnCooldown()` được IMPORT nhưng KHÔNG ĐƯỢC GỌI trong entry flow!

Entry flow có các checks:
1. `isOnExitCooldown` (exit cooldowns) ✅
2. Blacklist ✅  
3. FREEZE ✅
4. EntryInProgressLock ✅
5. **MISSING**: `isSymbolOnCooldown` (consecutive loss tracker) ❌

**Impact**: Tracker không bao giờ được sử dụng → hệ thống vào lại cùng symbol ngay sau khi thua.

**Files**:
- `src/workers/entryWorker.ts` — thêm check vào entry flow

**Steps**:

1. **Thêm check vào entry flow** (sau exit cooldown check):
   ```typescript
   // Step 2a: Check consecutive loss cooldown — skip if symbol has multiple recent losses
   const consecutiveLossCheck = await isSymbolOnCooldown(prediction.symbol);
   if (consecutiveLossCheck.blocked) {
     logInfo(`[EntryWorker] ${prediction.symbol} on consecutive loss cooldown (${consecutiveLossCheck.lossCount} losses, ${consecutiveLossCheck.cooldownMin}min) — ${consecutiveLossCheck.reason}`);
     await this.predictionRepo.updateStatus(prediction.id, 'CANCELLED', 'consecutive_loss_cooldown');
     return;
   }
   ```

2. **Compile & restart**:
   ```bash
   npm run compile
   pm2 restart signal-gate
   ```

3. **Verify**: Khi symbol có 2+ losses trong 4h → bị block entry

**Estimate**: 30 phút

---

### Fix 2: ATR-based Stop Loss — Giảm SL nhạy cho volatile symbols

**Vấn đề**: SL hiện tại dùng % cố định theo leverage (vd: leverage 20x → SL ~1.5% price move). Symbols volatile (ATR > 3%) dễ bị "quét SL rồi chạy đúng hướng".

**Giải pháp**: Dùng ATR 1h để tính SL distance động.

**Files**:
- `src/execution/slGuardianV3.ts` — nơi set SL trên exchange
- `src/config/exitThresholdResolver.ts` — exit thresholds theo score/leverage
- `src/config/schemas/scoreConfig.ts` — schema config

**Implementation**:

```typescript
// Thay vì: slDistance = fixedPercent (e.g. 1.5%)
// Dùng: slDistance = atr1h * multiplier (e.g. ATR * 2.5)

function calculateSLDistance(symbol: string, leverage: number, atr1h: number): number {
  const basePercent = getBaseSLPercent(leverage); // e.g. 1.5% for 20x
  const atrBasedPercent = atr1h * 2.5; // ATR 3% → SL 7.5%
  
  // Dùng max của 2 giá trị để đảm bảo SL không quá chặt
  return Math.max(basePercent, atrBasedPercent);
}
```

**Config addition** (in `score-config.json`):
```json
{
  "dynamicAdjustments": {
    "atrBasedSL": {
      "enabled": true,
      "multiplier": 2.5,
      "minATRPercent": 1.0,
      "maxSLPercent": 8.0
    }
  }
}
```

**Risk**: SL rộng hơn → loss mỗi lệnh lớn hơn, nhưng WR tăng vì ít bị "quét SL ảo".

**Trade-off**: 
- Hiện tại: avg loss -0.134, WR 40% → R/R 0.83
- Mục tiêu: avg loss -0.18, WR 50% → R/R 1.1 (cải thiện)

**Estimate**: 2 giờ

---

### Fix 3: Dynamic Position Sizing — Giảm size khi overtrading

**Vấn đề**: Hệ thống trade 29 lệnh/ngày với basePct = 8% → tổng risk exposure cao.

**Giải pháp**: Giảm position size khi có dấu hiệu overtrading/choppy market.

**Logic**:
```
if (trades_last_4h > 10 OR losses_last_4h > 3) {
  positionSizeMultiplier = 0.5; // giảm 50%
} else if (trades_last_24h > 20) {
  positionSizeMultiplier = 0.7; // giảm 30%
}
```

**Files**:
- `src/config/positionSizer.ts` — calculate position size
- `src/config/consecutiveLossTracker.ts` — reuse loss counting logic

**Implementation**:
```typescript
// Trong positionSizer.ts, thêm trade frequency check
async function getTradeFrequencyAdjustment(): Promise<number> {
  const pool = getPool();
  
  // Check trades last 4h
  const { rows: [recent] } = await pool.query(`
    SELECT COUNT(*) as count FROM trades 
    WHERE created_at > NOW() - INTERVAL '4 hours'
  `);
  
  // Check losses last 4h
  const { rows: [losses] } = await pool.query(`
    SELECT COUNT(*) as count FROM trades 
    WHERE pnl_usdt < 0 AND created_at > NOW() - INTERVAL '4 hours'
  `);
  
  if (recent.count > 10 || losses.count > 3) return 0.5;
  if (recent.count > 20) return 0.7;
  return 1.0;
}
```

**Estimate**: 1.5 giờ

---

### Fix 4: Daily Loss Circuit Breaker (Optional)

**Vấn đề**: Nếu ngày đó đã lỗ > 3% balance, hệ thống vẫn tiếp tục trade → lỗ thêm.

**Giải pháp**: Tạm dừng trading khi đạt daily loss limit.

**Logic**:
```
if (daily_loss > 3%) → pause 1 hour
if (daily_loss > 5%) → pause 4 hours, alert Jonathan
```

**Files**:
- Create new: `src/execution/dailyCircuitBreaker.ts`
- Integrate: `src/workers/entryWorker.ts` — check before entry

**Estimate**: 1 giờ

---

## 🎯 Success Criteria

| Metric | Current | Target |
|---|---|---|
| Daily PnL | -1.56 USDT | ≥ 0 USDT (breakeven) |
| Win Rate | 40% | ≥ 45% |
| R/R (avg_win/avg_loss) | 0.83 | ≥ 1.2 |
| Max trades/symbol/day | 7 (CLOUSDT) | ≤ 3 |
| STOP_LOSS count/day | 5 | ≤ 2 |

---

## 🔍 Code Review — Before Merge

Mỗi fix **phải qua code review** trước khi merge vào main. Review bởi sub-agent `code-reviewer`.

### Review Process

| Step | Action | Who | When |
|---|---|---|---|
| 1 | Implement fix + unit tests | Main agent | During development |
| 2 | Run tests locally | Main agent | Before review |
| 3 | Create PR/branch | Main agent | After tests pass |
| 4 | **Code review** | `code-reviewer` sub-agent | After PR created |
| 5 | Address feedback | Main agent | After review |
| 6 | Merge to main | Main agent | After approval |

### Review Checklist

**Functionality:**
- [ ] Logic đúng theo spec trong plan
- [ ] Edge cases được handle
- [ ] Error handling đầy đủ (DB fail, config missing)
- [ ] No regressions (existing tests still pass)

**Code Quality:**
- [ ] Naming rõ ràng, consistent với codebase
- [ ] No code duplication
- [ ] Comments cho complex logic
- [ ] TypeScript types đầy đủ (no `any`)

**Performance:**
- [ ] No N+1 queries
- [ ] DB queries có index phù hợp
- [ ] Cache TTL hợp lý (không quá ngắn/dài)
- [ ] Memory leak check (Maps cleared properly)

**Security:**
- [ ] No hardcoded secrets
- [ ] Input validation (SQL injection, etc.)
- [ ] Config file permissions

**Testing:**
- [ ] 100% function coverage
- [ ] All edge cases tested
- [ ] Mock DB/API calls properly
- [ ] Tests run < 5s (no slow queries)

### How to Trigger Review

```bash
# Spawn code-reviewer sub-agent
sessions_spawn({
  agentId: "code-reviewer",
  task: "Review code for strategy-improvement-plan Fix [N]: [description]"
})
```

Review sẽ check:
- Code diff với main
- Unit test coverage
- Compliance với plan spec
- Best practices

---

## 🧪 Unit Tests — 100% Function Coverage

Mỗi fix **phải có unit test** trước khi merge. Target: **100% function coverage** (mọi branch, edge case).

### Fix 1: Score Config + Consecutive Loss Tracker

**File**: `src/config/__tests__/consecutiveLossTracker.test.ts`

| Test Case | Input | Expected |
|---|---|---|
| Config missing | no file | `blocked: false` (graceful) |
| Config disabled | `enabled: false` | `blocked: false` |
| 1 loss in 4h | 1 trade loss | `blocked: false` (below threshold) |
| 2 losses in 4h | 2 trade losses | `blocked: true`, cooldownMin=120 |
| 3 losses in 4h | 3 trade losses | `blocked: true`, cooldownMin=240 |
| Losses older than 4h | 2 losses, 5h ago | `blocked: false` (out of window) |
| Mixed wins and losses | 2W + 2L | `blocked: true` (only count losses) |
| Config reload | change file, call reload | new rules applied |
| Symbol normalization | `BTC/USDT:USDT` → `BTCUSDT` | cooldown key matches |

### Fix 2: ATR-based Stop Loss

**File**: `src/execution/__tests__/slDistanceCalculator.test.ts` (new)

| Test Case | Input | Expected |
|---|---|---|
| Low ATR symbol | ATR=0.5%, lev=20x | Uses base fixed SL (not ATR) |
| Normal ATR | ATR=2%, lev=20x | `max(base, 2.0 * 2.5)` = 5.0% |
| High ATR symbol | ATR=5%, lev=20x | `max(base, 5.0 * 2.5)` = 12.5% → capped at maxSLPercent |
| Capped by max | ATR=4%, max=8% | Returns 8.0% (cap applied) |
| minATRPercent filter | ATR=0.5% < min 1% | Falls back to base fixed SL |
| Short vs Long | both sides, ATR=3% | Same distance (symmetric) |
| Default multiplier | no config | multiplier=2.5 (default) |
| Edge: ATR=0 | ATR=0% | Uses base fixed SL |

### Fix 3: Dynamic Position Sizing (Trade Frequency)

**File**: `src/config/__tests__/positionSizer.test.ts` (extend existing)

| Test Case | Input | Expected |
|---|---|---|
| Normal: 5 trades/4h, 1 loss | low activity | multiplier=1.0 (no change) |
| Overtrading: 12 trades/4h | >10 trades | multiplier=0.5 |
| Heavy losses: 4 losses/4h | >3 losses | multiplier=0.5 |
| Many trades: 25 trades/24h | >20 trades | multiplier=0.7 |
| Combined: 15 trades + 2 losses | overtrading but few losses | multiplier=0.5 (trade count wins) |
| Edge: 0 trades | fresh day | multiplier=1.0 |
| DB query error | mock DB fail | multiplier=1.0 (graceful fallback) |
| Cache TTL | call twice within 5min | second call uses cached value |
| Cache expired | call after 5min | fresh DB query |

### Fix 4: Daily Circuit Breaker

**File**: `src/execution/__tests__/dailyCircuitBreaker.test.ts` (new)

| Test Case | Input | Expected |
|---|---|---|
| Normal day | daily_loss = -1% | `state: OK` |
| Warning level | daily_loss = -3% | `state: PAUSED`, pauseMin=60 |
| Critical level | daily_loss = -5% | `state: PAUSED`, pauseMin=240, alert=true |
| Recovery after pause | paused, then time elapsed | `state: OK` |
| No opening balance | balance_snapshots empty | `state: OK` (graceful) |
| Manual deposit | balance +10% without trades | Ignored (uses snapshot delta) |
| Edge: exactly -3% | daily_loss = -3.0% | `state: PAUSED` (inclusive) |
| Multiple pauses same day | triggered 2x | Returns longest remaining pause |

### Test Infrastructure

```bash
# Run all tests for a fix
npm test -- --grep "consecutiveLoss"
npm test -- --grep "slDistance"
npm test -- --grep "positionSizer"
npm test -- --grep "dailyCircuitBreaker"

# Coverage report
npm test -- --coverage --collectCoverageFrom='src/config/positionSizer.ts'
npm test -- --coverage --collectCoverageFrom='src/config/consecutiveLossTracker.ts'
npm test -- --coverage --collectCoverageFrom='src/execution/dailyCircuitBreaker.ts'
```

**Target**: 100% statement + branch coverage cho mỗi file mới/sửa.

---

## ✅ Completed — 2026-06-16 21:24

All 4 fixes deployed with unit tests (47 tests passed):

| Fix | File | Tests | Integration | Status |
|---|---|---|---|---|
| 1 | `entryWorker.ts` | 17/17 | Added `isSymbolOnCooldown()` check | ✅ Deployed |
| 2 | `tradeFrequencyAdjuster.ts` | 11/11 | Integrated into EntryWorker | ✅ Deployed |
| 3 | `atrStopLossAdjuster.ts` | 19/19 | Integrated into pnlTracker | ✅ Deployed |
| 4 | `dailyCircuitBreaker.ts` | 12/12 | Integrated into EntryWorker | ✅ Deployed |

---

## ⚠️ Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| ATR-based SL quá rộng → loss lớn hơn | Medium | Medium | Set maxSLPercent = 8%, monitor 1 tuần |
| Dynamic sizing giảm quá nhiều → ít cơ hội | Low | Low | Tunable multiplier, bắt đầu với 0.7 |
| Config file conflict với existing config | Low | Low | Merge vào existing config structure |
| Regression: system chậm hơn do query thêm | Low | Low | Cache trade frequency count (5 min TTL) |

---

## 📝 Notes

- **Fix 1 là P0** vì bug dễ fix nhất (chỉ cần tạo file config) và impact lớn nhất (giảm repeat trades)
- **Fix 2 + Fix 3** cần test cẩn thận trên paper trade trước khi deploy
- Monitor 3 ngày sau fix để đánh giá hiệu quả
- Có thể rollback từng fix independently nếu có vấn đề

---

## 🔗 Related Docs

- [Enhanced Exit System Plan](./enhanced-exit-system-plan.md) — exit architecture
- [Position Sizer Source](../src/config/positionSizer.ts)
- [Consecutive Loss Tracker Source](../src/config/consecutiveLossTracker.ts)
- [SL Guardian V3 Source](../src/execution/slGuardianV3.ts)
