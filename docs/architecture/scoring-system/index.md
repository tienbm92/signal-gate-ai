# Scoring Architecture — Index

> Deterministic multi-layer scoring system — 9 layers (L1-L9)
> **Updated:** 2026-07-06 — Synced with actual code

---

## Overview

Hệ thống trading có **9 layers** (L1-L9), mỗi layer trả lời **1 câu hỏi khác nhau** với **evidence riêng** và **method riêng**.

### Design Principles

1. **Mỗi layer = 1 câu hỏi khác nhau** — Không layer nào duplicate câu hỏi của layer khác
2. **Evidence độc lập** — Không reuse evidence giữa layers (trừ data input)
3. **Output của layer trước = filter cho layer sau** — Pipeline cascade
4. **Tất cả là xác suất** — Không binary yes/no, mà là probability score
5. **Reversible** — Mỗi quyết định có thể trace ngược về evidence nào đã trigger

## Core Principle: Trust-Based Inversion (2026-07-06)

> **HIGH score → trust the signal → wider exits, let winners run.**
> **LOW score → protect capital → tight exits.**

Exit thresholds and scale-out close % are now **inversely proportional** to gate score:
- Score 7-10: close 30% (keep 70% runner), emergency SL -12%, DD exit 10%
- Score 5-6.9: close 40% (keep 60% runner), emergency SL -8%, DD exit 6%
- Score 0-4.9: close 50% (keep 50% runner), emergency SL -5%, DD exit 4%

---

## Layers

| Layer | Document | Question | Method |
|-------|----------|----------|--------|
| **L1: Market Regime** | [layer1](layer1-market-regime.md) | Market có rủi ro cao? | Noisy-OR (7 evidence) |
| **L2: Market Direction** | [layer2](layer2-market-direction.md) | BTC trend hướng nào? | Noisy-OR (5 evidence) |
| **L3: Signal Quality** | [layer3](layer3-signal-quality.md) | Signal đáng tin? | Weighted Sum (0-10) |
| **L4: Direction Decision** | [layer4](layer4-direction-decision.md) | LONG/SHORT/SKIP? | Decision Tree |
| **L5: Entry Confirmation** | [layer5](layer5-entry-confirmation.md) | Entry NGAY hay chờ? | Cascade 5-Tier |
| **L6: Position Management** | [layer6](layer6-position-management.md) | Giữ/đóng/điều chỉnh? | State Machine (score-driven) |
| **L7: Learning** | [layer7](layer7-learning.md) | Trade này dạy gì? | Pattern Counting |
| **L8: Outcome Tracking** | [layer8](layer8-outcome-tracking.md) | Signal perform thế nào? | Record + Roll-up |
| **L9: Performance Adaptation** | [layer9](layer9-performance-adaptation.md) | System đang perform sao? | Real-time tier matching |

---

## Data Flow

```
L1 (MFR) ─────┐
              ├──→ L4 (Direction Decision)
L2 (Direction)─┘     ↓ direction + confidence + entryZone
                     ↓
                 savePredictions() → DB
                     ↓
L3 (Gate Score) ─────→ Used by L4, L5, L6
                     ↓
L5 (Entry Gate) ←─── prediction data + fresh market data
     ↓ gateScore (0-100 scale)
     ↓ entryThresholdResolver → score-driven entry thresholds
     ↓ performanceTiers → scoreBoost applied to requiredScore
     ↓ PASS → Place Order → Position created with gateScoreAtEntry
     ↓
Edge Engine ─────────→ Pre-entry edge computation (edgeCalculator.ts)
     ↓
L6 (Position Mgmt) ←─── position data (PnL, peak, SL, duration)
     ↓ gateScore → exitThresholdResolver → score-driven thresholds
     ↓ trust-based inversion: high score = wide exits
     ↓ scaleOut.ts: gateScore-based close % (30/40/50)
     ↓ Emergency override: bypass age guard when PnL critical
     ↓ Notional floor guard: force close 100% if dust
     ↓ action (KEEP/TRAIL/SCALE_OUT/EMERGENCY_CLOSE)
     ↓ Execute on Exchange
     ↓ trade closed
     ↓
L7 (Learning) ←────── trade record + entry context + exit reason
     ↓ active patterns + distilled rules
     ↓ Inject into L5 Tier 0.5 (learning context filter)
     ↓
L8 (Outcome Tracking) ←─── signal context + trade outcome
     ↓ signal_outcomes table + component_stats roll-up
     ↓ On-demand: manual audit → score calibration
     ↓
L9 (Performance Adaptation) ←─── real-time WR + PnL data
     ↓ performance tier matching
     ↓ adjusts entry requiredScore, sizing, leverage
```

## Method Comparison

| Method | Dùng cho | Tại sao |
|--------|----------|---------|
| **Noisy-OR** | L1 (risk), L2 (direction) | Continuous probability, multiple evidence |
| **Weighted Sum** | L3 (signal quality) | Score normalization 0-10 |
| **Decision Tree** | L4 (direction decision) | Categorical decision (LONG/SHORT/SKIP) |
| **Cascade** | L5 (entry gate) | Sequential pass/fail gates |
| **State Machine** | L6 (position mgmt) | Stateful transitions, prevent illegal states |
| **Pattern Counting** | L7 (learning) | Statistical frequency, no LLM needed |
| **Record + Roll-up** | L8 (outcome tracking) | Passive data capture, on-demand query |
| **Real-time Tier Matching** | L9 (performance adaptation) | Dynamic parameter adjustment |
