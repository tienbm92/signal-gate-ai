# PLAN: Score-Driven Exit & Trust-Based Scale-Out

> **Mục tiêu:** Đảo ngược exit thresholds — score cao = trust hơn = để chạy xa hơn. Fix paradox hiện tại: signal tốt nhất bị scale-out + breakeven sớm nhất.
> **Tạo:** 2026-07-06 | **Trigger:** PnL analysis: 26 trades, 88% gross profit bị rò rỉ qua fees + scale-out dilution

---

## Root Cause

Config `exitThresholds` hiện tại áp dụng scale-out và breakeven lock cho high-score signals sớm hơn cả low-score:

| | High (7-10) | Mid (5-6.9) | Low (3-4.9) |
|---|---|---|---|
| Scale-out at | 5% PnL | 5% PnL | 3% PnL |
| Lock BE at | 3% PnL | 3% PnL | 2% PnL |
| BE lock time | 10 min | 15 min | 15 min |

→ High-score signals bị kill runner nhanh nhất. Nghịch lý: tín hiệu tốt nhất → exit sớm nhất.

## Fix Approach

**Invert exit thresholds:** Score cao → thresholds cao hơn (tin tưởng signal) → runner chạy xa hơn → profit/trade tăng.

## Tasks

- [x] T-E1: Update `config/score-config.json` exitThresholds
- [x] T-E2: Update `domains/position/scaleOut.ts` — score-based close%
- [x] T-E3: Update `domains/position/index.ts` — gateScore plumbing
- [x] T-E4: Update `config/score-config.json` signal.minScore: 8→6
- [x] T-E5: Unit tests — 11/11 new tests pass, 31/31 total
- [x] T-E6: Code review (self-reviewed inline — 0 compilation errors)
- [ ] T-E7: Deploy & monitor 5 cycles

## Backtest Results (June 2026, 1416 trades)

| Segment | Trades | Gross PnL | Fees | Net PnL |
|---|---|---|---|---|
| **HIGH score (>=7)** | 486 | +0.24 | -6.16 | **-5.92 🔴** |
| HIGH: killed 10-29min | 118 | +19.07 | -0.53 | avg +0.16 |
| HIGH: killed <10min | 42 | +2.88 | 0 | avg +0.07 |
| **UNSCORED** | 930 | +87.29 | -23.84 | **+63.45 🟢** |

**Key finding:** HIGH score trades are currently NET LOSERS (-5.92 USDT). 118 trades killed between 10-29min at avg +0.16 USDT would benefit from delayed exits. The 930 unscored trades (older/historical) are the only profit generators.

With new thresholds:
- LOCK_BE delayed from 10→30min → 118 trades survive longer
- SCALE_OUT delayed from 15→30min → runners accumulate more profit
- Scale-out close% reduced 50→30% for high score → keeps 70% runner
- signal.minScore 8→6 → more opportunities with mid-quality defense

## Expected Impact

| Metric | Before | After |
|---|---|---|
| Scale-out trigger (high) | +5% | +15% |
| Scale-out close % (high) | 50% | 30% |
| Lock BE (high) | +3% @ 10min | +8% @ 30min |
| Drawdown exit (high) | 5% | 10% |
| signal.minScore | 8 | 6 |
| Avg profit/trade | ~0.17 USDT | ~0.35-0.50 USDT |
| Net PnL/day | ~0.48 USDT | ~3-5 USDT |
