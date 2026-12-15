/**
 * Unit tests for orderBuilder — entry order construction utilities
 */

import {
  calculateStopLoss,
  calculateTakeProfit,
  getLeverageFromNumericConfidence,
  calculateZoneBuffer,
  calculateNoiseBuffer,
  ABSOLUTE_MAX_SL_PCT,
} from '../orderBuilder';

// ─── calculateStopLoss ──────────────────────────────────────────────────

describe('calculateStopLoss', () => {
  it('should use invalidation level as SL for LONG', () => {
    const result = calculateStopLoss({
      direction: 'LONG',
      currentPrice: 100,
      invalidationLevel: 95,
      gateScore: null,
    });
    // No ATR cap, so SL = invalidation = 95
    expect(result).toBeCloseTo(95);
  });

  it('should use invalidation level as SL for SHORT', () => {
    const result = calculateStopLoss({
      direction: 'SHORT',
      currentPrice: 100,
      invalidationLevel: 105,
      gateScore: null,
    });
    expect(result).toBeCloseTo(105);
  });

  it('should use ATR-based fallback when no invalidation', () => {
    const result = calculateStopLoss({
      direction: 'LONG',
      currentPrice: 100,
      invalidationLevel: null,
      gateScore: null,
      atrPercent: 2.0,
    });
    // calculateSlDistanceFromAtr(2.0) → ~5.0% → SL = 100 * 0.95 = 95
    expect(result).toBeCloseTo(95, 0);
  });

  it('should apply absolute hard cap at 6.5%', () => {
    const result = calculateStopLoss({
      direction: 'LONG',
      currentPrice: 100,
      invalidationLevel: 80, // 20% distance
      gateScore: null,
    });
    // Capped at 6.5% → SL = 100 * 0.935 = 93.5
    expect(result).toBeCloseTo(93.5);
  });

  it('should respect hard cap for SHORT', () => {
    const result = calculateStopLoss({
      direction: 'SHORT',
      currentPrice: 100,
      invalidationLevel: 120, // 20% distance
      gateScore: null,
    });
    expect(result).toBeCloseTo(106.5);
  });

  it('should not cap when within 6.5%', () => {
    const result = calculateStopLoss({
      direction: 'LONG',
      currentPrice: 100,
      invalidationLevel: 95, // 5%
      gateScore: null,
    });
    expect(result).toBeCloseTo(95);
  });
});

// ─── calculateTakeProfit ────────────────────────────────────────────────

describe('calculateTakeProfit', () => {
  it('should use target price when provided', () => {
    const result = calculateTakeProfit('LONG', 100, 110);
    expect(result).toBe(110);
  });

  it('should use 4% default for LONG', () => {
    const result = calculateTakeProfit('LONG', 100, null);
    expect(result).toBeCloseTo(104);
  });

  it('should use 4% default for SHORT', () => {
    const result = calculateTakeProfit('SHORT', 100, null);
    expect(result).toBeCloseTo(96);
  });
});

// ─── getLeverageFromNumericConfidence ───────────────────────────────────

describe('getLeverageFromNumericConfidence', () => {
  it('should return 5x for confidence >= 0.75', () => {
    expect(getLeverageFromNumericConfidence(0.75)).toBe(5);
    expect(getLeverageFromNumericConfidence(0.90)).toBe(5);
  });

  it('should return 4x for confidence >= 0.65', () => {
    expect(getLeverageFromNumericConfidence(0.65)).toBe(4);
    expect(getLeverageFromNumericConfidence(0.74)).toBe(4);
  });

  it('should return 3x for confidence >= 0.55', () => {
    expect(getLeverageFromNumericConfidence(0.55)).toBe(3);
    expect(getLeverageFromNumericConfidence(0.64)).toBe(3);
  });

  it('should return 2x for low confidence', () => {
    expect(getLeverageFromNumericConfidence(0.30)).toBe(2);
  });
});

// ─── calculateZoneBuffer ────────────────────────────────────────────────

describe('calculateZoneBuffer', () => {
  it('should return 0.005 for zero ATR', () => {
    expect(calculateZoneBuffer(0)).toBeCloseTo(0.005);
  });

  it('should return 0.003 for low ATR', () => {
    expect(calculateZoneBuffer(0.5)).toBeCloseTo(0.003);
  });

  it('should return 0.005 for normal ATR', () => {
    expect(calculateZoneBuffer(2.0)).toBeCloseTo(0.005);
  });

  it('should return 0.008 for high ATR', () => {
    expect(calculateZoneBuffer(4.0)).toBeCloseTo(0.008);
  });
});

// ─── calculateNoiseBuffer ───────────────────────────────────────────────

describe('calculateNoiseBuffer', () => {
  it('should return 0.05 for zero ATR', () => {
    expect(calculateNoiseBuffer(0)).toBeCloseTo(0.05);
  });

  it('should return 0.03 for low ATR', () => {
    expect(calculateNoiseBuffer(0.5)).toBeCloseTo(0.03);
  });

  it('should return 0.05 for normal ATR', () => {
    expect(calculateNoiseBuffer(2.0)).toBeCloseTo(0.05);
  });

  it('should return 0.08 for high ATR', () => {
    expect(calculateNoiseBuffer(4.0)).toBeCloseTo(0.08);
  });
});

// ─── Constants ──────────────────────────────────────────────────────────

describe('ABSOLUTE_MAX_SL_PCT', () => {
  it('should be 6.5%', () => {
    expect(ABSOLUTE_MAX_SL_PCT).toBe(0.065);
  });
});