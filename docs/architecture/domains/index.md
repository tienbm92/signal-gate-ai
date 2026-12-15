# Domain Architecture — DDD Overview

> 6 domains, pure functions, config-driven

---

## Domain Map

| Domain | Layers | Responsibility | Config Scope |
|--------|--------|----------------|-------------|
| **Market** | L1 + L2 | Market state assessment (risk + direction) | Weights, evidence, thresholds |
| **Signal** | L3 | Symbol-level scoring + signal type | Scoring weights, signal types, min score |
| **Decision** | L4 | LONG/SHORT/SKIP per symbol | Alignment rules, confirmation thresholds |
| **Entry** | L5 | 5-Tier cascade gate | Tier thresholds, risk limits |
| **Position** | L6 | Keep/trail/exit management (80% PnL) | State machine, PnL zones, trailing rules |
| **Learning** | L7 | Pattern extraction + rule distillation | Pattern definitions, distillation rules |

---

## Design Principles

1. **Pure functions** — Mỗi domain nhận (config + data) → return output. Không state, không side effects bên trong domain.
2. **Config per user per exchange** — User A Binance config ≠ User A Bybit config
3. **Hot-reload** — Config thay đổi → áp dụng ở cycle boundary, không mid-cycle
4. **Isolated** — Domain A không biết domain B tồn tại. Chỉ communicate qua input/output.
5. **Testable** — Test mỗi domain độc lập với mock config + mock data.

## Data Sharing Model

| Data type | Scope | Reuse? | Giải thích |
|-----------|-------|--------|------------|
| Raw market data (klines, funding, OI) | Per exchange | ✅ Shared | Fetch once, fan-out to all users |
| User config (weights, thresholds) | Per user + exchange | ❌ Không | Mỗi user config riêng |
| Domain output (MarketState, Prediction) | Per user + exchange | ❌ Không | Cùng data + khác config = khác output |
| Learning patterns | Per user + exchange | ❌ Không | Không cross-pollution giữa users |

---

## Domain Interfaces

```
Market Domain:
  Input:  RawMarketData + MarketConfig
  Output: MarketState { risk_label, totalRisk, net_direction, direction_label, confidence }

Signal Domain:
  Input:  SymbolData[] + MarketState + SignalConfig
  Output: QualifiedSymbol[] { symbol, score, signalType, reasoning }

Decision Domain:
  Input:  QualifiedSymbol[] + MarketState + DecisionConfig
  Output: Prediction[] { symbol, direction, confidence, entryZone, invalidation, targetPrice, thesisTtl }

Entry Domain:
  Input:  Prediction[] + FreshMarketData + LearningRules + EntryConfig
  Output: OrderReady[] | Skip[]

Position Domain:
  Input:  OpenPosition[] + FreshMarketData + PositionConfig
  Output: PositionAction[] { symbol, action, newStopLoss?, closedPnl? }

Learning Domain:
  Input:  ClosedTrade[] + LearningConfig
  Output: ActivePattern[] + DistilledRule[]
```

---

## Domain Dependency Graph

```
Market ──────┐
              ├──→ Decision ──→ Entry ──→ Exchange
Signal ──────┘                       │
                                     ↓
                              Position (80% PnL)
                                     │
                              On trade close ↓
                                     │
                              Learning ──→ Entry (Tier 0.5)
```

## Files

| File | Content |
|------|---------|
| [market.md](market.md) | Market Domain — L1 Regime + L2 Direction |
| [signal.md](signal.md) | Signal Domain — L3 Gate Scoring |
| [decision.md](decision.md) | Decision Domain — L4 Direction |
| [entry.md](entry.md) | Entry Domain — L5 5-Tier Gate |
| [position.md](position.md) | Position Domain — L6 State Machine |
| [learning.md](learning.md) | Learning Domain — L7 Pattern Counting |
