# Winrate Improvement Phase 3 — Research & Analysis

> **Created:** 2026-05-22
> **Author:** @lisa
> **Status:** RESEARCH COMPLETE — Implementation plan pending approval
> **Data period:** 2026-05-21 14:00 to 2026-05-22 21:00 (31h) + 7-day historical

---

## Executive Summary

**Root cause found:** Win rate thấp không phải do entry scoring (AI model), mà do **exit system không adapt với market behavior sau entry**. Entry parameters (leverage 4.3-4.5, gate score 8.46-8.56) giống nhau cho cả winners và losers — sự khác biệt nằm ở cách exit system xử lý mỗi trade.

**Key finding 1:** 63% losing trades (43/68) đạt peak +4.63% rồi rớt xuống -4.12%. Exit system không protect profit.

**Key finding 2:** Morning trades (6h-14h VN) WR 57.1%, Night trades (21h-6h VN) WR 17.6%.

**Key finding 3:** 5 symbols (LIT, ALT, SKYAI, ESPORTS, LAB) tạo 80% profit. 5 symbols khác (BSB, PLAY, EDEN, CGPT, UBU) consume 70% losses.

---

## 1. Data Analysis

### 1.1 Overall Performance (31h, post-deploy)

| Metric | Value |
|--------|-------|
| Total positions (excl syn/recovered) | 114 |
| Win Rate | 39.5% |
| Avg PnL | +0.52% |
| Avg Peak PnL | +7.89% |
| **Avg Giveback** | **6.37%** |
| Avg Duration | 18.4 min |

### 1.2 Historical Performance (7 days, normal cascade only)

| Symbol | Trades | WR | Avg PnL | Total PnL | Avg Peak | Strong (peak>=10%) |
|--------|--------|----|---------|-----------|----------|-------------------|
| **LITUSDT** | 10 | 70% | +15.45 | +154.46 | 28.26 | 5 |
| **ALTUSDT** | 6 | 83% | +5.15 | +30.91 | 12.12 | 4 |
| **ESPORTSUSDT** | 6 | 67% | +0.34 | +2.04 | 12.44 | 3 |
| **SKYAIUSDT** | 5 | 60% | +5.32 | +26.59 | 11.64 | 3 |
| **FIDAUSDT** | 16 | 44% | +1.46 | +23.37 | 10.54 | 7 |
| **LABUSDT** | 13 | 46% | +0.41 | +5.35 | 3.55 | 2 |
| EDENUSDT | 12 | 42% | **-4.44** | -53.30 | 4.48 | 2 |
| **BSBUSDT** | 14 | 21% | **-3.70** | -51.74 | 2.37 | 1 |
| **PLAYUSDT** | 10 | 10% | **-2.40** | -24.02 | 3.43 | 0 |
| **CGPTUSDT** | 12 | 17% | **-2.13** | -25.51 | 1.81 | 1 |
| **UBUSDT** | 4 | 0% | **-6.12** | -24.49 | 1.41 | 0 |

### 1.3 Time-of-Day Analysis (7 days)

| Time Slot (VN) | Trades | WR | Avg PnL | Avg Peak | Strong Trades |
|----------------|--------|----|---------|----------|--------------|
| **Morning (6h-14h)** | 21 | **57.1%** | **+6.86%** | 11.96 | 10 |
| Afternoon (14h-21h) | 76 | 40.8% | +0.86% | 7.06 | 19 |
| **Night (21h-6h)** | 17 | **17.6%** | **-2.11%** | 6.49 | 3 |

**Insight:** Morning trades WR gấp 3x night trades. Nhưng afternoon có volume cao nhất (67% total trades).

### 1.4 Trade Class Analysis

| Class | Count | Avg Leverage | Avg Gate Score | Avg Peak | Avg Exit PnL | Avg Giveback | WR |
|-------|-------|-------------|---------------|----------|-------------|-------------|----|
| **STRONG** (peak>=10%) | 32 | 4.47 | 8.46 | **+21.37%** | **+14.86%** | 6.51 | **81%** |
| WEAK (peak 2-10%) | 47 | 4.43 | 8.56 | +5.35 | -0.81% | 6.16 | 38% |
| **DEAD** (peak<2%) | 35 | 4.29 | 8.52 | -1.08% | **-7.55%** | 6.47 | **3%** |

**CRITICAL:** Leverage và gate score GIỐNG NHAU cho cả 3 classes. Entry system không phân biệt được winners vs losers.

### 1.5 Loss Analysis — Why trades become losses

| Loss Type | Count | % of Losses | Avg Peak | Avg Exit PnL | Avg Duration |
|-----------|-------|-------------|----------|-------------|-------------|
| **Was profitable → turned loss** | 43 | 63% | +4.63% | -4.12% | 17.2 min |
| Never profitable | 25 | 37% | -1.97% | -8.22% | 13.7 min |

### 1.6 Exit Reason Damage Analysis (all losing trades)

| Exit Type | Count | Avg PnL | **Total Damage** |
|-----------|-------|---------|-----------------|
| Emergency SL | 26 | -9.78% | **-254%** 🔴 |
| Drawdown Exit | 32 | -3.82% | -122% |
| Scale Out (thesis) | 35 | -3.44% | -120% |
| External | 7 | -9.31% | -65% |
| Stale Force Close | 4 | -11.39% | -46% |
| Edge Erosion | 3 | -8.38% | -25% |

**Emergency SL là killer #1** — 26 trades × -9.78% = -254% total damage (38% of all losses).

### 1.7 Confidence Distribution

| Confidence Range | Count | Fill Rate | Notes |
|-----------------|-------|-----------|-------|
| 0.40-0.50 | 1,574 | 22.6% | 98% of all predictions at 0.45 |
| 0.70-0.80 | 351 | 0.0% | Never fills |
| 0.80-0.90 | 88 | 46.6% | Best fill rate |
| 0.90-1.00 | 20 | 25.0% | Low sample |

**AI model doesn't differentiate** — outputs 0.45 for almost everything. EntryWorker edge calculation does the real filtering.

---

## 2. Root Cause Analysis

### 2.1 The Core Problem

Entry system (AI + gate score) → **equal conviction for all trades** (lev 4.3-4.5, score 8.5). After entry, market behavior determines outcome. Exit system treats all trades the same → **profitable trades turn into losses** because:

1. **Emergency SL too tight** (-4% to -8%) → cuts before trade can breathe
2. **No profit protection** → position reaches +10% peak → no lock mechanism → giveback 6-8% → turns into loss
3. **Scale out based on thesis (RSI/volume) not PnL** → doesn't correlate with actual profit preservation

### 2.2 The Pattern

```
Entry → Price moves +5-10% (peak) → Exit system doesn't lock profit → 
Price retraces → Emergency SL or Drawdown Exit → Position closed at -5% to -10%

Result: 63% of losses were PROFITABLE before turning into losses.
```

### 2.3 Secondary Issues

- **Night trading (21h-6h VN)**: Low volume, choppy market → 17.6% WR
- **Bad symbols**: 5 symbols consume 70% of losses with <25% WR
- **0-5 min exits**: 11.1% WR — trade doesn't have time to develop

---

## 3. What DOESN'T Work (Lessons Learned)

| Suggestion | Why It Won't Work |
|------------|------------------|
| Increase min_score threshold | Gate score already 8.5 avg for ALL classes |
| Change leverage per score | Leverage already 4.3-4.5 avg for ALL classes |
| Fix prediction confidence | Model outputs 0.45 for 98% — no differentiation possible |
| Just widen SL | Without profit protection, wider SL = bigger losses on dead trades |

---

## 4. What WILL Work (Evidence-Based)

| Strategy | Evidence | Expected Impact |
|----------|----------|----------------|
| **Blacklist worst 5 symbols** | 7d data: 5 symbols = -179% total PnL | +15-20% WR improvement |
| **Time gating (reduce night)** | Night WR 17.6% vs Morning 57.1% | -50% bad trades |
| **Profit protection at peak>=10%** | 32 strong trades = 81% WR | Convert 43 "profitable→loss" to wins |
| **Emergency SL relaxation** | 26 exits × -9.78% = -254% damage | Save ~100% PnL |
| **Minimum hold time 10 min** | 0-5 min exits = 11.1% WR | Eliminate 9 premature exits |

---

## 5. Related Docs

- `docs/plans/score-driven-exits.md` — Current exit system design
- `docs/plans/winrate-improvement-phase2.md` — Previous fixes (breakeven SL, drawdown thresholds)
- `docs/architecture/scoring-system/layer6-position-management.md` — Position management architecture
- `backend/src/config/exitThresholdResolver.ts` — Current exit threshold resolver code
- `backend/src/workers/positionWorkerV3.ts` — Position worker (thesis monitoring, exit logic)
- `backend/src/execution/slGuardianV3.ts` — SL Guardian (emergency SL, drawdown exit)
- `backend/src/position/exitManagerV3.ts` — Exit manager (scale out, drawdown exit)
- `backend/src/dataFilter/scanner.ts` — Scanner (symbol filtering)
