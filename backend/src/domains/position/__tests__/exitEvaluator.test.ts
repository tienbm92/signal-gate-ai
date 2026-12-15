/**
 * Unit tests for exitEvaluator — pure exit pipeline computation
 */

import {
  isStopLossHit,
  isTakeProfitHit,
  calculatePnlPercent,
  calculateDrawdown,
  calculatePeakPnl,
  shouldTimeBasedExit,
  shouldEnterRecoveryMode,
  isPnlCritical,
  getExitPriority,
  EMERGENCY_PNL_THRESHOLD,
} from '../exitEvaluator';

// ─── SL/TP ───────────────────────────────────────────────────────────────

describe('isStopLossHit', () => {
  it('should return true for LONG when price <= SL', () => {
    expect(isStopLossHit('LONG', 95, 94)).toBe(true);
    expect(isStopLossHit('LONG', 95, 95)).toBe(true);
  });

  it('should return false for LONG when price > SL', () => {
    expect(isStopLossHit('LONG', 95, 96)).toBe(false);
  });

  it('should return true for SHORT when price >= SL', () => {
    expect(isStopLossHit('SHORT', 105, 106)).toBe(true);
    expect(isStopLossHit('SHORT', 105, 105)).toBe(true);
  });

  it('should return false for SHORT when price < SL', () => {
    expect(isStopLossHit('SHORT', 105, 104)).toBe(false);
  });
});

describe('isTakeProfitHit', () => {
  it('should return true for LONG when price >= TP', () => {
    expect(isTakeProfitHit('LONG', 110, 111)).toBe(true);
  });

  it('should return false for LONG when price < TP', () => {
    expect(isTakeProfitHit('LONG', 110, 109)).toBe(false);
  });

  it('should return true for SHORT when price <= TP', () => {
    expect(isTakeProfitHit('SHORT', 90, 89)).toBe(true);
  });
});

// ─── PnL ─────────────────────────────────────────────────────────────────

describe('calculatePnlPercent', () => {
  it('should calculate positive PnL for LONG', () => {
    // (110-100)/100 * 100 * 3 = 30%
    expect(calculatePnlPercent('LONG', 100, 110, 3)).toBeCloseTo(30);
  });

  it('should calculate negative PnL for LONG', () => {
    expect(calculatePnlPercent('LONG', 100, 95, 3)).toBeCloseTo(-15);
  });

  it('should calculate PnL for SHORT', () => {
    // (100-90)/100 * 100 * 3 = 30%
    expect(calculatePnlPercent('SHORT', 100, 90, 3)).toBeCloseTo(30);
  });

  it('should return 0 for zero price', () => {
    expect(calculatePnlPercent('LONG', 0, 100, 3)).toBe(0);
  });
});

// ─── Drawdown ────────────────────────────────────────────────────────────

describe('calculateDrawdown', () => {
  it('should calculate drawdown from peak', () => {
    expect(calculateDrawdown(10, 5)).toBeCloseTo(5);
  });

  it('should clamp negative peak to 0', () => {
    expect(calculateDrawdown(-5, -10)).toBeCloseTo(10);
  });

  it('should return 0 when PnL equals peak', () => {
    expect(calculateDrawdown(5, 5)).toBeCloseTo(0);
  });
});

describe('calculatePeakPnl', () => {
  it('should return new peak when higher', () => {
    expect(calculatePeakPnl(5, 10)).toBe(10);
  });

  it('should keep existing peak when lower', () => {
    expect(calculatePeakPnl(10, 5)).toBe(10);
  });

  it('should clamp negative to 0', () => {
    expect(calculatePeakPnl(-5, -3)).toBe(0);
  });
});

// ─── Time-based exit ─────────────────────────────────────────────────────

describe('shouldTimeBasedExit', () => {
  it('should return true when time exceeded', () => {
    expect(shouldTimeBasedExit(500, 0)).toBe(true);
  });

  it('should return false when within time', () => {
    expect(shouldTimeBasedExit(100, 0)).toBe(false);
  });

  it('should return false when PnL too negative', () => {
    expect(shouldTimeBasedExit(500, -5)).toBe(false);
  });
});

// ─── Recovery ────────────────────────────────────────────────────────────

describe('shouldEnterRecoveryMode', () => {
  it('should enter recovery when PnL below threshold', () => {
    expect(shouldEnterRecoveryMode(-5, 3)).toBe(true);
  });

  it('should not enter when PnL above threshold', () => {
    expect(shouldEnterRecoveryMode(-2, 3)).toBe(false);
  });
});

describe('isPnlCritical', () => {
  it('should return true below -10%', () => {
    expect(isPnlCritical(-10.5)).toBe(true);
  });

  it('should return false at -10%', () => {
    expect(isPnlCritical(-10)).toBe(false);
  });

  it('should return false above -10%', () => {
    expect(isPnlCritical(-5)).toBe(false);
  });
});

// ─── Exit Priority ───────────────────────────────────────────────────────

describe('getExitPriority', () => {
  it('should return priority for known reasons', () => {
    expect(getExitPriority('STOP_LOSS')).toBe(9);
    expect(getExitPriority('EMERGENCY_CUT')).toBe(8);
    expect(getExitPriority('TAKE_PROFIT')).toBe(0); // not in map
  });

  it('should return 0 for unknown reasons', () => {
    expect(getExitPriority('UNKNOWN')).toBe(0);
  });
});

// ─── Constants ───────────────────────────────────────────────────────────

describe('EMERGENCY_PNL_THRESHOLD', () => {
  it('should be -10%', () => {
    expect(EMERGENCY_PNL_THRESHOLD).toBe(-10.0);
  });
});