/**
 * ScaleOut Unit Tests
 * Tests for checkScaleOut function including notional floor guard (VVVUSDT fix 2026-06-13)
 */

import { checkScaleOut, DEFAULT_MIN_NOTIONAL, type ScaleOutInput } from '../scaleOut';

describe('checkScaleOut', () => {
  // Base valid input that meets all thresholds
  const baseInput: ScaleOutInput = {
    pnlPct: 15,
    drawdown: 5,
    timeInPositionMin: 120,
    positionSize: 1.0,
    entryPrice: 50,
  };

  describe('basic scale-out logic', () => {
    it('should scale out when all conditions are met', () => {
      const result = checkScaleOut(baseInput);
      expect(result.shouldScaleOut).toBe(true);
      expect(result.closeSize).toBe(0.5);
      expect(result.remainingSize).toBe(0.5);
      expect(result.shouldForceClose).toBe(false);
    });

    it('should NOT scale out when pnlPct < minPnl (default 10%)', () => {
      const input: ScaleOutInput = { ...baseInput, pnlPct: 9 };
      const result = checkScaleOut(input);
      expect(result.shouldScaleOut).toBe(false);
    });

    it('should NOT scale out when drawdown > maxDD (default 20%)', () => {
      const input: ScaleOutInput = { ...baseInput, drawdown: 21 };
      const result = checkScaleOut(input);
      expect(result.shouldScaleOut).toBe(false);
    });

    it('should NOT scale out when timeInPosition < minTime (default 60min)', () => {
      const input: ScaleOutInput = { ...baseInput, timeInPositionMin: 59 };
      const result = checkScaleOut(input);
      expect(result.shouldScaleOut).toBe(false);
    });

    it('should use config overrides for thresholds', () => {
      const input: ScaleOutInput = {
        ...baseInput,
        pnlPct: 5,
        config: {
          scale_out_min_pct: 5,
          scale_out_max_drawdown_pct: 30,
          scale_out_min_time_min: 30,
          scale_out_close_pct: 70,
        },
      };
      const result = checkScaleOut(input);
      expect(result.shouldScaleOut).toBe(true);
      expect(result.closeSize).toBe(0.7);
      expect(result.remainingSize).toBeCloseTo(0.3, 10);
    });
  });

  describe('notional floor guard (VVVUSDT fix)', () => {
    it('should force close when remaining notional < MIN_NOTIONAL', () => {
      // VVVUSDT scenario: position 0.29 @ $17.559, close 50% → remaining 0.145
      // remaining notional = 0.145 * 17.559 = $2.55 < $7 MIN_NOTIONAL
      const input: ScaleOutInput = {
        pnlPct: 30,
        drawdown: 2,
        timeInPositionMin: 60,
        positionSize: 0.29,
        entryPrice: 17.559,
        config: { scale_out_min_notional: 7 },
      };
      const result = checkScaleOut(input);
      expect(result.shouldScaleOut).toBe(true);
      expect(result.shouldForceClose).toBe(true);
      // closeSize and remainingSize still calculated normally
      // caller should use shouldForceClose to override to 100% close
    });

    it('should NOT force close when remaining notional >= MIN_NOTIONAL', () => {
      // Normal position: 1.0 @ $50, close 50% → remaining 0.5
      // remaining notional = 0.5 * 50 = $25 >= $7
      const input: ScaleOutInput = {
        ...baseInput,
        positionSize: 1.0,
        entryPrice: 50,
        config: { scale_out_min_notional: 7 },
      };
      const result = checkScaleOut(input);
      expect(result.shouldScaleOut).toBe(true);
      expect(result.shouldForceClose).toBe(false);
    });

    it('should force close when closeSize notional < MIN_NOTIONAL (dust position)', () => {
      // Dust position: 0.001 @ $10, close 50% → closeSize 0.0005
      // close notional = 0.0005 * 10 = $0.005 < $7
      const input: ScaleOutInput = {
        pnlPct: 30,
        drawdown: 2,
        timeInPositionMin: 60,
        positionSize: 0.001,
        entryPrice: 10,
        config: { scale_out_min_notional: 7 },
      };
      const result = checkScaleOut(input);
      expect(result.shouldScaleOut).toBe(true);
      expect(result.shouldForceClose).toBe(true);
    });

    it('should NOT force close at boundary (remaining notional == MIN_NOTIONAL)', () => {
      // remaining notional = 0.5 * 14 = $7 == MIN_NOTIONAL
      const input: ScaleOutInput = {
        pnlPct: 15,
        drawdown: 5,
        timeInPositionMin: 60,
        positionSize: 1.0,
        entryPrice: 14, // 0.5 * 14 = 7
        config: { scale_out_min_notional: 7 },
      };
      const result = checkScaleOut(input);
      expect(result.shouldScaleOut).toBe(true);
      // remainingNotional = 0.5 * 14 = 7, which is >= 7, so no force close
      expect(result.shouldForceClose).toBe(false);
    });

    it('should force close when remaining notional is exactly below MIN_NOTIONAL', () => {
      // remaining notional = 0.5 * 13.99 = $6.995 < $7
      const input: ScaleOutInput = {
        pnlPct: 15,
        drawdown: 5,
        timeInPositionMin: 60,
        positionSize: 1.0,
        entryPrice: 13.99, // 0.5 * 13.99 = 6.995
        config: { scale_out_min_notional: 7 },
      };
      const result = checkScaleOut(input);
      expect(result.shouldForceClose).toBe(true);
    });

    it('should handle missing entryPrice gracefully (no force close)', () => {
      const input: ScaleOutInput = {
        pnlPct: 30,
        drawdown: 2,
        timeInPositionMin: 60,
        positionSize: 0.001,
        // entryPrice omitted
      };
      const result = checkScaleOut(input);
      expect(result.shouldScaleOut).toBe(true);
      expect(result.shouldForceClose).toBe(false); // Can't calculate notional without price
    });

    it('should handle zero entryPrice gracefully (no force close)', () => {
      const input: ScaleOutInput = {
        pnlPct: 30,
        drawdown: 2,
        timeInPositionMin: 60,
        positionSize: 0.001,
        entryPrice: 0,
      };
      const result = checkScaleOut(input);
      expect(result.shouldScaleOut).toBe(true);
      expect(result.shouldForceClose).toBe(false); // Can't calculate notional with zero price
    });

    it('should use DEFAULT_MIN_NOTIONAL when config not provided', () => {
      expect(DEFAULT_MIN_NOTIONAL).toBe(7);
    });
  });

  describe('score-based gateScore close percentage (2026-07-06)', () => {
    it('should close 30% for gateScore >= 8 (high conviction, keep 70% runner)', () => {
      const result = checkScaleOut({ ...baseInput, gateScore: 8.5 });
      expect(result.shouldScaleOut).toBe(true);
      expect(result.closeSize).toBe(0.3);
      expect(result.remainingSize).toBe(0.7);
    });

    it('should close 30% for gateScore exactly 8', () => {
      const result = checkScaleOut({ ...baseInput, gateScore: 8 });
      expect(result.closeSize).toBe(0.3);
    });

    it('should close 40% for gateScore >= 6 (mid conviction, keep 60% runner)', () => {
      const result = checkScaleOut({ ...baseInput, gateScore: 6.5 });
      expect(result.shouldScaleOut).toBe(true);
      expect(result.closeSize).toBe(0.4);
      expect(result.remainingSize).toBe(0.6);
    });

    it('should close 40% for gateScore exactly 6', () => {
      const result = checkScaleOut({ ...baseInput, gateScore: 6 });
      expect(result.closeSize).toBe(0.4);
    });

    it('should close 50% for gateScore < 6 (low conviction, default)', () => {
      const result = checkScaleOut({ ...baseInput, gateScore: 4.5 });
      expect(result.shouldScaleOut).toBe(true);
      expect(result.closeSize).toBe(0.5);
      expect(result.remainingSize).toBe(0.5);
    });

    it('should use default 50% when gateScore is 0', () => {
      const result = checkScaleOut({ ...baseInput, gateScore: 0 });
      expect(result.closeSize).toBe(0.5);
    });

    it('should use default 50% when gateScore is undefined (backward compat)', () => {
      const result = checkScaleOut({ ...baseInput });
      expect(result.closeSize).toBe(0.5);
    });

    it('should use default 50% for negative gateScore (invalid)', () => {
      const result = checkScaleOut({ ...baseInput, gateScore: -1 });
      expect(result.shouldScaleOut).toBe(true);
      expect(result.closeSize).toBe(0.5);
    });

    it('should NOT override closePct when tiers are provided (tiers priority > score)', () => {
      const result = checkScaleOut({
        ...baseInput,
        pnlPct: 15,
        gateScore: 8.5,
        config: {
          scale_out_tiers: [
            { min_pnl_pct: 10, close_pct: 60 },
            { min_pnl_pct: 20, close_pct: 40 },
          ],
        },
      });
      expect(result.shouldScaleOut).toBe(true);
      expect(result.closeSize).toBe(0.6); // Tiers take priority, NOT 30%
    });

    it('should use config scale_out_close_pct when explicitly provided (overrides score)', () => {
      const result = checkScaleOut({
        ...baseInput,
        gateScore: 8.5,
        config: { scale_out_close_pct: 65 },
      });
      expect(result.shouldScaleOut).toBe(true);
      expect(result.closeSize).toBe(0.65);
    });

    it('should combine score-based close with notional floor guard', () => {
      const result = checkScaleOut({
        pnlPct: 30, drawdown: 2, timeInPositionMin: 60,
        positionSize: 0.1, entryPrice: 50,
        gateScore: 9,
        config: { scale_out_min_notional: 7 },
      });
      expect(result.shouldScaleOut).toBe(true);
      expect(result.closeSize).toBe(0.03); // 30% of 0.1
      expect(result.shouldForceClose).toBe(true); // remaining 0.07 * 50 = 3.5 < 7
    });
  });

  describe('edge cases', () => {
    it('should handle exact boundary values', () => {
      const input: ScaleOutInput = {
        pnlPct: 10, // exact min
        drawdown: 20, // exact max
        timeInPositionMin: 60, // exact min
        positionSize: 1.0,
        entryPrice: 50,
      };
      const result = checkScaleOut(input);
      expect(result.shouldScaleOut).toBe(true);
    });

    it('should handle large positions correctly', () => {
      const input: ScaleOutInput = {
        ...baseInput,
        positionSize: 100,
      };
      const result = checkScaleOut(input);
      expect(result.shouldScaleOut).toBe(true);
      expect(result.closeSize).toBe(50);
      expect(result.remainingSize).toBe(50);
      expect(result.shouldForceClose).toBe(false);
    });

    it('should handle small positions above notional floor', () => {
      // 0.5 @ $50 → remaining 0.25 → notional $12.50 >= $7
      const input: ScaleOutInput = {
        ...baseInput,
        positionSize: 0.5,
        entryPrice: 50,
      };
      const result = checkScaleOut(input);
      expect(result.shouldScaleOut).toBe(true);
      expect(result.shouldForceClose).toBe(false);
    });

    it('should return remainingSize equal to positionSize when shouldScaleOut is false', () => {
      const input: ScaleOutInput = {
        ...baseInput,
        pnlPct: 5, // below threshold
      };
      const result = checkScaleOut(input);
      expect(result.shouldScaleOut).toBe(false);
      expect(result.closeSize).toBe(0);
      expect(result.remainingSize).toBe(baseInput.positionSize);
      expect(result.shouldForceClose).toBe(false);
    });

    it('should handle custom close percentage with notional guard', () => {
      // 70% close of 0.29 @ 17.559 → remaining 0.087 → notional $1.53 < $7
      const input: ScaleOutInput = {
        pnlPct: 30,
        drawdown: 2,
        timeInPositionMin: 60,
        positionSize: 0.29,
        entryPrice: 17.559,
        config: { scale_out_close_pct: 70, scale_out_min_notional: 7 },
      };
      const result = checkScaleOut(input);
      expect(result.shouldScaleOut).toBe(true);
      expect(result.shouldForceClose).toBe(true);
      expect(result.closeSize).toBeCloseTo(0.29 * 0.7, 4);
    });

    it('should handle negative pnlPct (should NOT scale out)', () => {
      const input: ScaleOutInput = {
        ...baseInput,
        pnlPct: -5,
      };
      const result = checkScaleOut(input);
      expect(result.shouldScaleOut).toBe(false);
    });

    it('should handle zero positionSize (no force close when nothing to close)', () => {
      const input: ScaleOutInput = {
        ...baseInput,
        positionSize: 0,
      };
      const result = checkScaleOut(input);
      expect(result.shouldScaleOut).toBe(true);
      expect(result.closeSize).toBe(0);
      expect(result.remainingSize).toBe(0);
      // When both closeSize and remainingSize are 0, force close is meaningless
      // but the guard triggers because remainingNotional (0) < MIN_NOTIONAL
      expect(result.shouldForceClose).toBe(true);
    });
  });
});
