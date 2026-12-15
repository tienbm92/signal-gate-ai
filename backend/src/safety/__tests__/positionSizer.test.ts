/**
 * Unit tests for PositionSizer (YAML-based, symbol-group-aware)
 *
 * Tests the dynamic position sizing that uses:
 * - Symbol groups (stable, mid-cap, volatile, default)
 * - Gate score multiplier
 * - Symbol win rate multiplier
 * - Clamping to [minPct, maxPct]
 */

import { PositionSizer } from '../positionSizer';
import type { PositionSizeConfig } from '../../config/positionSizeLoader';
import type { PositionSizeInput } from '../positionSizer';

// ─── Test Config ────────────────────────────────────────────────────────

const TEST_CONFIG: PositionSizeConfig = {
  defaults: {
    minPositionPct: 5,
    maxPositionPct: 20,
    basePct: 10,
  },
  symbolGroups: [
    {
      name: 'stable',
      symbols: ['BTCUSDT', 'ETHUSDT'],
      minPct: 8,
      maxPct: 25,
      basePct: 15,
    },
    {
      name: 'mid-cap',
      symbols: ['SOLUSDT', 'BNBUSDT'],
      minPct: 5,
      maxPct: 18,
      basePct: 12,
    },
    {
      name: 'volatile',
      symbols: ['TRUMPUSDT', 'PEPEUSDT'],
      minPct: 2,
      maxPct: 8,
      basePct: 5,
    },
    {
      name: 'default',
      minPct: 5,
      maxPct: 15,
      basePct: 10,
    },
  ],
  dynamicMultipliers: {
    gateScore: [
      { min: 80, multiplier: 1.0 },
      { min: 60, multiplier: 0.85 },
      { min: 40, multiplier: 0.7 },
      { min: 0, multiplier: 0.5 },
    ],
    symbolWinRate: [
      { min: 0.60, multiplier: 1.1 },
      { min: 0.50, multiplier: 1.0 },
      { min: 0.40, multiplier: 0.85 },
      { min: 0, multiplier: 0.7 },
    ],
  },
  clampToRange: true,
};

// ─── Tests ──────────────────────────────────────────────────────────────

describe('PositionSizer', () => {
  const sizer = new PositionSizer(TEST_CONFIG);

  describe('Symbol Group Matching', () => {
    it('should match BTCUSDT to "stable" group', () => {
      const result = sizer.calculate({
        symbol: 'BTCUSDT',
        gateScore: 70,
        symbolWinRate: 0.5,
      });
      expect(result.groupName).toBe('stable');
      expect(result.basePct).toBe(15);
    });

    it('should match SOLUSDT to "mid-cap" group', () => {
      const result = sizer.calculate({
        symbol: 'SOLUSDT',
        gateScore: 70,
        symbolWinRate: 0.5,
      });
      expect(result.groupName).toBe('mid-cap');
      expect(result.basePct).toBe(12);
    });

    it('should match TRUMPUSDT to "volatile" group', () => {
      const result = sizer.calculate({
        symbol: 'TRUMPUSDT',
        gateScore: 70,
        symbolWinRate: 0.5,
      });
      expect(result.groupName).toBe('volatile');
      expect(result.basePct).toBe(5);
    });

    it('should fall back to "default" group for unknown symbols', () => {
      const result = sizer.calculate({
        symbol: 'UNKNOWNUSDT',
        gateScore: 70,
        symbolWinRate: 0.5,
      });
      expect(result.groupName).toBe('default');
      expect(result.basePct).toBe(10);
    });
  });

  describe('Gate Score Multiplier', () => {
    it('should apply 1.0x multiplier for gateScore >= 80', () => {
      const result = sizer.calculate({
        symbol: 'BTCUSDT',
        gateScore: 85,
        symbolWinRate: 0.5,
      });
      expect(result.multipliers.gateScore).toBe(1.0);
    });

    it('should apply 0.85x multiplier for gateScore 60-79', () => {
      const result = sizer.calculate({
        symbol: 'BTCUSDT',
        gateScore: 70,
        symbolWinRate: 0.5,
      });
      expect(result.multipliers.gateScore).toBe(0.85);
    });

    it('should apply 0.7x multiplier for gateScore 40-59', () => {
      const result = sizer.calculate({
        symbol: 'BTCUSDT',
        gateScore: 50,
        symbolWinRate: 0.5,
      });
      expect(result.multipliers.gateScore).toBe(0.7);
    });

    it('should apply 0.5x multiplier for gateScore < 40', () => {
      const result = sizer.calculate({
        symbol: 'BTCUSDT',
        gateScore: 30,
        symbolWinRate: 0.5,
      });
      expect(result.multipliers.gateScore).toBe(0.5);
    });

    it('should handle gateScore = 0', () => {
      const result = sizer.calculate({
        symbol: 'BTCUSDT',
        gateScore: 0,
        symbolWinRate: 0.5,
      });
      expect(result.multipliers.gateScore).toBe(0.5); // lowest tier
    });
  });

  describe('Symbol Win Rate Multiplier', () => {
    it('should apply 1.1x multiplier for winRate >= 60%', () => {
      const result = sizer.calculate({
        symbol: 'BTCUSDT',
        gateScore: 70,
        symbolWinRate: 0.65,
      });
      expect(result.multipliers.winRate).toBe(1.1);
    });

    it('should apply 1.0x multiplier for winRate 50-59%', () => {
      const result = sizer.calculate({
        symbol: 'BTCUSDT',
        gateScore: 70,
        symbolWinRate: 0.55,
      });
      expect(result.multipliers.winRate).toBe(1.0);
    });

    it('should apply 0.85x multiplier for winRate 40-49%', () => {
      const result = sizer.calculate({
        symbol: 'BTCUSDT',
        gateScore: 70,
        symbolWinRate: 0.45,
      });
      expect(result.multipliers.winRate).toBe(0.85);
    });

    it('should apply 0.7x multiplier for winRate < 40%', () => {
      const result = sizer.calculate({
        symbol: 'BTCUSDT',
        gateScore: 70,
        symbolWinRate: 0.30,
      });
      expect(result.multipliers.winRate).toBe(0.7);
    });

    it('should handle winRate = 0', () => {
      const result = sizer.calculate({
        symbol: 'BTCUSDT',
        gateScore: 70,
        symbolWinRate: 0,
      });
      expect(result.multipliers.winRate).toBe(0.7); // lowest tier
    });
  });

  describe('Combined Calculation', () => {
    it('should calculate correctly: stable × high gate × high WR', () => {
      const result = sizer.calculate({
        symbol: 'BTCUSDT',
        gateScore: 85,
        symbolWinRate: 0.65,
      });
      // base=15 × 1.0 × 1.1 = 16.5, clamp to [8, 25] → 16.5
      expect(result.positionPct).toBe(16.5);
      expect(result.groupName).toBe('stable');
    });

    it('should calculate correctly: volatile × low gate × low WR', () => {
      const result = sizer.calculate({
        symbol: 'TRUMPUSDT',
        gateScore: 30,
        symbolWinRate: 0.30,
      });
      // base=5 × 0.5 × 0.7 = 1.75, clamp to [2, 8] → 2.0
      expect(result.positionPct).toBe(2.0);
      expect(result.groupName).toBe('volatile');
    });

    it('should calculate correctly: mid-cap × mid gate × mid WR', () => {
      const result = sizer.calculate({
        symbol: 'SOLUSDT',
        gateScore: 65,
        symbolWinRate: 0.50,
      });
      // base=12 × 0.85 × 1.0 = 10.2, clamp to [5, 18] → 10.2
      expect(result.positionPct).toBe(10.2);
      expect(result.groupName).toBe('mid-cap');
    });
  });

  describe('Clamping', () => {
    it('should clamp to maxPct when result exceeds group max', () => {
      // Create config with tight max
      const tightConfig: PositionSizeConfig = {
        ...TEST_CONFIG,
        symbolGroups: [
          { name: 'tight', symbols: ['TIGHTUSDT'], minPct: 3, maxPct: 6, basePct: 5 },
          { name: 'default', minPct: 5, maxPct: 15, basePct: 10 },
        ],
      };
      const tightSizer = new PositionSizer(tightConfig);
      const result = tightSizer.calculate({
        symbol: 'TIGHTUSDT',
        gateScore: 90, // 1.0x
        symbolWinRate: 0.70, // 1.1x
      });
      // 5 × 1.0 × 1.1 = 5.5, clamp to [3, 6] → 5.5 (within range)
      expect(result.positionPct).toBe(5.5);

      // Now test exceeding max
      const result2 = tightSizer.calculate({
        symbol: 'TIGHTUSDT',
        gateScore: 90,
        symbolWinRate: 0.90, // 1.1x
      });
      // 5 × 1.0 × 1.1 = 5.5, still within [3,6]
      // Let me make basePct higher to exceed max
      const highBaseConfig: PositionSizeConfig = {
        ...TEST_CONFIG,
        symbolGroups: [
          { name: 'high', symbols: ['HIGHUSDT'], minPct: 3, maxPct: 8, basePct: 10 },
          { name: 'default', minPct: 5, maxPct: 15, basePct: 10 },
        ],
      };
      const highSizer = new PositionSizer(highBaseConfig);
      const result3 = highSizer.calculate({
        symbol: 'HIGHUSDT',
        gateScore: 90,
        symbolWinRate: 0.70,
      });
      // 10 × 1.0 × 1.1 = 11.0, clamp to [3, 8] → 8.0
      expect(result3.positionPct).toBe(8.0);
    });

    it('should clamp to minPct when result falls below group min', () => {
      const result = sizer.calculate({
        symbol: 'TRUMPUSDT',
        gateScore: 10, // 0.5x
        symbolWinRate: 0.20, // 0.7x
      });
      // base=5 × 0.5 × 0.7 = 1.75, clamp to [2, 8] → 2.0
      expect(result.positionPct).toBe(2.0);
    });

    it('should not clamp when clampToRange is false', () => {
      const noClampConfig: PositionSizeConfig = {
        ...TEST_CONFIG,
        clampToRange: false,
      };
      const noClampSizer = new PositionSizer(noClampConfig);
      const result = noClampSizer.calculate({
        symbol: 'TRUMPUSDT',
        gateScore: 10,
        symbolWinRate: 0.20,
      });
      // base=5 × 0.5 × 0.7 = 1.75, no clamp → 1.75
      expect(result.positionPct).toBe(1.75);
    });
  });

  describe('Edge Cases', () => {
    it('should return reason string with full breakdown', () => {
      const result = sizer.calculate({
        symbol: 'BTCUSDT',
        gateScore: 80,
        symbolWinRate: 0.60,
      });
      expect(result.reason).toContain('BTCUSDT');
      expect(result.reason).toContain('stable');
      expect(result.reason).toContain('15%');
    });

    it('should handle all inputs at maximum', () => {
      const result = sizer.calculate({
        symbol: 'BTCUSDT',
        gateScore: 100,
        symbolWinRate: 1.0,
      });
      // base=15 × 1.0 × 1.1 = 16.5, clamp to [8, 25] → 16.5
      expect(result.positionPct).toBe(16.5);
      expect(result.multipliers.gateScore).toBe(1.0);
      expect(result.multipliers.winRate).toBe(1.1);
    });

    it('should handle all inputs at minimum', () => {
      const result = sizer.calculate({
        symbol: 'TRUMPUSDT',
        gateScore: 0,
        symbolWinRate: 0,
      });
      // base=5 × 0.5 × 0.7 = 1.75, clamp to [2, 8] → 2.0
      expect(result.positionPct).toBe(2.0);
      expect(result.multipliers.gateScore).toBe(0.5);
      expect(result.multipliers.winRate).toBe(0.7);
    });

    it('should round to 2 decimal places', () => {
      const result = sizer.calculate({
        symbol: 'SOLUSDT',
        gateScore: 65,
        symbolWinRate: 0.55,
      });
      // base=12 × 0.85 × 1.0 = 10.2 → 10.2
      expect(result.positionPct).toBe(10.2);
      // Check it's a number with at most 2 decimals
      const decimals = (result.positionPct.toString().split('.')[1] || '').length;
      expect(decimals).toBeLessThanOrEqual(2);
    });
  });

  describe('Default winRate', () => {
    it('should default to 50% winRate when not provided', () => {
      const result = sizer.calculate({
        symbol: 'BTCUSDT',
        gateScore: 70,
      });
      expect(result.multipliers.winRate).toBe(1.0); // 0.5 → 1.0x multiplier
      expect(result.reason).toContain('wr(50%)');
    });
  });

  describe('reloadConfig', () => {
    it('should update config on reload', () => {
      const newConfig: PositionSizeConfig = {
        defaults: { minPositionPct: 5, maxPositionPct: 20, basePct: 20 },
        symbolGroups: [
          { name: 'stable', symbols: ['BTCUSDT'], minPct: 8, maxPct: 25, basePct: 15 },
        ],
        dynamicMultipliers: TEST_CONFIG.dynamicMultipliers,
        clampToRange: true,
      };
      sizer.reloadConfig(newConfig);
      const result = sizer.calculate({
        symbol: 'UNKNOWN_TEST_SYMBOL',
        gateScore: 70,
        symbolWinRate: 0.5,
      });
      // Should fall back to defaults.basePct=20 (no matching group)
      expect(result.basePct).toBe(20);

      // Restore original config
      sizer.reloadConfig(TEST_CONFIG);
    });
  });
});
