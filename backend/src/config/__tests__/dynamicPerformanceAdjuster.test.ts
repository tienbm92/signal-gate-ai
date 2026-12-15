/**
 * Unit tests for Dynamic Performance Adjuster — tier matching logic (AND logic)
 *
 * Tests the tier matching logic extracted from getPerformanceAdjustment.
 * Verifies: ALL metrics must qualify for a tier (AND logic), not ANY (OR logic).
 *
 * FIXED 2026-06-07: Changed from OR logic (any metric matches → tier) to AND logic
 * (all metrics must qualify → tier). Previous bug: WR 47% + 4 consec losses matched
 * "excellent" tier because OR logic let consec losses trigger the match.
 */

import { describe, it, expect } from '@jest/globals';

// Tier config mirrors score-config.json → dynamicAdjustments.performanceTiers.tiers
interface TestTier {
  label: string;
  wrMin: number;
  consecLossMax: number;
  dailyPnlPctMin: number;
  scoreBoost: number;
  sizeMultiplier: number;
  leverageMultiplier: number;
}

const TIERS: TestTier[] = [
  { label: 'excellent', wrMin: 0.58, consecLossMax: 2, dailyPnlPctMin: 0.0, scoreBoost: -10, sizeMultiplier: 1.2, leverageMultiplier: 1.1 },
  { label: 'good', wrMin: 0.50, consecLossMax: 3, dailyPnlPctMin: -1.0, scoreBoost: -5, sizeMultiplier: 1.1, leverageMultiplier: 1.0 },
  { label: 'normal', wrMin: 0.42, consecLossMax: 4, dailyPnlPctMin: -3.0, scoreBoost: 0, sizeMultiplier: 1.0, leverageMultiplier: 1.0 },
  { label: 'warning', wrMin: 0.35, consecLossMax: 5, dailyPnlPctMin: -5.0, scoreBoost: 10, sizeMultiplier: 0.7, leverageMultiplier: 0.8 },
  { label: 'poor', wrMin: 0.25, consecLossMax: 7, dailyPnlPctMin: -8.0, scoreBoost: 20, sizeMultiplier: 0.4, leverageMultiplier: 0.6 },
  { label: 'critical', wrMin: 0.00, consecLossMax: 99, dailyPnlPctMin: -999, scoreBoost: 999, sizeMultiplier: 0.3, leverageMultiplier: 0.3 },
];

/**
 * Simulates the AND logic tier matching from dynamicPerformanceAdjuster.ts
 */
function matchTier(
  wr24h: number,
  consecLosses: number,
  dailyPnlPct: number,
  tiers: TestTier[],
): TestTier {
  for (const tier of tiers) {
    const wrQualifies = wr24h >= tier.wrMin;
    const consecQualifies = consecLosses <= tier.consecLossMax;
    const pnlQualifies = dailyPnlPct >= tier.dailyPnlPctMin;
    if (wrQualifies && consecQualifies && pnlQualifies) {
      return tier;
    }
  }
  // Fallback: worst tier
  return tiers[tiers.length - 1];
}

/**
 * Simulates the OLD (WRONG) OR logic for comparison
 */
function matchTierOld(wr24h: number, consecLosses: number, dailyPnlPct: number, tiers: TestTier[]): TestTier {
  for (const tier of tiers) {
    const wrMatches = wr24h <= tier.wrMin;
    const consecMatches = consecLosses > tier.consecLossMax;
    const pnlMatches = dailyPnlPct < tier.dailyPnlPctMin;
    if (wrMatches || consecMatches || pnlMatches) {
      return tier;
    }
  }
  // Fallback
  return tiers.find(t => t.label === 'normal') || tiers[tiers.length - 1];
}

describe('Performance Tier Matching — AND Logic (Fixed)', () => {
  describe('Bug reproduction: OR logic vs AND logic', () => {
    it('should NOT match excellent with WR 47% + 4 consec losses (OR logic bug)', () => {
      // Real scenario from logs: WR 47%, 4 consec losses, daily -0.2%
      const oldResult = matchTierOld(0.47, 4, -0.2, TIERS);
      // OLD (WRONG): OR logic matches excellent because 4 > 0 (consecMatches)
      expect(oldResult.label).toBe('excellent'); // Bug confirmed
      expect(oldResult.scoreBoost).toBe(-10); // Rewards bad performance!
    });

    it('should match normal with WR 47% + 4 consec losses (AND logic fix)', () => {
      const newResult = matchTier(0.47, 4, -0.2, TIERS);
      // WR 47% >= 0.58? NO → fail excellent
      // WR 47% >= 0.50? NO → fail good
      // WR 47% >= 0.42? YES, consecLosses 4 <= 4? YES, daily -0.2 >= -3.0? YES → normal
      expect(newResult.label).toBe('normal');
      expect(newResult.scoreBoost).toBe(0); // Neutral, not rewarded
    });
  });

  describe('Tier qualification scenarios', () => {
    it('excellent: WR 60% + 0 consec losses + daily +1%', () => {
      const result = matchTier(0.60, 0, 1.0, TIERS);
      expect(result.label).toBe('excellent');
      expect(result.wrMin).toBe(0.58);
      expect(result.scoreBoost).toBe(-10);
      expect(result.sizeMultiplier).toBe(1.2);
    });

    it('good: WR 55% + 2 consec losses + daily -0.5%', () => {
      const result = matchTier(0.55, 2, -0.5, TIERS);
      expect(result.label).toBe('good');
      expect(result.scoreBoost).toBe(-5);
    });

    it('normal: WR 45% + 3 consec losses + daily -2%', () => {
      const result = matchTier(0.45, 3, -2.0, TIERS);
      expect(result.label).toBe('normal');
      expect(result.scoreBoost).toBe(0);
    });

    it('warning: WR 38% + 4 consec losses + daily -4%', () => {
      const result = matchTier(0.38, 4, -4.0, TIERS);
      expect(result.label).toBe('warning');
      expect(result.scoreBoost).toBe(10);
    });

    it('poor: WR 28% + 6 consec losses + daily -7%', () => {
      const result = matchTier(0.28, 6, -7.0, TIERS);
      expect(result.label).toBe('poor');
      expect(result.scoreBoost).toBe(20);
    });

    it('critical: WR 10% + 50 consec losses + daily -50%', () => {
      const result = matchTier(0.10, 50, -50.0, TIERS);
      expect(result.label).toBe('critical');
      expect(result.sizeMultiplier).toBe(0.3);
      expect(result.scoreBoost).toBe(999);
    });
  });

  describe('Edge cases', () => {
    it('no trades: WR 0.5 (default) + 0 consec + daily 0%', () => {
      // System defaults when no trades yet
      const result = matchTier(0.5, 0, 0.0, TIERS);
      expect(result.label).toBe('good'); // 50% >= 50%, 0 <= 3, 0 >= -1 → good
    });

    it('boundary: WR exactly at tier threshold', () => {
      // WR = 0.58 exactly → qualifies for excellent (>= 0.58)
      const result = matchTier(0.58, 0, 0.0, TIERS);
      expect(result.label).toBe('excellent');
    });

    it('boundary: consecLosses exactly at tier max', () => {
      // WR 55%, consecLosses = 3 (max for good), daily -0.5%
      const result = matchTier(0.55, 3, -0.5, TIERS);
      expect(result.label).toBe('good'); // 3 <= 3 qualifies
    });

    it('boundary: dailyPnlPct exactly at tier min', () => {
      // WR 55%, consecLosses = 2, daily = -1.0% exactly
      const result = matchTier(0.55, 2, -1.0, TIERS);
      expect(result.label).toBe('good'); // -1.0 >= -1.0 qualifies
    });

    it('one metric fails → drops to next tier', () => {
      // WR 65% (excellent), 0 consec losses (excellent), but daily -2% (fails excellent 0.0, fails good -1.0, qualifies normal -3.0)
      const result = matchTier(0.65, 0, -2.0, TIERS);
      expect(result.label).toBe('normal'); // worst metric determines tier
    });
  });

  describe('Score boost direction', () => {
    it('good performance → negative scoreBoost (easier entry)', () => {
      const excellent = matchTier(0.70, 0, 2.0, TIERS);
      expect(excellent.scoreBoost).toBeLessThan(0);
    });

    it('bad performance → positive scoreBoost (harder entry)', () => {
      const poor = matchTier(0.20, 10, -20.0, TIERS);
      expect(poor.scoreBoost).toBeGreaterThan(0);
    });

    it('normal performance → zero scoreBoost', () => {
      const normal = matchTier(0.45, 3, -2.0, TIERS);
      expect(normal.scoreBoost).toBe(0);
    });
  });
});
