/**
 * Unit tests for ATR Stop Loss Adjuster
 *
 * Covers:
 * - ATR adjustment calculation (low/mid/high volatility)
 * - Boundary values (ATR exactly at thresholds)
 * - Capped adjustment (max 5%)
 * - Integration with exit threshold resolver
 * - Score vs leverage fallback
 * - Result structure
 */

// Mock dependencies
jest.mock('../exitThresholdResolver', () => ({
  getExitThresholds: jest.fn((score: number) => {
    const normalizedScore = score > 15 ? score / 10 : score;
    if (normalizedScore >= 7) {
      return {
        emergencySlPct: -15,
        drawdownExitPct: 10,
        positionAgeGuardMin: 15,
        lockBeMinPct: 3,
        lockBeMinTimeMin: 20,
        scaleOutMinPct: 8,
        scaleOutMinTimeMin: 30,
        staleTimeStopMin: 180,
        tightenSlTimeMin: 240,
        emergencyOverrideMin: 5,
      };
    }
    if (normalizedScore >= 5) {
      return {
        emergencySlPct: -12,
        drawdownExitPct: 8,
        positionAgeGuardMin: 10,
        lockBeMinPct: 5,
        lockBeMinTimeMin: 30,
        scaleOutMinPct: 10,
        scaleOutMinTimeMin: 60,
        staleTimeStopMin: 120,
        tightenSlTimeMin: 120,
        emergencyOverrideMin: 4,
      };
    }
    return {
      emergencySlPct: -8,
      drawdownExitPct: 5,
      positionAgeGuardMin: 5,
      lockBeMinPct: 7,
      lockBeMinTimeMin: 45,
      scaleOutMinPct: 12,
      scaleOutMinTimeMin: 90,
      staleTimeStopMin: 60,
      tightenSlTimeMin: 60,
      emergencyOverrideMin: 3,
    };
  }),
  getExitThresholdsByLeverage: jest.fn((leverage: number) => {
    if (leverage >= 3) {
      return {
        emergencySlPct: -12,
        drawdownExitPct: 8,
        positionAgeGuardMin: 10,
        lockBeMinPct: 5,
        lockBeMinTimeMin: 30,
        scaleOutMinPct: 10,
        scaleOutMinTimeMin: 60,
        staleTimeStopMin: 120,
        tightenSlTimeMin: 120,
        emergencyOverrideMin: 4,
      };
    }
    return {
      emergencySlPct: -8,
      drawdownExitPct: 5,
      positionAgeGuardMin: 5,
      lockBeMinPct: 7,
      lockBeMinTimeMin: 45,
      scaleOutMinPct: 12,
      scaleOutMinTimeMin: 90,
      staleTimeStopMin: 60,
      tightenSlTimeMin: 60,
      emergencyOverrideMin: 3,
    };
  }),
}));

jest.mock('../../observation/logger', () => ({
  logInfo: jest.fn(),
  logWarn: jest.fn(),
}));

import { calculateAtrAdjustment, getAtrAdjustedThresholds } from '../atrStopLossAdjuster';

describe('ATR Stop Loss Adjuster', () => {
  describe('calculateAtrAdjustment', () => {
    it('should return 0 for low ATR (< 2%)', () => {
      expect(calculateAtrAdjustment(0.5)).toBe(0);
      expect(calculateAtrAdjustment(1.0)).toBe(0);
      expect(calculateAtrAdjustment(1.9)).toBe(0);
    });

    it('should return 0 for ATR exactly at threshold (2%)', () => {
      expect(calculateAtrAdjustment(2.0)).toBe(0);
    });

    it('should calculate linear adjustment for mid ATR (2-5%)', () => {
      // ATR 3%: (3 - 2) * 0.5 = 0.5
      expect(calculateAtrAdjustment(3.0)).toBeCloseTo(0.5, 2);
      // ATR 4%: (4 - 2) * 0.5 = 1.0
      expect(calculateAtrAdjustment(4.0)).toBeCloseTo(1.0, 2);
      // ATR 5%: (5 - 2) * 0.5 = 1.5
      expect(calculateAtrAdjustment(5.0)).toBeCloseTo(1.5, 2);
    });

    it('should calculate slower adjustment for high ATR (> 5%)', () => {
      // ATR 6%: 1.5 + (6 - 5) * 0.3 = 1.8
      expect(calculateAtrAdjustment(6.0)).toBeCloseTo(1.8, 2);
      // ATR 8%: 1.5 + (8 - 5) * 0.3 = 2.4
      expect(calculateAtrAdjustment(8.0)).toBeCloseTo(2.4, 2);
      // ATR 10%: 1.5 + (10 - 5) * 0.3 = 3.0
      expect(calculateAtrAdjustment(10.0)).toBeCloseTo(3.0, 2);
    });

    it('should cap adjustment at max 5%', () => {
      // ATR 20%: 1.5 + (20 - 5) * 0.3 = 6.0, capped at 5.0
      expect(calculateAtrAdjustment(20.0)).toBe(5.0);
      // ATR 50%: 1.5 + (50 - 5) * 0.3 = 16.5, capped at 5.0
      expect(calculateAtrAdjustment(50.0)).toBe(5.0);
    });

    it('should handle edge case: ATR = 0', () => {
      expect(calculateAtrAdjustment(0)).toBe(0);
    });

    it('should handle edge case: very high ATR', () => {
      // Should always cap at 5.0
      expect(calculateAtrAdjustment(100)).toBe(5.0);
      expect(calculateAtrAdjustment(1000)).toBe(5.0);
    });
  });

  describe('getAtrAdjustedThresholds', () => {
    it('should use gate score when available', () => {
      // High score (70) → high tier → base emergency SL = -15%
      const result = getAtrAdjustedThresholds({
        gateScore: 70,
        leverage: 10,
        atr1hPct: 4.0, // adjustment = 1.0
      });

      expect(result.baseEmergencySlPct).toBe(-15);
      expect(result.atrAdjustment).toBeCloseTo(1.0, 2);
      expect(result.adjustedEmergencySlPct).toBeCloseTo(-16, 2); // -15 - 1 = -16
    });

    it('should use leverage fallback when gateScore is null', () => {
      const result = getAtrAdjustedThresholds({
        gateScore: null,
        leverage: 10, // high leverage → mid tier → base = -12%
        atr1hPct: 3.0, // adjustment = 0.5
      });

      expect(result.baseEmergencySlPct).toBe(-12);
      expect(result.atrAdjustment).toBeCloseTo(0.5, 2);
      expect(result.adjustedEmergencySlPct).toBeCloseTo(-12.5, 2);
    });

    it('should use leverage fallback when gateScore is 0', () => {
      const result = getAtrAdjustedThresholds({
        gateScore: 0,
        leverage: 2, // low leverage → low tier → base = -8%
        atr1hPct: 6.0, // adjustment = 1.8
      });

      expect(result.baseEmergencySlPct).toBe(-8);
      expect(result.atrAdjustment).toBeCloseTo(1.8, 2);
      expect(result.adjustedEmergencySlPct).toBeCloseTo(-9.8, 2);
    });

    it('should return no adjustment for low ATR symbol', () => {
      const result = getAtrAdjustedThresholds({
        gateScore: 50,
        leverage: 10,
        atr1hPct: 1.5, // < 2% → no adjustment
      });

      expect(result.atrAdjustment).toBe(0);
      expect(result.adjustedEmergencySlPct).toBe(result.baseEmergencySlPct);
    });

    it('should apply max cap for extremely volatile symbol', () => {
      const result = getAtrAdjustedThresholds({
        gateScore: 50,
        leverage: 10,
        atr1hPct: 20.0, // very high ATR → capped at 5.0
      });

      expect(result.atrAdjustment).toBe(5.0);
    });

    it('should preserve all other threshold fields', () => {
      const result = getAtrAdjustedThresholds({
        gateScore: 50,
        leverage: 10,
        atr1hPct: 3.0,
      });

      // Check that other fields are preserved from base thresholds
      expect(result.drawdownExitPct).toBeDefined();
      expect(result.positionAgeGuardMin).toBeDefined();
      expect(result.lockBeMinPct).toBeDefined();
      expect(result.scaleOutMinPct).toBeDefined();
      expect(result.staleTimeStopMin).toBeDefined();
    });
  });

  describe('result structure', () => {
    it('should return all required fields', () => {
      const result = getAtrAdjustedThresholds({
        gateScore: 60,
        leverage: 10,
        atr1hPct: 4.0,
      });

      expect(result).toHaveProperty('baseEmergencySlPct');
      expect(result).toHaveProperty('atrAdjustment');
      expect(result).toHaveProperty('adjustedEmergencySlPct');
      expect(result).toHaveProperty('emergencySlPct');
      expect(result).toHaveProperty('drawdownExitPct');
      expect(result).toHaveProperty('positionAgeGuardMin');

      // emergencySlPct should equal adjustedEmergencySlPct (overridden)
      expect(result.emergencySlPct).toBe(result.adjustedEmergencySlPct);
    });

    it('should have negative emergencySlPct (wider = more negative)', () => {
      const result = getAtrAdjustedThresholds({
        gateScore: 50,
        leverage: 10,
        atr1hPct: 5.0, // adjustment = 1.5
      });

      // Base is negative, adjustment widens it (more negative)
      expect(result.baseEmergencySlPct).toBeLessThan(0);
      expect(result.adjustedEmergencySlPct).toBeLessThan(result.baseEmergencySlPct);
    });
  });

  describe('tier selection', () => {
    it('should use high tier for score >= 70', () => {
      const result = getAtrAdjustedThresholds({
        gateScore: 75,
        leverage: 10,
        atr1hPct: 3.0,
      });

      // High tier: base emergency SL = -15
      expect(result.baseEmergencySlPct).toBe(-15);
    });

    it('should use mid tier for score 50-69', () => {
      const result = getAtrAdjustedThresholds({
        gateScore: 60,
        leverage: 10,
        atr1hPct: 3.0,
      });

      // Mid tier: base emergency SL = -12
      expect(result.baseEmergencySlPct).toBe(-12);
    });

    it('should use low tier for score < 50', () => {
      const result = getAtrAdjustedThresholds({
        gateScore: 40,
        leverage: 10,
        atr1hPct: 3.0,
      });

      // Low tier: base emergency SL = -8
      expect(result.baseEmergencySlPct).toBe(-8);
    });

    it('should handle score normalization (0-100 vs 0-10 scale)', () => {
      // Score 70 (0-100 scale) = 7.0 (0-10 scale) → high tier
      const result1 = getAtrAdjustedThresholds({
        gateScore: 70,
        leverage: 10,
        atr1hPct: 3.0,
      });
      expect(result1.baseEmergencySlPct).toBe(-15);

      // Score 8.0 (already 0-10 scale) → high tier
      const result2 = getAtrAdjustedThresholds({
        gateScore: 8.0,
        leverage: 10,
        atr1hPct: 3.0,
      });
      expect(result2.baseEmergencySlPct).toBe(-15);
    });
  });
});
