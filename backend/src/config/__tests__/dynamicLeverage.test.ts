/**
 * Unit tests for Dynamic Leverage Resolver — score-driven leverage multiplier
 */

import { getLeverageMultiplier, reloadLeverageConfig, getEntryZoneMultiplier, reloadEntryZoneConfig } from '../dynamicLeverage';

describe('getLeverageMultiplier', () => {
  beforeEach(() => { reloadLeverageConfig(); });

  describe('high conviction (score 7-10)', () => {
    it('score 10 → ×1.2', () => {
      const result = getLeverageMultiplier(10);
      expect(result.tier).toBe('high');
      expect(result.multiplier).toBe(1.2);
    });
    it('score 7.0 → ×1.2', () => {
      expect(getLeverageMultiplier(7.0).multiplier).toBe(1.2);
    });
  });

  describe('mid conviction (score 5-6.9)', () => {
    it('score 6.9 → ×1.0', () => {
      expect(getLeverageMultiplier(6.9).multiplier).toBe(1.0);
    });
    it('score 5.0 → ×1.0', () => {
      expect(getLeverageMultiplier(5.0).multiplier).toBe(1.0);
    });
  });

  describe('low conviction (score 3-4.9)', () => {
    it('score 4.9 → ×0.7', () => {
      expect(getLeverageMultiplier(4.9).multiplier).toBe(0.7);
    });
    it('score 3.0 → ×0.7', () => {
      expect(getLeverageMultiplier(3.0).multiplier).toBe(0.7);
    });
  });

  describe('fallback', () => {
    it('null → ×0.8', () => {
      expect(getLeverageMultiplier(null).multiplier).toBe(0.8);
    });
    it('undefined → ×0.8', () => {
      expect(getLeverageMultiplier(undefined).multiplier).toBe(0.8);
    });
    it('score 2.0 → ×0.4', () => {
      expect(getLeverageMultiplier(2.0).multiplier).toBe(0.4);
    });
  });
});

describe('getEntryZoneMultiplier', () => {
  beforeEach(() => { reloadEntryZoneConfig(); });

  it('score 8.5 → ×0.6 (narrower zone)', () => {
    expect(getEntryZoneMultiplier(8.5).multiplier).toBe(0.6);
  });
  it('score 6.0 → ×1.0 (normal)', () => {
    expect(getEntryZoneMultiplier(6.0).multiplier).toBe(1.0);
  });
  it('score 4.0 → ×1.5 (wider zone)', () => {
    expect(getEntryZoneMultiplier(4.0).multiplier).toBe(1.5);
  });
  it('null → ×1.0 (fallback)', () => {
    expect(getEntryZoneMultiplier(null).multiplier).toBe(1.0);
  });
});
