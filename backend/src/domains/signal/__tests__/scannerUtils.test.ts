/**
 * Unit tests for scannerUtils — pure scanner computation utilities
 */

import {
  calculateInvalidationPct,
  mapConfidence,
  chunkArray,
  quickRsi,
  clampInvalidation,
} from '../scannerUtils';

// ─── calculateInvalidationPct ────────────────────────────────────────────

describe('calculateInvalidationPct', () => {
  it('should return 0.05 for zero ATR', () => {
    expect(calculateInvalidationPct(0)).toBeCloseTo(0.05);
  });

  it('should return 0.03 for low ATR', () => {
    expect(calculateInvalidationPct(0.5)).toBeCloseTo(0.03);
  });

  it('should return 0.05 for normal ATR', () => {
    expect(calculateInvalidationPct(2.0)).toBeCloseTo(0.05);
  });

  it('should return 0.08 for high ATR', () => {
    expect(calculateInvalidationPct(4.0)).toBeCloseTo(0.08);
  });
});

// ─── mapConfidence ───────────────────────────────────────────────────────

describe('mapConfidence', () => {
  it('should return HIGH for >= 0.7', () => {
    expect(mapConfidence(0.7)).toBe('HIGH');
    expect(mapConfidence(0.9)).toBe('HIGH');
  });

  it('should return MEDIUM for >= 0.5', () => {
    expect(mapConfidence(0.5)).toBe('MEDIUM');
    expect(mapConfidence(0.69)).toBe('MEDIUM');
  });

  it('should return LOW for < 0.5', () => {
    expect(mapConfidence(0.3)).toBe('LOW');
  });
});

// ─── chunkArray ──────────────────────────────────────────────────────────

describe('chunkArray', () => {
  it('should split array into chunks', () => {
    const result = chunkArray([1, 2, 3, 4, 5], 2);
    expect(result).toEqual([[1, 2], [3, 4], [5]]);
  });

  it('should return single chunk when size >= length', () => {
    const result = chunkArray([1, 2, 3], 5);
    expect(result).toEqual([[1, 2, 3]]);
  });

  it('should return empty array for empty input', () => {
    expect(chunkArray([], 2)).toEqual([]);
  });
});

// ─── quickRsi ────────────────────────────────────────────────────────────

describe('quickRsi', () => {
  it('should return 50 for insufficient data', () => {
    expect(quickRsi([1, 2, 3])).toBe(50);
  });

  it('should return 100 when all gains', () => {
    const prices = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(quickRsi(prices, 14)).toBe(100);
  });

  it('should return 0 when all losses', () => {
    const prices = Array.from({ length: 20 }, (_, i) => 20 - i);
    expect(quickRsi(prices, 14)).toBe(0);
  });
});

// ─── clampInvalidation ───────────────────────────────────────────────────

describe('clampInvalidation', () => {
  it('should clamp to min 3% when too close', () => {
    const result = clampInvalidation(100, 101, 'LONG', 2.0);
    // distance = 1% < 3% → clamp to 100 * 0.97 = 97
    expect(result).toBeCloseTo(97);
  });

  it('should clamp to volatility-based when too far', () => {
    const result = clampInvalidation(100, 80, 'LONG', 2.0);
    // distance = 20% > 8% → clamp to atr-based (2.0 atr → 0.05) → 100 * 0.95 = 95
    expect(result).toBeCloseTo(95);
  });

  it('should return unchanged when within range', () => {
    const result = clampInvalidation(100, 95, 'LONG', 2.0);
    // distance = 5%, between 3-8% → unchanged
    expect(result).toBe(95);
  });

  it('should handle SHORT direction', () => {
    const result = clampInvalidation(100, 101, 'SHORT', 2.0);
    // distance = 1% < 3% → clamp to 100 * 1.03 = 103
    expect(result).toBeCloseTo(103);
  });
});