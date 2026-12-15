/**
 * Unit tests for thesis-confirmed BE lock (Fix 1, 2026-07-06)
 *
 * Verifies that calculateBreakeven() skips BE lock when thesis is explicitly invalid.
 * Run: npx jest --testPathPattern='breakeven-thesis'
 */

import { calculateBreakeven } from '../breakeven';

describe('calculateBreakeven — thesis-confirmed BE lock (Fix 1)', () => {
  const baseInput = {
    pnlPct: 3.0,
    timeInPositionMin: 20,
    entryPrice: 100,
    currentSl: 95,
    feePct: 0.1,
    side: 'LONG' as const,
  };

  // =========================================================================
  // thesisValid = false → skip BE lock
  // =========================================================================
  it('should skip BE lock when thesisValid is false', () => {
    const result = calculateBreakeven({ ...baseInput, thesisValid: false });
    expect(result.shouldMove).toBe(false);
  });

  it('should skip BE lock even when PnL + time thresholds are met, if thesisValid is false', () => {
    const result = calculateBreakeven({
      ...baseInput,
      pnlPct: 5.0,
      timeInPositionMin: 60,
      thesisValid: false,
    });
    expect(result.shouldMove).toBe(false);
  });

  it('should skip BE lock for SHORT with thesisValid false', () => {
    const result = calculateBreakeven({
      ...baseInput,
      side: 'SHORT',
      thesisValid: false,
    });
    expect(result.shouldMove).toBe(false);
  });

  // =========================================================================
  // thesisValid = true → allow BE lock (normal behavior)
  // =========================================================================
  it('should allow BE lock when thesisValid is true', () => {
    const result = calculateBreakeven({ ...baseInput, thesisValid: true });
    expect(result.shouldMove).toBe(true);
  });

  it('should allow BE lock for SHORT when thesisValid is true', () => {
    const result = calculateBreakeven({
      ...baseInput,
      side: 'SHORT',
      entryPrice: 100,
      currentSl: 105,
      thesisValid: true,
    });
    expect(result.shouldMove).toBe(true);
  });

  // =========================================================================
  // thesisValid = undefined → no effect (backward compatible)
  // =========================================================================
  it('should allow BE lock when thesisValid is undefined (default behavior)', () => {
    const result = calculateBreakeven(baseInput);
    expect(result.shouldMove).toBe(true);
  });

  it('should work normally with only gateScore and no thesisValid', () => {
    const result = calculateBreakeven({
      ...baseInput,
      gateScore: 85,
    });
    expect(result.shouldMove).toBe(true);
  });

  // =========================================================================
  // Combined: thesisValid + gateScore
  // =========================================================================
  it('should skip BE lock when thesisValid is false, even with high gateScore', () => {
    const result = calculateBreakeven({
      ...baseInput,
      pnlPct: 5.0,
      gateScore: 90,
      thesisValid: false,
    });
    expect(result.shouldMove).toBe(false);
  });
});
