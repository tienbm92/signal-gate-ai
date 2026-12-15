# VVVUSDT Profit Protection Loop — Fix Task List

## Root Cause Analysis
VVVUSDT position (0.29 SHORT @ 17.559) was repeatedly scale-out'd 9 times until dust (0.000625), because:
- **Profit Protection** triggered every cycle (30.96% peak ≥ 30% threshold)
- **No notional floor check** — 50% of 0.29 = 0.145 → notional $2.54 < Binance $5 minimum → reduceOnly rejected
- **Flag timing bug** — `profitProtected` set AFTER scale-out, not BEFORE → re-trigger in same cycle
- **Escalation bypass** — Profit Protection bypassed thesis escalation (state=SCALE_OUT → force close remainder)
- **forceCloseIfEmpty threshold** — hardcoded `0.0001` wrong for low-price symbols

## Task List

### Task 1: Notional Floor Guard (scaleOut.ts + exitManagerV3.ts)
- `checkScaleOut()`: Accept `entryPrice` and `minNotional`, check if `remainingSize * entryPrice >= minNotional`
- If remaining would be below minimum → return `shouldForceClose = true`
- `executeScaleOut()`: Check notional before placing order; if remaining < min, force close 100%

### Task 2: Profit Protection — Set Flag BEFORE Scale-Out (positionWorkerV3.ts)
- Move `profitProtected = true` to BEFORE `executeScaleOut()` call
- Add `profitProtected` to state check in evaluatePositionStates

### Task 3: Profit Protection — Escalation (positionWorkerV3.ts)
- If `position.state === 'SCALE_OUT'` → skip scale-out, force close remainder
- This aligns with thesis escalation logic already in place

### Task 4: forceCloseIfEmpty — Notional-Based (positionWorkerV3.ts)
- Replace hardcoded `0.0001` with `remaining * entryPrice < minNotional` check

### Task 5: Unit Tests
- 100% coverage for all modified functions
- Tests for: notional floor, profit protection escalation, forceCloseIfEmpty notional check

### Task 6: Build + Restart
- Build TypeScript
- Restart system with new code
