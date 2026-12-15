/**
 * Unit tests for Entry Threshold Resolver — score-driven entry threshold adjustments
 *
 * FIXED LOGIC (Phase 3, 2026-05-25):
 * - High gate score (7-10) → 0 adjustment (KHÔNG giảm ngưỡng)
 * - Mid gate score (5-6.9) → +5 adjustment (khó hơn chút)
 * - Low gate score (3-4.9) → +15 adjustment (rất chặt)
 * - Score < 3 → fallback +10
 * - Null/undefined → fallback +10
 *
 * OLD (WRONG) logic was: high → -10 (easier entry for high conviction — backwards!)
 */

import { getEntryThresholdAdjustment, reloadEntryThresholds } from '../entryThresholdResolver';

describe('getEntryThresholdAdjustment — FIXED', () => {
  beforeEach(() => {
    reloadEntryThresholds(); // ensure fresh config load
  });

  describe('high conviction (score 7-10)', () => {
    it('score 10 → 0 adjustment (KHÔNG giảm ngưỡng)', () => {
      const result = getEntryThresholdAdjustment(10);
      expect(result.tier).toBe('high');
      expect(result.adjustment).toBe(0);
      expect(result.adjustedThreshold).toBe(0);
      expect(result.gateScore).toBe(10);
    });

    it('score 8.5 → 0 adjustment', () => {
      const result = getEntryThresholdAdjustment(8.5);
      expect(result.tier).toBe('high');
      expect(result.adjustment).toBe(0);
    });

    it('score 7.0 → 0 adjustment', () => {
      const result = getEntryThresholdAdjustment(7.0);
      expect(result.tier).toBe('high');
      expect(result.adjustment).toBe(0);
    });
  });

  describe('mid conviction (score 5-6.9)', () => {
    it('score 6.9 → +5 adjustment (stricter)', () => {
      const result = getEntryThresholdAdjustment(6.9);
      expect(result.tier).toBe('mid');
      expect(result.adjustment).toBe(5);
    });

    it('score 5.5 → +5 adjustment', () => {
      const result = getEntryThresholdAdjustment(5.5);
      expect(result.tier).toBe('mid');
      expect(result.adjustment).toBe(5);
    });

    it('score 5.0 → +5 adjustment', () => {
      const result = getEntryThresholdAdjustment(5.0);
      expect(result.tier).toBe('mid');
      expect(result.adjustment).toBe(5);
    });
  });

  describe('low conviction (score 3-4.9)', () => {
    it('score 4.9 → +15 adjustment', () => {
      const result = getEntryThresholdAdjustment(4.9);
      expect(result.tier).toBe('low');
      expect(result.adjustment).toBe(15);
    });

    it('score 3.5 → +15 adjustment', () => {
      const result = getEntryThresholdAdjustment(3.5);
      expect(result.tier).toBe('low');
      expect(result.adjustment).toBe(15);
    });

    it('score 3.0 → +15 adjustment', () => {
      const result = getEntryThresholdAdjustment(3.0);
      expect(result.tier).toBe('low');
      expect(result.adjustment).toBe(15);
    });
  });

  describe('very low score (below 3)', () => {
    it('score 2.0 → fallback +10 adjustment', () => {
      const result = getEntryThresholdAdjustment(2.0);
      expect(result.tier).toBe('fallback');
      expect(result.adjustment).toBe(10); // fallbackAdjustment(10)
    });

    it('score 0.5 → fallback +10 adjustment', () => {
      const result = getEntryThresholdAdjustment(0.5);
      expect(result.tier).toBe('fallback');
      expect(result.adjustment).toBe(10);
    });
  });

  describe('null/undefined', () => {
    it('null → fallback +10', () => {
      const result = getEntryThresholdAdjustment(null);
      expect(result.tier).toBe('fallback');
      expect(result.adjustment).toBe(10);
    });

    it('undefined → fallback +10', () => {
      const result = getEntryThresholdAdjustment(undefined);
      expect(result.tier).toBe('fallback');
      expect(result.adjustment).toBe(10);
    });
  });

  describe('reason string', () => {
    it('high score has descriptive reason', () => {
      const result = getEntryThresholdAdjustment(8);
      expect(result.reason).toContain('High conviction');
      expect(result.reason).toContain('0');
    });

    it('mid score has descriptive reason', () => {
      const result = getEntryThresholdAdjustment(6);
      expect(result.reason).toContain('Mid conviction');
      expect(result.reason).toContain('+5');
    });

    it('low score has descriptive reason', () => {
      const result = getEntryThresholdAdjustment(4);
      expect(result.reason).toContain('Low conviction');
      expect(result.reason).toContain('+15');
    });
  });

  describe('integration: entry score calculation', () => {
    it('gate score 9 + adjustment 0 + base 50 = threshold 50 → PASS nếu entryScore (90) >= 50', () => {
      // entryScore = gateScore * 10 = 90, threshold = 50 + 0 = 50 → PASS
      const adj = getEntryThresholdAdjustment(9);
      const baseThreshold = 50;
      const effectiveThreshold = baseThreshold + adj.adjustment;
      const entryScore = 9 * 10;
      expect(entryScore).toBeGreaterThanOrEqual(effectiveThreshold);
    });

    it('gate score 6 + adjustment 5 + base 50 = threshold 55 → PASS nếu entryScore (60) >= 55', () => {
      // entryScore = 60, threshold = 50 + 5 = 55 → PASS (có buffer 5 điểm)
      const adj = getEntryThresholdAdjustment(6);
      const baseThreshold = 50;
      const effectiveThreshold = baseThreshold + adj.adjustment;
      const entryScore = 6 * 10;
      expect(entryScore).toBeGreaterThanOrEqual(effectiveThreshold);
      expect(entryScore - effectiveThreshold).toBe(5); // buffer
    });

    it('gate score 4 + adjustment 15 + base 50 = threshold 65 → FAIL nếu entryScore (40) < 65', () => {
      // entryScore = 40, threshold = 50 + 15 = 65 → FAIL (chặn low-quality)
      const adj = getEntryThresholdAdjustment(4);
      const baseThreshold = 50;
      const effectiveThreshold = baseThreshold + adj.adjustment;
      const entryScore = 4 * 10;
      expect(entryScore).toBeLessThan(effectiveThreshold);
    });
  });
});
