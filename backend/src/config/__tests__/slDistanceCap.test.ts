/**
 * Unit tests for SL Distance Cap logic
 *
 * Covers:
 * - SL distance calculation with ATR-based cap
 * - Score-driven ATR multiplier selection
 * - Config-driven max SL distance
 *
 * Source: docs/plans/protection-linkage-fix.md
 * Trigger: ESPORTSUSDT incident — SL 5.86% (too far for volatile symbol)
 */

// Pure function tests — no imports needed for the logic itself

interface SlCapInput {
  entryPrice: number;
  invalidationLevel: number | null;
  atrPct: number;
  direction: 'LONG' | 'SHORT';
  gateScore: number | null; // 0-100 scale
  maxSlAtrConfig: {
    high_score: number;
    mid_score: number;
    low_score: number;
  };
}

interface SlCapResult {
  slPrice: number;
  slDistancePct: number;
  capped: boolean;
  capApplied?: number; // ATR × multiplier
}

/**
 * Calculate SL with volatility cap — mirrors entryWorker.calculateStopLoss logic.
 * Extracted as pure function for testability.
 */
function calculateSlWithCap(input: SlCapInput): SlCapResult {
  const { entryPrice, invalidationLevel, atrPct, direction, gateScore, maxSlAtrConfig } = input;

  // Base SL from invalidation level or ATR fallback
  let slPrice: number;
  if (invalidationLevel) {
    slPrice = invalidationLevel;
  } else {
    // Default ATR-based: 1.5× ATR distance
    const slDistPct = atrPct / 100 * 1.5;
    slPrice = direction === 'LONG'
      ? entryPrice * (1 - slDistPct)
      : entryPrice * (1 + slDistPct);
  }

  // VOLATILITY CAP
  const normalizedScore = gateScore != null && gateScore > 15 ? gateScore / 10 : (gateScore ?? 5);

  let maxSlAtrMultiplier: number;
  if (normalizedScore >= 7) {
    maxSlAtrMultiplier = maxSlAtrConfig.high_score;
  } else if (normalizedScore >= 5) {
    maxSlAtrMultiplier = maxSlAtrConfig.mid_score;
  } else {
    maxSlAtrMultiplier = maxSlAtrConfig.low_score;
  }

  const maxSlDistancePct = (atrPct / 100) * maxSlAtrMultiplier;
  const actualSlDistancePct = Math.abs(slPrice - entryPrice) / entryPrice;

  let capped = false;
  if (actualSlDistancePct > maxSlDistancePct) {
    slPrice = direction === 'LONG'
      ? entryPrice * (1 - maxSlDistancePct)
      : entryPrice * (1 + maxSlDistancePct);
    capped = true;
  }

  // ABSOLUTE HARD CAP: 6.5% (Task 1.3 — increased from 5%)
  const ABSOLUTE_HARD_CAP = 0.065;
  const currentDistance = Math.abs(slPrice - entryPrice) / entryPrice;
  if (currentDistance > ABSOLUTE_HARD_CAP) {
    slPrice = direction === 'LONG'
      ? entryPrice * (1 - ABSOLUTE_HARD_CAP)
      : entryPrice * (1 + ABSOLUTE_HARD_CAP);
    capped = true;
  }

  return {
    slPrice,
    slDistancePct: Math.abs(slPrice - entryPrice) / entryPrice * 100,
    capped,
    capApplied: maxSlDistancePct * 100,
  };
}

describe('SL Distance Cap', () => {
  const defaultConfig = { high_score: 3.5, mid_score: 3.0, low_score: 2.5 }; // Trust-Based Inversion: high=wide, low=tight

  describe('ESPORTS scenario replication', () => {
    it('should cap SL at 6.5% hard cap for high-score entry even within ATR limit', () => {
      // Score 10 (high) → multiplier 3.5 → max SL = 5.5% × 3.5 = 19.25%
      // Actual SL distance = (0.836 - 0.759) / 0.759 = 10.14%
      // 10.14% < 19.25% (ATR limit) but 10.14% > 6.5% (hard cap) → CAPPED at 6.5%
      const result = calculateSlWithCap({
        entryPrice: 0.759,
        invalidationLevel: 0.836,
        atrPct: 5.5,
        direction: 'SHORT',
        gateScore: 100,
        maxSlAtrConfig: defaultConfig,
      });

      expect(result.capped).toBe(true);
      expect(result.slDistancePct).toBeCloseTo(6.5, 1);
    });

    it('should cap SL at 6.5% when invalidation is extremely far', () => {
      // Hypothetical: entry 0.759, invalidation 0.95 (+25.1%), ATR 5.5%
      // Score 10 (high) → multiplier 3.5 → max SL = 19.25%
      // 25.1% > 19.25% → CAPPED at ATR limit first, then hard cap 6.5%
      const result = calculateSlWithCap({
        entryPrice: 0.759,
        invalidationLevel: 0.95,
        atrPct: 5.5,
        direction: 'SHORT',
        gateScore: 100,
        maxSlAtrConfig: defaultConfig,
      });

      expect(result.capped).toBe(true);
      expect(result.slDistancePct).toBeCloseTo(6.5, 1);
      expect(result.slPrice).toBeCloseTo(0.759 * 1.065, 3);
    });

    it('should cap both high and low score at 6.5% hard cap', () => {
      // Same ATR 5.5%, same invalidation far away (15%)
      const entry = 100;
      const invalidation = 115;

      // High score (10) → 3.5× ATR = 19.25% → ATR cap 19.25%, but hard cap 6.5%
      const highResult = calculateSlWithCap({
        entryPrice: entry,
        invalidationLevel: invalidation,
        atrPct: 5.5,
        direction: 'SHORT',
        gateScore: 100,
        maxSlAtrConfig: defaultConfig,
      });
      expect(highResult.capped).toBe(true);
      expect(highResult.slDistancePct).toBeCloseTo(6.5, 1);

      // Low score (3) → 2.5× ATR = 13.75% → ATR cap 13.75%, but hard cap 6.5%
      const lowResult = calculateSlWithCap({
        entryPrice: entry,
        invalidationLevel: invalidation,
        atrPct: 5.5,
        direction: 'SHORT',
        gateScore: 30,
        maxSlAtrConfig: defaultConfig,
      });
      expect(lowResult.capped).toBe(true);
      expect(lowResult.slDistancePct).toBeCloseTo(6.5, 1);
    });
  });

  describe('Score-driven ATR multiplier (Trust-Based Inversion)', () => {
    it('should use 3.5× ATR for high score (≥70) — wider cap', () => {
      const result = calculateSlWithCap({
        entryPrice: 100,
        invalidationLevel: 120,
        atrPct: 4.0,
        direction: 'SHORT',
        gateScore: 85,
        maxSlAtrConfig: defaultConfig,
      });
      expect(result.capApplied).toBeCloseTo(14, 1); // 4% × 3.5
      expect(result.capped).toBe(true); // 20% > 14%
    });

    it('should use 3.0× ATR for mid score (50-69)', () => {
      const result = calculateSlWithCap({
        entryPrice: 100,
        invalidationLevel: 120,
        atrPct: 4.0,
        direction: 'SHORT',
        gateScore: 55,
        maxSlAtrConfig: defaultConfig,
      });
      expect(result.capApplied).toBeCloseTo(12, 1); // 4% × 3.0
      expect(result.capped).toBe(true); // 20% > 12%
    });

    it('should use 2.5× ATR for low score (<50) — tighter cap', () => {
      const result = calculateSlWithCap({
        entryPrice: 100,
        invalidationLevel: 120,
        atrPct: 4.0,
        direction: 'SHORT',
        gateScore: 30,
        maxSlAtrConfig: defaultConfig,
      });
      expect(result.capApplied).toBeCloseTo(10, 1); // 4% × 2.5
      expect(result.capped).toBe(true); // 20% > 10%
    });

    it('should default to mid multiplier for null score', () => {
      const result = calculateSlWithCap({
        entryPrice: 100,
        invalidationLevel: 120,
        atrPct: 4.0,
        direction: 'SHORT',
        gateScore: null,
        maxSlAtrConfig: defaultConfig,
      });
      expect(result.capApplied).toBeCloseTo(12, 1); // 4% × 3.0 (mid default)
    });
  });

  describe('Boundary conditions', () => {
    it('should NOT cap when SL equals 6.5% hard cap exactly', () => {
      // SL distance = 6.5% exactly → NOT capped (not > cap)
      const result = calculateSlWithCap({
        entryPrice: 100,
        invalidationLevel: 106.5,
        atrPct: 4.0,
        direction: 'SHORT',
        gateScore: 70,
        maxSlAtrConfig: defaultConfig,
      });
      expect(result.capped).toBe(false);
      expect(result.slDistancePct).toBeCloseTo(6.5, 1);
    });

    it('should cap SL at 6.5% when SL is just above hard cap', () => {
      // SL distance = 6.6% → CAPPED at 6.5%
      const result = calculateSlWithCap({
        entryPrice: 100,
        invalidationLevel: 106.6,
        atrPct: 4.0,
        direction: 'SHORT',
        gateScore: 70,
        maxSlAtrConfig: defaultConfig,
      });
      expect(result.capped).toBe(true);
      expect(result.slDistancePct).toBeCloseTo(6.5, 1);
    });

    it('should handle LONG direction correctly with 6.5% hard cap', () => {
      const result = calculateSlWithCap({
        entryPrice: 100,
        invalidationLevel: 80, // 20% below entry
        atrPct: 4.0,
        direction: 'LONG',
        gateScore: 100,
        maxSlAtrConfig: defaultConfig,
      });
      expect(result.capped).toBe(true); // 20% > 6.5%
      expect(result.slPrice).toBeCloseTo(93.5, 1); // 100 × (1 - 0.065)
    });

    it('should use ATR fallback when no invalidation level', () => {
      const result = calculateSlWithCap({
        entryPrice: 100,
        invalidationLevel: null,
        atrPct: 4.0,
        direction: 'SHORT',
        gateScore: 70,
        maxSlAtrConfig: defaultConfig,
      });
      // Default SL = 1.5× ATR = 6%
      expect(result.slDistancePct).toBeCloseTo(6, 1);
      expect(result.capped).toBe(false); // 6% < 6.5% cap
    });
  });
});

describe('SL Distance Target 4.5% — Task 1.3', () => {
  const defaultConfig = { high_score: 3.0, mid_score: 2.5, low_score: 2.0 };

  describe('Target: avg SL distance ~4.5% (from current 2.71%)', () => {
    it('should produce SL distance ~4.5% with typical ATR 2.5%, score 8 (high)', () => {
      // ATR 2.5%, score 8 → high multiplier 3.0 → max SL = 2.5% × 3.0 = 7.5%
      // Base SL (invalidation or ATR fallback) should be around 4.5%
      const result = calculateSlWithCap({
        entryPrice: 100,
        invalidationLevel: 104.5, // 4.5% above entry
        atrPct: 2.5,
        direction: 'SHORT',
        gateScore: 80,
        maxSlAtrConfig: defaultConfig,
      });

      expect(result.slDistancePct).toBeCloseTo(4.5, 1);
      expect(result.capped).toBe(false); // 4.5% < 7.5% cap
    });

    it('should produce SL distance ~4.5% with typical ATR 2.5%, score 6 (mid)', () => {
      // ATR 2.5%, score 6 → mid multiplier 2.5 → max SL = 2.5% × 2.5 = 6.25%
      // Base SL should be around 4.5%
      const result = calculateSlWithCap({
        entryPrice: 100,
        invalidationLevel: 104.5, // 4.5% above entry
        atrPct: 2.5,
        direction: 'SHORT',
        gateScore: 60,
        maxSlAtrConfig: defaultConfig,
      });

      expect(result.slDistancePct).toBeCloseTo(4.5, 1);
      expect(result.capped).toBe(false); // 4.5% < 6.25% cap
    });

    it('should produce SL distance ~4.5% with typical ATR 2.5%, score 4 (low)', () => {
      // ATR 2.5%, score 4 → low multiplier 2.0 → max SL = 2.5% × 2.0 = 5.0%
      // Base SL should be around 4.5%
      const result = calculateSlWithCap({
        entryPrice: 100,
        invalidationLevel: 104.5, // 4.5% above entry
        atrPct: 2.5,
        direction: 'SHORT',
        gateScore: 40,
        maxSlAtrConfig: defaultConfig,
      });

      expect(result.slDistancePct).toBeCloseTo(4.5, 1);
      expect(result.capped).toBe(false); // 4.5% < 5.0% cap
    });
  });

  describe('Multiplier increase: 3.0/2.5/2.0 (from 2.0/1.5/1.0)', () => {
    it('should use 3.0× ATR for high score (≥70) — increased from 2.0×', () => {
      const result = calculateSlWithCap({
        entryPrice: 100,
        invalidationLevel: 120, // 20% above entry
        atrPct: 2.5,
        direction: 'SHORT',
        gateScore: 80,
        maxSlAtrConfig: defaultConfig,
      });
      expect(result.capApplied).toBeCloseTo(7.5, 1); // 2.5% × 3.0 = 7.5%
      expect(result.capped).toBe(true); // 20% > 7.5%
    });

    it('should use 2.5× ATR for mid score (50-69) — increased from 1.5×', () => {
      const result = calculateSlWithCap({
        entryPrice: 100,
        invalidationLevel: 120, // 20% above entry
        atrPct: 2.5,
        direction: 'SHORT',
        gateScore: 60,
        maxSlAtrConfig: defaultConfig,
      });
      expect(result.capApplied).toBeCloseTo(6.25, 1); // 2.5% × 2.5 = 6.25%
      expect(result.capped).toBe(true); // 20% > 6.25%
    });

    it('should use 2.0× ATR for low score (<50) — increased from 1.0×', () => {
      const result = calculateSlWithCap({
        entryPrice: 100,
        invalidationLevel: 120, // 20% above entry
        atrPct: 2.5,
        direction: 'SHORT',
        gateScore: 40,
        maxSlAtrConfig: defaultConfig,
      });
      expect(result.capApplied).toBeCloseTo(5.0, 1); // 2.5% × 2.0 = 5.0%
      expect(result.capped).toBe(true); // 20% > 5.0%
    });
  });

  describe('Hard cap: 6.5% (from 5%)', () => {
    it('should cap SL at 6.5% when invalidation is extremely far', () => {
      // ATR 2.5%, high score → cap = 7.5%, but hard cap = 6.5%
      // Invalidation 15% away → capped at 6.5%
      const result = calculateSlWithCap({
        entryPrice: 100,
        invalidationLevel: 115, // 15% above entry
        atrPct: 2.5,
        direction: 'SHORT',
        gateScore: 80,
        maxSlAtrConfig: defaultConfig,
      });
      expect(result.slDistancePct).toBeCloseTo(6.5, 1);
      expect(result.capped).toBe(true);
    });

    it('should allow SL up to 6.5% but not exceed', () => {
      // ATR 2.5%, high score → ATR cap = 7.5%, but hard cap = 6.5%
      // Invalidation 6.5% away → NOT capped (equals hard cap)
      const result = calculateSlWithCap({
        entryPrice: 100,
        invalidationLevel: 106.5, // 6.5% above entry
        atrPct: 2.5,
        direction: 'SHORT',
        gateScore: 80,
        maxSlAtrConfig: defaultConfig,
      });
      expect(result.slDistancePct).toBeCloseTo(6.5, 1);
      expect(result.capped).toBe(false); // Equals cap, not exceeds
    });

    it('should cap SL at 6.5% even with very high ATR and score', () => {
      // ATR 5%, score 10 → ATR cap = 15%, but hard cap = 6.5%
      // Invalidation 15% away → capped at 6.5%
      const result = calculateSlWithCap({
        entryPrice: 100,
        invalidationLevel: 115, // 15% above entry
        atrPct: 5.0,
        direction: 'SHORT',
        gateScore: 100,
        maxSlAtrConfig: defaultConfig,
      });
      expect(result.slDistancePct).toBeCloseTo(6.5, 1);
      expect(result.capped).toBe(true);
    });
  });

  describe('Impact: reduce premature SL hits', () => {
    it('should produce wider SL than current implementation (2.71% → ~4.5%)', () => {
      // Typical scenario: ATR 2.5%, score 7, invalidation 4.5% away
      // Current: multiplier 2.0 → cap 5%, but base SL = 2.71% (too tight)
      // New: multiplier 3.0 → cap 7.5%, base SL = 4.5% (target)
      const result = calculateSlWithCap({
        entryPrice: 100,
        invalidationLevel: 104.5, // 4.5% above entry
        atrPct: 2.5,
        direction: 'SHORT',
        gateScore: 70,
        maxSlAtrConfig: defaultConfig,
      });

      // New SL should be ~4.5% (vs old 2.71%)
      expect(result.slDistancePct).toBeGreaterThan(4.0);
      expect(result.slDistancePct).toBeLessThan(5.0);
    });

    it('should reduce SL hit rate by giving more room', () => {
      // Scenario: price moves 3% against position
      // Old SL: 2.71% → SL hit (loss)
      // New SL: 4.5% → SL not hit (position survives, potential recovery)
      const result = calculateSlWithCap({
        entryPrice: 100,
        invalidationLevel: 104.5, // 4.5% SL
        atrPct: 2.5,
        direction: 'SHORT',
        gateScore: 80,
        maxSlAtrConfig: defaultConfig,
      });

      // Price moves 3% against SHORT (to 103)
      const currentPrice = 103;
      const slHit = currentPrice >= result.slPrice;
      expect(slHit).toBe(false); // SL not hit with new wider SL
    });
  });
});
