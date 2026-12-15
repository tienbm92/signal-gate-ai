# Capital Management

> Dynamic position sizing, drawdown protection, và risk control cho Signal Gate AI

## Overview

Capital Management module tự động điều chỉnh kích thước position dựa trên:

- **Drawdown tiers** — giảm position khi tài khoản giảm sâu
- **Consecutive loss cooldown** — dừng trade sau chuỗi thua
- **R:R enforcement** — block trades không đủ Risk:Reward
- **Win rate scaling** — adjust theo win rate 7 ngày

## Architecture

```
CapitalManager → evaluate() → CapitalDecision
     ↓                              ↓
PreFlightCheck (R:R + drawdown)  OrderExecutor (dynamic position %)
```

## Configuration

### YAML Config (`trading.yaml` → `safety.capital`)

```yaml
safety:
  capital:
    enabled: true
    max_consecutive_losses: 3     # Dừng sau 3 losses liên tiếp
    cooldown_hours: 4             # Cooldown 4h
    min_risk_reward: 1.5          # Minimum R:R ratio
    scale_with_win_rate: true     # Adjust theo win rate
    drawdown_tiers:
      - drawdown_pct: 5
        position_scale: 0.5      # Giảm 50%
        action: REDUCE
      - drawdown_pct: 10
        position_scale: 0.25     # Giảm 75%
        action: REDUCE
      - drawdown_pct: 15
        position_scale: 0        # DỪNG TRADE
        action: STOP
```

## Drawdown Tiers

| Drawdown | Position Scale | Action | Tier |
|----------|---------------|--------|------|
| < 5%     | 100%          | Normal | NORMAL |
| ≥ 5%     | 50%           | Reduce | REDUCED |
| ≥ 10%    | 25%           | Reduce | REDUCED |
| ≥ 15%    | 0%            | Stop   | STOPPED |

## How It Works

### 1. Pre-Trade Check (PreFlightCheck)

```
R:R ratio check → entry/SL/TP → minimum 1.5:1
Capital state   → drawdown + cooldown + win rate
```

### 2. Position Sizing (OrderExecutor)

```
basePosition = balance × maxPositionPct
               ↓
CapitalManager.evaluate(maxPositionPct)
               ↓
effectivePosition = basePosition × combinedScale
```

### 3. Cooldown Flow

```
3 consecutive losses → 4h cooldown activated
                       ↓
After cooldown → 50% position size (recovery mode)
                       ↓
Next win → reset consecutive losses → full position
```

## API

### `CapitalManager`

```typescript
const cm = new CapitalManager(config?: Partial<CapitalConfig>);

// Update state
cm.updateState({ currentBalance, peakBalance, winRate7d, ... });
cm.recordWin(pnlPct);
cm.recordLoss(pnlPct);

// Evaluate
const decision = cm.evaluate(maxPositionPct);
// → { allowTrade, adjustedPositionPct, tier, reason, factors }

// R:R check
const rr = cm.checkRiskReward(entry, stopLoss, takeProfit, action);
// → { passed, ratio, message }
```

## Files

| File | Role |
|------|------|
| `src/safety/capitalManager.ts` | Core capital management logic |
| `src/types/config.ts` | `CapitalConfig`, `DrawdownTier` types |
| `src/safety/preFlight.ts` | R:R + capital state checks |
| `src/execution/executor.ts` | Dynamic position sizing |
| `src/config/loader.ts` | YAML config parsing |
| `src/memory/database.ts` | `capital_snapshots` table |
| `tests/capitalManager.test.ts` | 30 unit tests |
