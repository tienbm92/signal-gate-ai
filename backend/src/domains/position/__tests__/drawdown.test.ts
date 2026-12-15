import { DrawdownTracker, type DrawdownState } from '../drawdownTracker';
import { isStale } from '../staleDetector';
import { calculatePnlPct, calculatePnlZone } from '../pnlZoneCalculator';

describe('DrawdownTracker', () => {
  test('initial state has zero peak and current', () => {
    const tracker = new DrawdownTracker();
    const state = tracker.getState();
    expect(state.peakPnl).toBe(0);
    expect(state.currentPnl).toBe(0);
    expect(state.drawdown).toBe(0);
  });

  test('peak increases as PnL rises', () => {
    const tracker = new DrawdownTracker();
    tracker.update(2.0);
    expect(tracker.getState().peakPnl).toBe(2.0);

    tracker.update(5.0);
    expect(tracker.getState().peakPnl).toBe(5.0);

    tracker.update(8.0);
    expect(tracker.getState().peakPnl).toBe(8.0);
  });

  test('peak only increases — never decreases', () => {
    const tracker = new DrawdownTracker();
    tracker.update(10.0);
    expect(tracker.getState().peakPnl).toBe(10.0);

    tracker.update(5.0);
    expect(tracker.getState().peakPnl).toBe(10.0); // Peak stays at 10

    tracker.update(3.0);
    expect(tracker.getState().peakPnl).toBe(10.0);
  });

  test('drawdown calculation', () => {
    const tracker = new DrawdownTracker();
    tracker.update(10.0); // Peak = 10
    const state1 = tracker.update(8.0);       // Current = 8
    expect(state1.drawdown).toBeCloseTo(20.0); // (10-8)/10*100 = 20%

    const state2 = tracker.update(5.0);       // Current = 5
    expect(state2.drawdown).toBeCloseTo(50.0); // (10-5)/10*100 = 50%
  });

  test('drawdown is 0 when at peak', () => {
    const tracker = new DrawdownTracker();
    tracker.update(10.0);
    const state = tracker.update(10.0);
    expect(state.drawdown).toBe(0);
  });

  test('drawdown is 0 when peak is 0', () => {
    const tracker = new DrawdownTracker();
    const state = tracker.update(-2.0);
    expect(state.drawdown).toBe(0); // peakPnl stays 0, drawdown = 0
  });

  test('reset clears state', () => {
    const tracker = new DrawdownTracker();
    tracker.update(10.0);
    tracker.update(5.0);
    tracker.reset();

    const state = tracker.getState();
    expect(state.peakPnl).toBe(0);
    expect(state.currentPnl).toBe(0);
    expect(state.drawdown).toBe(0);
  });

  test('full scenario: profit → pullback → new peak', () => {
    const tracker = new DrawdownTracker();

    tracker.update(3.0);
    expect(tracker.getState()).toMatchObject({ peakPnl: 3, currentPnl: 3, drawdown: 0 });

    tracker.update(7.0);
    expect(tracker.getState()).toMatchObject({ peakPnl: 7, currentPnl: 7, drawdown: 0 });

    tracker.update(4.0);
    const state2 = tracker.getState();
    expect(state2.drawdown).toBeCloseTo(42.86, 2);

    tracker.update(10.0);
    const state3 = tracker.getState();
    expect(state3.drawdown).toBe(0);
  });
});

describe('Stale Detector', () => {
  test('not stale when time is short', () => {
    expect(isStale(30, -1.0)).toBe(false);
    expect(isStale(60, 0)).toBe(false);
  });

  test('not stale when profitable', () => {
    expect(isStale(150, 2.0)).toBe(false);
  });

  test('stale when time > 120min and PnL <= 0', () => {
    expect(isStale(121, 0)).toBe(true);
    expect(isStale(150, -1.0)).toBe(true);
  });

  test('boundary: exactly 120min is not stale', () => {
    expect(isStale(120, 0)).toBe(false);
  });

  test('boundary: PnL > 0 at high time is not stale', () => {
    expect(isStale(200, 0.1)).toBe(false);
  });

  test('custom maxTime config', () => {
    expect(isStale(70, 0, { stale_max_time_min: 60 })).toBe(true);
    expect(isStale(50, 0, { stale_max_time_min: 60 })).toBe(false);
  });
});

describe('PnL Calculator', () => {
  describe('calculatePnlPct — LONG', () => {
    test('price up 1% with 1x leverage = 1%', () => {
      expect(calculatePnlPct(100, 101, 'LONG', 1)).toBeCloseTo(1.0);
    });

    test('price up 2% with 5x leverage = 10%', () => {
      expect(calculatePnlPct(100, 102, 'LONG', 5)).toBeCloseTo(10.0);
    });

    test('price down 1% with 3x leverage = -3%', () => {
      expect(calculatePnlPct(100, 99, 'LONG', 3)).toBeCloseTo(-3.0);
    });

    test('price unchanged = 0%', () => {
      expect(calculatePnlPct(100, 100, 'LONG', 5)).toBe(0);
    });
  });

  describe('calculatePnlPct — SHORT', () => {
    test('price down 1% with 1x leverage = 1%', () => {
      expect(calculatePnlPct(100, 99, 'SHORT', 1)).toBeCloseTo(1.0);
    });

    test('price down 2% with 5x leverage = 10%', () => {
      expect(calculatePnlPct(100, 98, 'SHORT', 5)).toBeCloseTo(10.0);
    });

    test('price up 1% with 3x leverage = -3%', () => {
      expect(calculatePnlPct(100, 101, 'SHORT', 3)).toBeCloseTo(-3.0);
    });

    test('price unchanged = 0%', () => {
      expect(calculatePnlPct(100, 100, 'SHORT', 5)).toBe(0);
    });
  });

  describe('calculatePnlZone', () => {
    test('EMERGENCY: PnL < -3%', () => {
      expect(calculatePnlZone(-5.0)).toBe('EMERGENCY');
      expect(calculatePnlZone(-3.1)).toBe('EMERGENCY');
    });

    test('LOSS: -3% <= PnL < 0%', () => {
      expect(calculatePnlZone(-2.9)).toBe('LOSS');
      expect(calculatePnlZone(-0.1)).toBe('LOSS');
    });

    test('BREAK_EVEN: 0% <= PnL < 2%', () => {
      expect(calculatePnlZone(0)).toBe('BREAK_EVEN');
      expect(calculatePnlZone(1.9)).toBe('BREAK_EVEN');
    });

    test('PROFIT_SMALL: 2% <= PnL < 5%', () => {
      expect(calculatePnlZone(2.0)).toBe('PROFIT_SMALL');
      expect(calculatePnlZone(4.9)).toBe('PROFIT_SMALL');
    });

    test('PROFIT_MEDIUM: 5% <= PnL < 10%', () => {
      expect(calculatePnlZone(5.0)).toBe('PROFIT_MEDIUM');
      expect(calculatePnlZone(9.9)).toBe('PROFIT_MEDIUM');
    });

    test('PROFIT_LARGE: PnL >= 10%', () => {
      expect(calculatePnlZone(10.0)).toBe('PROFIT_LARGE');
      expect(calculatePnlZone(20.0)).toBe('PROFIT_LARGE');
    });

    test('custom config overrides', () => {
      expect(calculatePnlZone(-2.0, { emergency_close_pnl_pct: -1.0 })).toBe('EMERGENCY');
      expect(calculatePnlZone(1.0, { profit_zone_min_pct: 3.0 })).toBe('BREAK_EVEN');
    });
  });
});
