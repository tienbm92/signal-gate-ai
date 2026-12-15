/**
 * Unit tests for slGuardianUtils — pure trailing/peak computation
 */

import {
  calculateDynamicMultiplier,
  applyDistanceMultiplier,
  updatePeakPrice,
  getRawPnlPct,
} from '../slGuardianUtils';

// ─── calculateDynamicMultiplier ──────────────────────────────────────────

describe('calculateDynamicMultiplier', () => {
  it('should return 1.0 when no drawdown', () => {
    expect(calculateDynamicMultiplier(0, 0, 2.0)).toBe(1.0);
  });

  it('should return 1.2 for drawdown < 10%', () => {
    const m = calculateDynamicMultiplier(10, 0.5, 2.0);
    expect(m).toBe(1.2);
  });

  it('should return 1.0 for drawdown < 30%', () => {
    const m = calculateDynamicMultiplier(10, 2, 2.0);
    expect(m).toBe(1.0);
  });

  it('should return 0.7 for drawdown < 60%', () => {
    const m = calculateDynamicMultiplier(10, 5, 2.0);
    expect(m).toBe(0.7);
  });

  it('should return 0.4 for drawdown >= 60%', () => {
    const m = calculateDynamicMultiplier(10, 7, 2.0);
    expect(m).toBe(0.4);
  });

  it('should boost multiplier for high ATR', () => {
    const m = calculateDynamicMultiplier(10, 2, 4.0);
    expect(m).toBeCloseTo(1.15);
  });

  it('should reduce multiplier for low ATR', () => {
    const m = calculateDynamicMultiplier(10, 2, 0.5);
    expect(m).toBeCloseTo(0.9);
  });

  it('should clamp to [0.3, 1.5]', () => {
    expect(calculateDynamicMultiplier(10, 8, 4.0)).toBeCloseTo(0.46); // 0.4 * 1.15 = 0.46
    expect(calculateDynamicMultiplier(10, 0.5, 4.0)).toBeCloseTo(1.38); // 1.2 * 1.15 = 1.38
  });
});

// ─── applyDistanceMultiplier ─────────────────────────────────────────────

describe('applyDistanceMultiplier', () => {
  it('should return unchanged when multiplier is 1.0', () => {
    expect(applyDistanceMultiplier('LONG', 95, 100, 1.0)).toBe(95);
  });

  it('should tighten SL for LONG with multiplier < 1', () => {
    // distance = (100-95)/100 = 0.05, new = 0.05 * 0.5 = 0.025
    // new SL = 100 * (1-0.025) = 97.5
    const result = applyDistanceMultiplier('LONG', 95, 100, 0.5);
    expect(result).toBeCloseTo(97.5);
  });

  it('should widen SL for LONG with multiplier > 1', () => {
    const result = applyDistanceMultiplier('LONG', 95, 100, 1.2);
    expect(result).toBeCloseTo(94);
  });

  it('should work for SHORT', () => {
    const result = applyDistanceMultiplier('SHORT', 105, 100, 0.5);
    expect(result).toBeCloseTo(102.5);
  });
});

// ─── updatePeakPrice ─────────────────────────────────────────────────────

describe('updatePeakPrice', () => {
  it('should update peak for LONG when price higher', () => {
    expect(updatePeakPrice('LONG', 110, 100)).toBe(110);
  });

  it('should keep peak for LONG when price lower', () => {
    expect(updatePeakPrice('LONG', 90, 100)).toBe(100);
  });

  it('should update peak for SHORT when price lower', () => {
    expect(updatePeakPrice('SHORT', 90, 100)).toBe(90);
  });

  it('should keep peak for SHORT when price higher', () => {
    expect(updatePeakPrice('SHORT', 110, 100)).toBe(100);
  });
});

// ─── getRawPnlPct ────────────────────────────────────────────────────────

describe('getRawPnlPct', () => {
  it('should divide by leverage', () => {
    expect(getRawPnlPct(10, 4)).toBe(2.5);
  });

  it('should default to leverage 1', () => {
    expect(getRawPnlPct(10, 0)).toBe(10);
  });

  it('should handle negative PnL', () => {
    expect(getRawPnlPct(-5, 2)).toBe(-2.5);
  });
});