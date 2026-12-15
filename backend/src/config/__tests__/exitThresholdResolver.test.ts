/**
 * Unit tests for ExitThresholdResolver
 *
 * Covers:
 * - Score-based tier selection (high/mid/low)
 * - Leverage fallback
 * - Default thresholds
 * - Cache behavior
 */

import { getExitThresholds, getExitThresholdsByLeverage, reloadExitThresholds } from '../exitThresholdResolver';
import { resetScoreConfigCache } from '../scoreConfigLoader';

describe('ExitThresholdResolver', () => {
  beforeEach(() => {
    reloadExitThresholds();
    resetScoreConfigCache();
  });

  describe('getExitThresholds', () => {
    it('should return high tier for score >= 70 (0-100 scale)', () => {
      const t = getExitThresholds(85);
      expect(t.emergencySlPct).toBe(-8);
      expect(t.drawdownExitPct).toBe(10);
      expect(t.positionAgeGuardMin).toBe(15);
      expect(t.lockBeMinPct).toBe(8);
    });

    it('should handle score already on 0-10 scale', () => {
      const t = getExitThresholds(8.5);
      expect(t.emergencySlPct).toBe(-8);
      expect(t.drawdownExitPct).toBe(10);
    });

    it('should return mid tier for score 50-69 (0-100 scale)', () => {
      const t = getExitThresholds(55);
      expect(t.emergencySlPct).toBe(-6);
      expect(t.drawdownExitPct).toBe(6);
      expect(t.positionAgeGuardMin).toBe(10);
      expect(t.lockBeMinPct).toBe(5);
    });

    it('should return low tier for score < 50 (0-100 scale)', () => {
      const t = getExitThresholds(30);
      expect(t.emergencySlPct).toBe(-4);
      expect(t.drawdownExitPct).toBe(4);
      expect(t.positionAgeGuardMin).toBe(5);
      expect(t.lockBeMinPct).toBe(3);
    });

    it('should return mid tier as default for null/undefined score', () => {
      expect(getExitThresholds(null).emergencySlPct).toBe(-6);
      expect(getExitThresholds(undefined).emergencySlPct).toBe(-6);
      expect(getExitThresholds(0).emergencySlPct).toBe(-6);
    });

    it('should normalize boundary scores correctly', () => {
      // 70 → 7.0 → high → -8
      expect(getExitThresholds(70).emergencySlPct).toBe(-8);
      // 69 → 6.9 → mid → -6
      expect(getExitThresholds(69).emergencySlPct).toBe(-6);
      // 50 → 5.0 → mid → -6
      expect(getExitThresholds(50).emergencySlPct).toBe(-6);
      // 49 → 4.9 → low → -4
      expect(getExitThresholds(49).emergencySlPct).toBe(-4);
      // Verify drawdownExitPct values match config
      expect(getExitThresholds(70).drawdownExitPct).toBe(10);
      expect(getExitThresholds(55).drawdownExitPct).toBe(6);
      expect(getExitThresholds(30).drawdownExitPct).toBe(4);
    });
  });

  describe('getExitThresholdsByLeverage', () => {
    it('should return mid tier for leverage >= 3', () => {
      expect(getExitThresholdsByLeverage(5).emergencySlPct).toBe(-6);
      expect(getExitThresholdsByLeverage(3).emergencySlPct).toBe(-6);
    });

    it('should return low tier for leverage < 3', () => {
      expect(getExitThresholdsByLeverage(2).emergencySlPct).toBe(-4);
      expect(getExitThresholdsByLeverage(1).emergencySlPct).toBe(-4);
    });
  });
});
