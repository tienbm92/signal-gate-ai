/**
 * Position domain orchestrator.
 * Combines all sub-components to assess positions and emit PositionAction[].
 * Source: docs/architecture/domains/position.md
 */

import { PositionState, PositionActionType, PositionAction } from './types.js';
import { StateTracker, StateTransitionRecord } from './stateTracker.js';
import { calculatePnlZone, calculatePnlPct } from './pnlZoneCalculator.js';
import { DrawdownTracker } from './drawdownTracker.js';
import { isStale } from './staleDetector.js';
import { calculateChandelierSL, type MtfAtrData } from './slGuardian.js';
import { shouldUpdateSl } from './trailingRules.js';
import { calculateBreakeven } from './breakeven.js';
import { checkScaleOut } from './scaleOut.js';
import { checkEmergencyClose } from './emergencyClose.js';
import { PositionConfig } from './config.js';

export interface PositionContext {
  symbol: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  currentPrice: number;
  leverage: number;
  positionSize: number;    // In contracts
  currentSl: number;
  timeInPositionMin: number;
  openedAt: Date;
  mtfAtr: MtfAtrData;
  stateTracker: StateTracker;
  drawdownTracker: DrawdownTracker;
  gateScore?: number;      // Gate score at entry (0-10) for trust-based exit decisions
  config: PositionConfig;
}

export function assessPosition(ctx: PositionContext): PositionAction {
  const pnlPct = calculatePnlPct(ctx.entryPrice, ctx.currentPrice, ctx.side, ctx.leverage);
  const ddState = ctx.drawdownTracker.update(pnlPct);
  const zone = calculatePnlZone(pnlPct, ctx.config.states);

  // Emergency check (highest priority)
  const emergency = checkEmergencyClose(pnlPct, ctx.config.states?.emergency_close_pnl_pct);
  if (emergency.shouldEmergencyClose) {
    ctx.stateTracker.transition(PositionState.EMERGENCY_CLOSE, ctx.currentPrice, pnlPct, 'Emergency: PnL < -3%');
    return {
      symbol: ctx.symbol,
      state: PositionState.EMERGENCY_CLOSE,
      action: PositionActionType.EMERGENCY_CLOSE,
      pnlPct,
      peakPnl: ddState.peakPnl,
      drawdown: ddState.drawdown,
      timeInPosition: ctx.timeInPositionMin,
      reasoning: 'Emergency close: PnL below threshold',
    };
  }

  // Scale out check
  const scaleOut = checkScaleOut({
    pnlPct,
    drawdown: ddState.drawdown,
    timeInPositionMin: ctx.timeInPositionMin,
    positionSize: ctx.positionSize,
    gateScore: ctx.gateScore,
    config: ctx.config.states,
  });
  if (scaleOut.shouldScaleOut) {
    ctx.stateTracker.transition(PositionState.SCALE_OUT, ctx.currentPrice, pnlPct, 'Scale out: PnL > 10%');
    return {
      symbol: ctx.symbol,
      state: PositionState.SCALE_OUT,
      action: PositionActionType.SCALE_OUT,
      closeSize: scaleOut.closeSize / ctx.positionSize,
      pnlPct,
      peakPnl: ddState.peakPnl,
      drawdown: ddState.drawdown,
      timeInPosition: ctx.timeInPositionMin,
      reasoning: `Scale out: close ${(scaleOut.closeSize / ctx.positionSize * 100).toFixed(0)}%`,
    };
  }

  // Breakeven check
  const be = calculateBreakeven({
    pnlPct,
    timeInPositionMin: ctx.timeInPositionMin,
    entryPrice: ctx.entryPrice,
    currentSl: ctx.currentSl,
    feePct: 0.1,
    side: ctx.side,
    config: ctx.config.states,
  });
  if (be.shouldMove) {
    ctx.stateTracker.transition(PositionState.LOCK_BE, ctx.currentPrice, pnlPct, 'Breakeven');
    return {
      symbol: ctx.symbol,
      state: PositionState.LOCK_BE,
      action: PositionActionType.ADJUST_SL,
      newStopLoss: be.newSl,
      pnlPct,
      peakPnl: ddState.peakPnl,
      drawdown: ddState.drawdown,
      timeInPosition: ctx.timeInPositionMin,
      reasoning: 'Breakeven: SL moved to entry',
    };
  }

  // Trailing check
  const chandelierSl = calculateChandelierSL(
    ctx.side,
    ctx.mtfAtr,
    ctx.config.trailing?.chandelier_atr_multiplier,
  );
  const trailCheck = shouldUpdateSl(
    ctx.side,
    ctx.currentSl,
    chandelierSl,
    ctx.currentPrice,
    ctx.entryPrice,
    ctx.config.trailing?.trail_min_move_pct,
  );
  if (trailCheck.shouldUpdate) {
    ctx.stateTracker.transition(PositionState.TRAIL_ACTIVE, ctx.currentPrice, pnlPct, 'Trail');
    return {
      symbol: ctx.symbol,
      state: PositionState.TRAIL_ACTIVE,
      action: PositionActionType.ADJUST_SL,
      newStopLoss: trailCheck.updatedSl,
      pnlPct,
      peakPnl: ddState.peakPnl,
      drawdown: ddState.drawdown,
      timeInPosition: ctx.timeInPositionMin,
      reasoning: `Trail: SL updated to ${trailCheck.updatedSl.toFixed(2)}`,
    };
  }

  // Stale check
  if (isStale(ctx.timeInPositionMin, pnlPct, ctx.config.states)) {
    ctx.stateTracker.transition(PositionState.TIGHTEN_SL, ctx.currentPrice, pnlPct, 'Stale');
    return {
      symbol: ctx.symbol,
      state: PositionState.TIGHTEN_SL,
      action: PositionActionType.ADJUST_SL,
      pnlPct,
      peakPnl: ddState.peakPnl,
      drawdown: ddState.drawdown,
      timeInPosition: ctx.timeInPositionMin,
      reasoning: 'Stale position: no profit for extended period',
    };
  }

  // Default: keep/hold
  const newState = pnlPct > 0 ? PositionState.PROFIT_ZONE : PositionState.HOLD;
  if (ctx.stateTracker.state !== newState) {
    ctx.stateTracker.transition(newState, ctx.currentPrice, pnlPct, zone);
  }
  return {
    symbol: ctx.symbol,
    state: newState,
    action: PositionActionType.KEEP,
    pnlPct,
    peakPnl: ddState.peakPnl,
    drawdown: ddState.drawdown,
    timeInPosition: ctx.timeInPositionMin,
    reasoning: `Hold: ${zone}`,
  };
}

// Batch assess multiple positions
export function assessBatchPositions(contexts: PositionContext[]): PositionAction[] {
  return contexts.map(assessPosition);
}

// Re-exports
export { StateTracker, type StateTransitionRecord } from './stateTracker.js';
export { isValidTransition, StateTransitionError, getAllowedTransitions } from './stateMachine.js';
export { calculatePnlPct, calculatePnlZone } from './pnlZoneCalculator.js';
export { DrawdownTracker, type DrawdownState } from './drawdownTracker.js';
export { calculateChandelierSL, type MtfAtrData } from './slGuardian.js';
export { checkEmergencyClose } from './emergencyClose.js';
export { checkScaleOut, type ScaleOutResult } from './scaleOut.js';
export { calculateBreakeven } from './breakeven.js';
export { shouldUpdateSl } from './trailingRules.js';
export { isStale } from './staleDetector.js';
export * from './types.js';
export { PositionConfig } from './config.js';
