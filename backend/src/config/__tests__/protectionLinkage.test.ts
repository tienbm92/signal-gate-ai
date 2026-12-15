/**
 * Unit tests for Protection Linkage Fixes
 *
 * Covers:
 * - shouldEmergencyOverride (exitThresholdResolver)
 * - SL distance cap logic (exitThresholdResolver + entryWorker)
 * - Edge floor validation (entryWorker)
 *
 * Source: docs/plans/protection-linkage-fix.md
 * Trigger: ESPORTSUSDT incident (-24.35% SL, -29.06% recovered LONG)
 */

import {
  getExitThresholds,
  getExitThresholdsByLeverage,
  shouldEmergencyOverride,
  reloadExitThresholds,
} from '../exitThresholdResolver';
import { resetScoreConfigCache } from '../scoreConfigLoader';

describe('Protection Linkage — Emergency Override', () => {
  beforeEach(() => {
    reloadExitThresholds();
    resetScoreConfigCache();
  });

  describe('shouldEmergencyOverride', () => {
    // Config: high tier emergencySlPct=-8, emergencyOverrideMin=5, multiplier=1.5
    // Override threshold: -8 × 1.5 = -12%
    // ESPORTS scenario: PnL -9%, age 1min, score 10 → NOT triggered (age < 5min)
    // If PnL ≤ -12% and age ≥ 5min → TRIGGERED

    it('should NOT trigger when PnL above override threshold', () => {
      // Score 10 (high), PnL -10% (above -12%), age 10min
      expect(shouldEmergencyOverride(-10, 100, 10)).toBe(false);
    });

    it('should NOT trigger when position too young', () => {
      // Score 10, PnL -13% (below -12%), age 3min (< 5min guard)
      expect(shouldEmergencyOverride(-13, 100, 3)).toBe(false);
    });

    it('should TRIGGER when PnL critical AND old enough', () => {
      // Score 10, PnL -13% (below -12%), age 5min (≥ 5min)
      expect(shouldEmergencyOverride(-13, 100, 5)).toBe(true);
    });

    it('should TRIGGER when PnL severely critical', () => {
      // Score 10, PnL -20% (well below -12%), age 5min
      expect(shouldEmergencyOverride(-20, 100, 5)).toBe(true);
    });

    it('should use mid tier thresholds for mid score', () => {
      // Mid: emergencySlPct=-6, overrideMin=4, multiplier=1.5 → -9%
      // PnL -10% (below -9%), age 4min (≥ 4min)
      expect(shouldEmergencyOverride(-10, 60, 4)).toBe(true);
    });

    it('should NOT trigger for mid score when too young', () => {
      // Mid: overrideMin=4
      // PnL -10% (below -9%), age 3min (< 4min)
      expect(shouldEmergencyOverride(-10, 60, 3)).toBe(false);
    });

    it('should use low tier thresholds for low score', () => {
      // Low: emergencySlPct=-4, overrideMin=3, multiplier=1.5 → -6%
      // PnL -7% (below -6%), age 3min (≥ 3min)
      expect(shouldEmergencyOverride(-7, 30, 3)).toBe(true);
    });

    it('should NOT trigger for low score when PnL not critical enough', () => {
      // Low: threshold -6%
      // PnL -5% (above -6%), age 10min
      expect(shouldEmergencyOverride(-5, 30, 10)).toBe(false);
    });

    it('should default to mid tier for null/undefined score', () => {
      // Mid thresholds: -6% × 1.5 = -9%, overrideMin=4
      expect(shouldEmergencyOverride(-10, null, 5)).toBe(true);
      expect(shouldEmergencyOverride(-10, undefined, 5)).toBe(true);
    });

    it('should handle boundary: exact override threshold', () => {
      // High: -8 × 1.5 = -12%
      // PnL exactly -12%, age 5min
      expect(shouldEmergencyOverride(-12, 100, 5)).toBe(true);
    });

    it('should handle boundary: exact age guard', () => {
      // High: overrideMin=5
      // PnL -13% (below -12%), age exactly 5min
      expect(shouldEmergencyOverride(-13, 100, 5)).toBe(true);
      // Age 4.9min — but we pass integer minutes, so 4
      expect(shouldEmergencyOverride(-13, 100, 4)).toBe(false);
    });

    it('should handle ESPORTS scenario correctly', () => {
      // ESPORTS: score 10 (100 on 0-100), PnL -9%, age 1min
      // Override threshold: -12%, age guard: 5min
      // PnL -9% > -12% → NOT critical enough
      // Age 1min < 5min → NOT old enough
      expect(shouldEmergencyOverride(-9, 100, 1)).toBe(false);

      // If PnL had reached -13% at age 5min → would trigger
      expect(shouldEmergencyOverride(-13, 100, 5)).toBe(true);
    });
  });

  describe('getExitThresholds — emergencyOverrideMin field', () => {
    it('should include emergencyOverrideMin for high tier', () => {
      const t = getExitThresholds(85);
      expect(t.emergencyOverrideMin).toBe(5);
    });

    it('should include emergencyOverrideMin for mid tier', () => {
      const t = getExitThresholds(55);
      expect(t.emergencyOverrideMin).toBe(4);
    });

    it('should include emergencyOverrideMin for low tier', () => {
      const t = getExitThresholds(30);
      expect(t.emergencyOverrideMin).toBe(3);
    });
  });
});
