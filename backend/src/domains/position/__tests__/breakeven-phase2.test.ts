/**
 * Tests for Phase 2 breakeven logic.
 * Validates breakeven thresholds based on entry score.
 */

import { calculateBreakeven, type BreakevenInput } from '../breakeven';

describe('calculateBreakeven — Phase 2', () => {
  const baseInput: BreakevenInput = {
    entryPrice: 100,
    currentSl: 95,
    side: 'LONG',
    feePct: 0.1,
  };

  describe('high confidence (score >= 75) → 0.8% PnL + 5min', () => {
    it('should trigger at 0.8% PnL + 5min for score 80', () => {
      const result = calculateBreakeven({
        ...baseInput,
        pnlPct: 0.8,
        timeInPositionMin: 5,
        gateScore: 80,
      });
      expect(result.shouldMove).toBe(true);
    });

    it('should trigger at 0.7% PnL for score 80', () => {
      const result = calculateBreakeven({
        ...baseInput,
        pnlPct: 0.7,
        timeInPositionMin: 15,
        gateScore: 80,
      });
      expect(result.shouldMove).toBe(false);
    });

    it('should NOT trigger at 4min for score 80 (time check)', () => {
      const result = calculateBreakeven({
        ...baseInput,
        pnlPct: 2.0,
        timeInPositionMin: 4,
        gateScore: 80,
      });
      expect(result.shouldMove).toBe(false);
    });
  });

  describe('medium-high confidence (score 60-74) → 1.0% PnL + 5min', () => {
    it('should trigger at 1.0% PnL + 5min for score 65', () => {
      const result = calculateBreakeven({
        ...baseInput,
        pnlPct: 1.0,
        timeInPositionMin: 5,
        gateScore: 65,
      });
      expect(result.shouldMove).toBe(true);
    });

    it('should NOT trigger at 0.9% PnL for score 65', () => {
      const result = calculateBreakeven({
        ...baseInput,
        pnlPct: 0.9,
        timeInPositionMin: 15,
        gateScore: 65,
      });
      expect(result.shouldMove).toBe(false);
    });
  });

  describe('low-medium confidence (score 40-59) → 1.2% PnL + 5min', () => {
    it('should trigger at 1.2% PnL + 5min for score 50', () => {
      const result = calculateBreakeven({
        ...baseInput,
        pnlPct: 1.2,
        timeInPositionMin: 5,
        gateScore: 50,
      });
      expect(result.shouldMove).toBe(true);
    });

    it('should NOT trigger at 1.1% PnL for score 50', () => {
      const result = calculateBreakeven({
        ...baseInput,
        pnlPct: 1.1,
        timeInPositionMin: 20,
        gateScore: 50,
      });
      expect(result.shouldMove).toBe(false);
    });

    it('should NOT trigger at 4min for score 50 (time check)', () => {
      const result = calculateBreakeven({
        ...baseInput,
        pnlPct: 3.0,
        timeInPositionMin: 4,
        gateScore: 50,
      });
      expect(result.shouldMove).toBe(false);
    });
  });

  describe('very low confidence (score 1-39) → 1.5% PnL + 5min', () => {
    it('should trigger at 1.5% PnL + 5min for score 30', () => {
      const result = calculateBreakeven({
        ...baseInput,
        pnlPct: 1.5,
        timeInPositionMin: 5,
        gateScore: 30,
      });
      expect(result.shouldMove).toBe(true);
    });

    it('should NOT trigger at 1.4% PnL for score 30', () => {
      const result = calculateBreakeven({
        ...baseInput,
        pnlPct: 1.4,
        timeInPositionMin: 20,
        gateScore: 30,
      });
      expect(result.shouldMove).toBe(false);
    });
  });

  describe('no gate score → default 1.0% PnL + 5min', () => {
    it('should trigger at 1.0% PnL + 5min when gateScore is undefined', () => {
      const result = calculateBreakeven({
        ...baseInput,
        pnlPct: 1.0,
        timeInPositionMin: 5,
      });
      expect(result.shouldMove).toBe(true);
    });

    it('should NOT trigger at 0.9% PnL when gateScore is undefined', () => {
      const result = calculateBreakeven({
        ...baseInput,
        pnlPct: 0.9,
        timeInPositionMin: 20,
      });
      expect(result.shouldMove).toBe(false);
    });
  });

  describe('config overrides', () => {
    it('config lock_breakeven_min_pct overrides score-based threshold', () => {
      const result = calculateBreakeven({
        ...baseInput,
        pnlPct: 4.0,
        timeInPositionMin: 20,
        gateScore: 80,
        config: { lock_breakeven_min_pct: 5.0 },
      });
      expect(result.shouldMove).toBe(false); // 4.0 < 5.0 config override
    });

    it('does NOT trigger below config threshold even with high score', () => {
      const result = calculateBreakeven({
        ...baseInput,
        pnlPct: 0.7,
        timeInPositionMin: 30,
        gateScore: 90,
      });
      expect(result.shouldMove).toBe(false); // 0.7 < 0.8 threshold for score >= 75
    });
  });
});
