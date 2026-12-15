# VVVUSDT Profit Protection Loop — Fix Plan

## Root Cause
Recovered position VVVUSDT (0.29 SHORT @ 17.559) triggered 9 consecutive scale-outs in 20 minutes, reducing position from 0.29 → 0.000625 (dust). Total: ~0.46 USDT fees wasted.

## Tasks

### Task 1: Notional Floor Guard (exitManagerV3 + scaleOut.ts)
- **Before** any scale-out, check: `remainingSize * entryPrice >= MIN_NOTIONAL` (default $7)
- If remaining would fall below minimum → force close 100% instead of 50% scale-out
- Also validate `closeSize * entryPrice >= MIN_NOTIONAL` — otherwise the order itself will fail

### Task 2: Profit Protection — Set Flag BEFORE Scale-Out (positionWorkerV3.ts)
- Current flow: executeScaleOut → then set profitProtected → race condition
- Fix: Set `profitProtected = true` BEFORE calling executeScaleOut

### Task 3: Profit Protection — Escalation for SCALE_OUT State (positionWorkerV3.ts)
- Current: Profit Protection skips `state === 'SCALE_OUT'` block but triggers independently
- Fix: If `position.state === 'SCALE_OUT'`, skip scale-out entirely (thesis escalation logic handles it)
- Add: `recentScaleOuts` cooldown check in profit protection flow

### Task 4: forceCloseIfEmpty — Notional-Based Threshold (positionWorkerV3.ts)
- Current: `remaining <= 0.0001` hardcoded — wrong for low-price symbols
- Fix: `remaining * entryPrice < MIN_NOTIONAL` → force CLOSED

### Task 5: SLGuardian — Skip Already Force-Closed Positions
- After ReconcileWorker marks MISSING_ON_EXCHANGE / CLOSE_FAILED, SLGuardian should skip

## Verification
- 100% unit test coverage for all modified functions
- Build + restart system with new code
