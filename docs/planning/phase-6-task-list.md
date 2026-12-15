# Phase 6: Position Domain (L6 State Machine) — 80% PnL

## Mục tiêu
Implement Position Domain hoàn chỉnh: 8-state state machine, MTF Chandelier trailing, peak drawdown tracking, SL Guardian, scale out logic.

## Tài liệu BẮT BUỘC đọc trước
- `docs/index.md` — Docs index, AI Routing Guide, System Vision, Component Mapping, Build & Run

## Phụ thuộc
- Phase 1 (types), Phase 2 (position config schema)

## Docs tham chiếu
- `docs/architecture/domains/position.md` — L6 State Machine spec
- `docs/architecture/position/index.md` — Position management detail (state machine, trailing, breakeven, scale out)
- `docs/architecture/scoring-system/layer6.md` — L6 detail
- `docs/database/index.md` — positions, trades, trade_details tables

## Tasks

### State Machine Core

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 1 | State definitions | State Machine | — | `backend/src/domains/position/types.ts` | 8 states: NEW, HOLD, PROFIT_ZONE, TRAIL_ACTIVE, LOCK_BE, TIGHTEN_SL, SCALE_OUT, EMERGENCY_CLOSE | `docs/architecture/position/index.md` (State machine ASCII) |
| 2 | State transition validator | State Machine | — | `backend/src/domains/position/stateMachine.ts` | Validate allowed transitions, block illegal transitions | `docs/architecture/domains/position.md` (states & transitions) |
| 3 | State tracker | State Machine | — | `backend/src/domains/position/stateTracker.ts` | Track current state per position, transition history | `docs/architecture/domains/position.md` (StateTracker) |

### PnL & Drawdown

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 4 | PnL zone calculator | State Machine | — | `backend/src/domains/position/pnlZoneCalculator.ts` | PnL % → zone: < -3% emergency, -3→+2% hold, +2→+5% profit, >+5% lock_be | `docs/architecture/domains/position.md` (PnL zones) |
| 5 | Peak drawdown tracker | State Machine | — | `backend/src/domains/position/drawdownTracker.ts` | Track peak PnL, calculate drawdown from peak | `docs/architecture/domains/position.md` (PeakDrawdownTracker) |
| 6 | Stale detector | State Machine | — | `backend/src/domains/position/staleDetector.ts` | > 2h no profit → TIGHTEN_SL flag | `docs/architecture/domains/position.md` (StaleDetector) |

### SL Guardian

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 7 | MTF Chandelier calculator | State Machine | — | `backend/src/domains/position/slGuardian.ts` | LONG: highestHigh - ATR×multiplier, SHORT: lowestLow + ATR×multiplier, min(ATR_15m, ATR_1h, ATR_4h) | `docs/architecture/position/index.md` (MTF Chandelier) |
| 8 | Trailing update rules | State Machine | — | `backend/src/domains/position/trailingRules.ts` | Only move SL in profit direction, minimum move threshold (0.1%), strategy-based multiplier | `docs/architecture/position/index.md` (Trailing Update Rules) |
| 9 | Breakeven logic | State Machine | — | `backend/src/domains/position/breakeven.ts` | Trigger: PnL > 5% AND time > 30min → SL = entry + fee | `docs/architecture/position/index.md` (Breakeven Logic) |
| 10 | Scale out logic | State Machine | — | `backend/src/domains/position/scaleOut.ts` | Trigger: PnL > 10% AND DD < 20% AND time > 1h → close 50%, move SL to entry | `docs/architecture/position/index.md` (Scale Out Logic) |
| 11 | Emergency close logic | State Machine | — | `backend/src/domains/position/emergencyClose.ts` | Trigger: PnL < -3% → force close immediately | `docs/architecture/position/index.md` (Emergency Close Logic) |

### Orchestrator

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 12 | Position orchestrator | State Machine | — | `backend/src/domains/position/index.ts` | Pipeline: track state → calc PnL zone → check drawdown → SL/trail → emit action | `docs/architecture/domains/position.md` (6 sub-components) |

### Quality Control

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|------|----------|---------------|
| 13 | **Quality Check: State machine transitions** | — | `backend/src/domains/position/__tests__/stateMachine.test.ts` | Test tất cả valid transitions pass, invalid transitions blocked, edge cases (NEW → EMERGENCY_CLOSE) | `docs/architecture/position/index.md` (state machine ASCII diagram) |
| 14 | **Quality Check: SL Guardian math** | — | `backend/src/domains/position/__tests__/slGuardian.test.ts` | Test MTF Chandelier formula (LONG/SHORT), trailing only moves profit direction, breakeven threshold, scale out conditions | `docs/architecture/scoring-system/layer6.md` (formulas, decision matrix) |
| 15 | **Quality Check: Drawdown & PnL** | — | `backend/src/domains/position/__tests__/drawdown.test.ts` | Test peak tracking, drawdown calculation, stale detection | `docs/architecture/domains/position.md` (PnL zones) |
| 16 | **Quality Check: Compile** | — | `npx tsc --noEmit` → 0 errors | — |
