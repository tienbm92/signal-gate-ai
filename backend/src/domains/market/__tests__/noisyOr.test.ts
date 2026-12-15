/**
 * Noisy-OR Engine Tests.
 */

import { noisyOr, noisyOrIndependent } from '../noisyOr.js';

describe('noisyOr', () => {
  it('returns 0 when no evidence', () => {
    expect(noisyOr([])).toBe(0);
  });

  it('returns 0 when all probability=0', () => {
    const evidence = [
      { probability: 0, weight: 0.2 },
      { probability: 0, weight: 0.15 },
      { probability: 0, weight: 0.1 },
    ];
    expect(noisyOr(evidence)).toBe(0);
  });

  it('returns 1 when all probability=1 and weight=1', () => {
    const evidence = [
      { probability: 1, weight: 1 },
      { probability: 1, weight: 1 },
    ];
    expect(noisyOr(evidence)).toBeCloseTo(1);
  });

  it('calculates single strong evidence correctly', () => {
    // P=0.8, w=0.2 → 1 - (1 - 0.2*0.8) = 0.16
    const result = noisyOr([{ probability: 0.8, weight: 0.2 }]);
    expect(result).toBeCloseTo(0.16);
  });

  it('combines multiple weak evidence additively', () => {
    // 1 - (1-0.1*0.7)*(1-0.15*0.65)*(1-0.1*0.6)
    const evidence = [
      { probability: 0.7, weight: 0.1 },
      { probability: 0.65, weight: 0.15 },
      { probability: 0.6, weight: 0.1 },
    ];
    const expected = 1 - (1 - 0.1 * 0.7) * (1 - 0.15 * 0.65) * (1 - 0.1 * 0.6);
    expect(noisyOr(evidence)).toBeCloseTo(expected);
  });

  it('clamps probability to [0,1]', () => {
    const result = noisyOr([{ probability: 1.5, weight: 0.5 }]);
    expect(result).toBeCloseTo(1 - (1 - 0.5 * 1)); // clamped to 1
  });

  it('clamps weight to [0,1]', () => {
    const result = noisyOr([{ probability: 0.8, weight: 1.5 }]);
    expect(result).toBeCloseTo(1 - (1 - 1 * 0.8)); // clamped to 1
  });

  it('negative values clamp to 0', () => {
    const result = noisyOr([{ probability: -0.5, weight: -0.3 }]);
    expect(result).toBe(0); // both clamped to 0 → 1 - 1 = 0
  });

  it('7 evidence MFR scenario', () => {
    const evidence = [
      { probability: 0.80, weight: 0.20 }, // regime_type
      { probability: 0.70, weight: 0.15 }, // atr_spike
      { probability: 0.60, weight: 0.10 }, // adx_extreme
      { probability: 0.65, weight: 0.15 }, // volume_anomaly
      { probability: 0.70, weight: 0.15 }, // funding_rate
      { probability: 0.60, weight: 0.10 }, // oi_change
      { probability: 0.65, weight: 0.15 }, // correlation_break
    ];
    const result = noisyOr(evidence);
    expect(result).toBeGreaterThan(0);
    expect(result).toBeLessThan(1);
  });
});

describe('noisyOrIndependent', () => {
  it('returns 0/0/0 when no evidence', () => {
    const result = noisyOrIndependent([], []);
    expect(result).toEqual({ probBullish: 0, probBearish: 0, netDirection: 0 });
  });

  it('bullish only → positive netDirection', () => {
    const result = noisyOrIndependent(
      [{ probability: 0.75, weight: 0.25 }],
      [],
    );
    expect(result.probBullish).toBeGreaterThan(0);
    expect(result.probBearish).toBe(0);
    expect(result.netDirection).toBeGreaterThan(0);
  });

  it('bearish only → negative netDirection', () => {
    const result = noisyOrIndependent(
      [],
      [{ probability: 0.75, weight: 0.25 }],
    );
    expect(result.probBullish).toBe(0);
    expect(result.probBearish).toBeGreaterThan(0);
    expect(result.netDirection).toBeLessThan(0);
  });

  it('both sides → netDirection depends on balance', () => {
    const result = noisyOrIndependent(
      [{ probability: 0.7, weight: 0.25 }],
      [{ probability: 0.7, weight: 0.25 }],
    );
    expect(result.probBullish).toBeCloseTo(result.probBearish);
    expect(result.netDirection).toBeCloseTo(0);
  });
});
