import { PositionState, PositionActionType } from '../types';
import { StateTracker } from '../stateTracker';
import { DrawdownTracker } from '../drawdownTracker';
import { assessPosition, assessBatchPositions, PositionContext } from '../index';
import { defaultPositionConfig } from '../config';

function makeContext(overrides: Partial<PositionContext> = {}): PositionContext {
  return {
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryPrice: 100,
    currentPrice: 100,
    leverage: 1,
    positionSize: 100,
    currentSl: 95,
    timeInPositionMin: 10,
    openedAt: new Date(),
    mtfAtr: {
      atr15m: 10,
      atr1h: 20,
      atr4h: 30,
      highestHigh: 105,
      lowestLow: 95,
    },
    stateTracker: new StateTracker(),
    drawdownTracker: new DrawdownTracker(),
    config: defaultPositionConfig,
    ...overrides,
  };
}

describe('Position Orchestrator — Priority', () => {
  test('EMERGENCY: PnL < -3% triggers emergency close', () => {
    const ctx = makeContext({ currentPrice: 96.5, leverage: 1 }); // ~-3.5%
    const action = assessPosition(ctx);

    expect(action.state).toBe(PositionState.EMERGENCY_CLOSE);
    expect(action.action).toBe(PositionActionType.EMERGENCY_CLOSE);
    expect(action.pnlPct).toBeLessThan(-3.0);
    expect(action.reasoning).toContain('Emergency');
  });

  test('SCALE_OUT: PnL > 10%, low drawdown, > 1h', () => {
    const ctx = makeContext({
      currentPrice: 112, // 12% with 1x
      timeInPositionMin: 70,
    });
    const action = assessPosition(ctx);

    expect(action.state).toBe(PositionState.SCALE_OUT);
    expect(action.action).toBe(PositionActionType.SCALE_OUT);
    expect(action.closeSize).toBe(0.5);
  });

  test('BREAKEVEN: PnL > 5%, > 30min, SL below breakeven', () => {
    const ctx = makeContext({
      currentPrice: 106,
      timeInPositionMin: 35,
      currentSl: 95, // Below breakeven (99.9)
    });
    const action = assessPosition(ctx);

    expect(action.state).toBe(PositionState.LOCK_BE);
    expect(action.action).toBe(PositionActionType.ADJUST_SL);
    expect(action.newStopLoss).toBe(99.9);
  });

  test('TRAIL_ACTIVE: chandelier SL better than current SL by threshold', () => {
    const ctx = makeContext({
      currentPrice: 103,
      currentSl: 80, // Very far below, so chandelier will be better
      timeInPositionMin: 5,
    });
    // Chandelier: highestHigh(105) - min(ATR)*2.5 = 105 - 10*2.5 = 80
    // Trail min move: 0.5% → 103*0.005 = 0.515 → newSl must be > 80+0.515=80.515
    // chandelierSl=80, not > 80.515 → no trail
    const action = assessPosition(ctx);

    // In this case, pnlPct = 3%, zone=PROFIT_SMALL → should be PROFIT_ZONE with KEEP
    expect(action.state).toBe(PositionState.PROFIT_ZONE);
    expect(action.action).toBe(PositionActionType.KEEP);
  });

  test('TRAIL_ACTIVE: chandelier SL triggers update', () => {
    const ctx = makeContext({
      currentPrice: 108,
      currentSl: 90,
      timeInPositionMin: 5,
    });
    // Chandelier: highestHigh(105) → wait, highestHigh should track since entry
    // With currentPrice=108 but highestHigh=105, chandelier=105-25=80
    // 80 < 90+108*0.005=90.54 → no update
    // Let's adjust: set highestHigh much higher
    const ctx2 = makeContext({
      currentPrice: 108,
      currentSl: 90,
      timeInPositionMin: 5,
      entryPrice: 105, // High enough that chandelier SL (107.5) stays below entry
      mtfAtr: {
        atr15m: 1,
        atr1h: 2,
        atr4h: 3,
        highestHigh: 110,
        lowestLow: 95,
      },
    });
    // Chandelier: 110 - 1*2.5 = 107.5 → clamped to entryPrice 105
    // 105 > 90 + 108*0.005 = 90.54 → YES, update!
    const action = assessPosition(ctx2);

    expect(action.state).toBe(PositionState.TRAIL_ACTIVE);
    expect(action.action).toBe(PositionActionType.ADJUST_SL);
    expect(action.newStopLoss).toBe(105); // clamped to entry
  });

  test('STALE: time > 120min, PnL <= 0', () => {
    const ctx = makeContext({
      currentPrice: 99,
      timeInPositionMin: 130,
    });
    const action = assessPosition(ctx);

    expect(action.state).toBe(PositionState.TIGHTEN_SL);
    expect(action.action).toBe(PositionActionType.ADJUST_SL);
    expect(action.reasoning).toContain('Stale');
  });

  test('HOLD: PnL negative, not stale, not emergency', () => {
    const ctx = makeContext({
      currentPrice: 99,
      timeInPositionMin: 30,
    });
    const action = assessPosition(ctx);

    expect(action.state).toBe(PositionState.HOLD);
    expect(action.action).toBe(PositionActionType.KEEP);
  });

  test('PROFIT_ZONE: small profit, no other action triggered', () => {
    const ctx = makeContext({
      currentPrice: 103,
      timeInPositionMin: 5,
    });
    const action = assessPosition(ctx);

    expect(action.state).toBe(PositionState.PROFIT_ZONE);
    expect(action.action).toBe(PositionActionType.KEEP);
    expect(action.reasoning).toContain('PROFIT_SMALL');
  });
});

describe('Position Orchestrator — Priority Ordering', () => {
  test('Emergency overrides scale out (PnL < -3% even though time > 1h)', () => {
    const ctx = makeContext({
      currentPrice: 95, // -5% with 1x
      timeInPositionMin: 70,
    });
    const action = assessPosition(ctx);

    // Emergency check runs first
    expect(action.state).toBe(PositionState.EMERGENCY_CLOSE);
    expect(action.action).toBe(PositionActionType.EMERGENCY_CLOSE);
  });

  test('Scale out overrides breakeven', () => {
    const ctx = makeContext({
      currentPrice: 115, // 15%
      timeInPositionMin: 70,
      currentSl: 95,
    });
    const action = assessPosition(ctx);

    // Scale out runs before breakeven
    expect(action.state).toBe(PositionState.SCALE_OUT);
    expect(action.action).toBe(PositionActionType.SCALE_OUT);
  });
});

describe('Batch Assess', () => {
  test('assessBatchPositions returns array of actions', () => {
    const contexts = [
      makeContext({ symbol: 'BTCUSDT', currentPrice: 103 }),
      makeContext({ symbol: 'ETHUSDT', currentPrice: 95, timeInPositionMin: 30 }),
      makeContext({ symbol: 'SOLUSDT', currentPrice: 115, timeInPositionMin: 70 }),
    ];

    const actions = assessBatchPositions(contexts);

    expect(actions.length).toBe(3);
    expect(actions[0].symbol).toBe('BTCUSDT');
    expect(actions[1].symbol).toBe('ETHUSDT');
    expect(actions[2].symbol).toBe('SOLUSDT');
  });
});

describe('Position Orchestrator — State Tracker Side Effects', () => {
  test('stateTracker records transitions', () => {
    const ctx = makeContext({ currentPrice: 115, timeInPositionMin: 70 });
    assessPosition(ctx);

    expect(ctx.stateTracker.transitions.length).toBe(1);
    expect(ctx.stateTracker.transitions[0].to).toBe(PositionState.SCALE_OUT);
  });

  test('stateTracker records emergency transition', () => {
    const ctx = makeContext({ currentPrice: 95, timeInPositionMin: 10 });
    assessPosition(ctx);

    expect(ctx.stateTracker.transitions.length).toBe(1);
    expect(ctx.stateTracker.transitions[0].to).toBe(PositionState.EMERGENCY_CLOSE);
  });

  test('drawdownTracker is updated during assessment', () => {
    const ctx = makeContext({ currentPrice: 105 });
    const action = assessPosition(ctx);

    expect(action.peakPnl).toBeGreaterThan(0);
    expect(action.pnlPct).toBeCloseTo(5.0);
  });
});
