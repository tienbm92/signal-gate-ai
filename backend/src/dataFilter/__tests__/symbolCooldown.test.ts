/**
 * Unit tests for SymbolCooldownRegistry — Exponential Backoff + Recovery Guard
 *
 * Tests:
 * 1. Cancel streak → exponential cooldown (30m→2h→4h→8h→24h→72h)
 * 2. Loss tracking → cooldown after 3 losses in 2h
 * 3. Recovery guard → ban recovery trades for 4h after RECOVERY_EMERGENCY_PNL
 */

import { SymbolCooldownRegistry } from '../symbolCooldown';

// Mock storage that does nothing (pure in-memory tests)
const mockStorage = {
  get: jest.fn().mockResolvedValue(null),
  upsert: jest.fn().mockResolvedValue(undefined),
  getAll: jest.fn().mockResolvedValue([]),
  cleanupExpired: jest.fn().mockResolvedValue(undefined),
};

function makeRegistry(): SymbolCooldownRegistry {
  return new SymbolCooldownRegistry();
}

describe('SymbolCooldownRegistry — Exponential Backoff', () => {
  let registry: SymbolCooldownRegistry;

  beforeEach(async () => {
    registry = makeRegistry();
    await registry.init(mockStorage);
  });

  describe('recordCancel — exponential cooldown', () => {
    it('streak 1 → 30min cooldown', async () => {
      await registry.recordCancel('TESTUSDT');
      const record = registry.getRecord('TESTUSDT');
      expect(record).not.toBeNull();
      expect(record!.cancelStreak).toBe(1);
      const duration = record!.cooldownUntil!.getTime() - Date.now();
      expect(duration).toBeGreaterThan(29 * 60 * 1000);
      expect(duration).toBeLessThanOrEqual(30 * 60 * 1000);
    });

    it('streak 2 → 2h cooldown', async () => {
      await registry.recordCancel('TESTUSDT');
      await registry.recordCancel('TESTUSDT');
      const record = registry.getRecord('TESTUSDT');
      expect(record!.cancelStreak).toBe(2);
      const duration = record!.cooldownUntil!.getTime() - Date.now();
      expect(duration).toBeGreaterThan(119 * 60 * 1000);
      expect(duration).toBeLessThanOrEqual(120 * 60 * 1000);
    });

    it('streak 3 → 4h cooldown (NEW — was 2h before)', async () => {
      for (let i = 0; i < 3; i++) await registry.recordCancel('TESTUSDT');
      const record = registry.getRecord('TESTUSDT');
      expect(record!.cancelStreak).toBe(3);
      const duration = record!.cooldownUntil!.getTime() - Date.now();
      expect(duration).toBeGreaterThan(239 * 60 * 1000);
      expect(duration).toBeLessThanOrEqual(240 * 60 * 1000);
    });

    it('streak 4 → 8h cooldown', async () => {
      for (let i = 0; i < 4; i++) await registry.recordCancel('TESTUSDT');
      const record = registry.getRecord('TESTUSDT');
      expect(record!.cancelStreak).toBe(4);
      const duration = record!.cooldownUntil!.getTime() - Date.now();
      expect(duration).toBeGreaterThan(479 * 60 * 1000);
      expect(duration).toBeLessThanOrEqual(480 * 60 * 1000);
    });

    it('streak 5 → 24h cooldown (NEW tier)', async () => {
      for (let i = 0; i < 5; i++) await registry.recordCancel('TESTUSDT');
      const record = registry.getRecord('TESTUSDT');
      expect(record!.cancelStreak).toBe(5);
      const duration = record!.cooldownUntil!.getTime() - Date.now();
      expect(duration).toBeGreaterThan(23 * 60 * 60 * 1000);
      expect(duration).toBeLessThanOrEqual(24 * 60 * 60 * 1000);
    });

    it('streak 7 → 72h cooldown (NEW tier — hard blacklist)', async () => {
      for (let i = 0; i < 7; i++) await registry.recordCancel('TESTUSDT');
      const record = registry.getRecord('TESTUSDT');
      expect(record!.cancelStreak).toBe(7);
      const duration = record!.cooldownUntil!.getTime() - Date.now();
      expect(duration).toBeGreaterThan(71 * 60 * 60 * 1000);
      expect(duration).toBeLessThanOrEqual(72 * 60 * 60 * 1000);
    });

    it('streak 10 → still 72h cooldown (capped)', async () => {
      for (let i = 0; i < 10; i++) await registry.recordCancel('TESTUSDT');
      const record = registry.getRecord('TESTUSDT');
      expect(record!.cancelStreak).toBe(10);
      const duration = record!.cooldownUntil!.getTime() - Date.now();
      expect(duration).toBeGreaterThan(71 * 60 * 60 * 1000);
      expect(duration).toBeLessThanOrEqual(72 * 60 * 60 * 1000);
    });
  });

  describe('recordLoss — cooldown on consecutive losses', () => {
    it('single loss → no cooldown, lossStreak=1', async () => {
      await registry.recordLoss('TESTUSDT', -1.0);
      const record = registry.getRecord('TESTUSDT');
      expect(record).not.toBeNull();
      expect(record!.lossStreak).toBe(1);
      expect(record!.cooldownUntil).toBeNull();
    });

    it('2 losses → no cooldown yet, lossStreak=2', async () => {
      await registry.recordLoss('TESTUSDT', -1.0);
      await registry.recordLoss('TESTUSDT', -1.0);
      const record = registry.getRecord('TESTUSDT');
      expect(record!.lossStreak).toBe(2);
      expect(record!.cooldownUntil).toBeNull();
    });

    it('3 losses → 2h cooldown', async () => {
      for (let i = 0; i < 3; i++) {
        await registry.recordLoss('TESTUSDT', -1.0);
      }
      const record = registry.getRecord('TESTUSDT');
      expect(record!.lossStreak).toBe(3);
      expect(record!.cooldownUntil).not.toBeNull();
      const duration = record!.cooldownUntil!.getTime() - Date.now();
      expect(duration).toBeGreaterThan(119 * 60 * 1000);
      expect(duration).toBeLessThanOrEqual(120 * 60 * 1000);
    });

    it('win resets loss streak to 0', async () => {
      await registry.recordLoss('TESTUSDT', -1.0);
      await registry.recordLoss('TESTUSDT', -1.0);
      expect(registry.getRecord('TESTUSDT')!.lossStreak).toBe(2);
      // Win trade
      await registry.recordLoss('TESTUSDT', 0.5);
      expect(registry.getRecord('TESTUSDT')!.lossStreak).toBe(0);
    });
  });
});

describe('SymbolCooldownRegistry — Recovery Guard', () => {
  let registry: SymbolCooldownRegistry;

  beforeEach(async () => {
    registry = makeRegistry();
    await registry.init(mockStorage);
  });

  describe('isRecoveryBanned', () => {
    it('should ban recovery if symbol had RECOVERY_EMERGENCY_PNL recently', async () => {
      await registry.recordRecoveryFail('TESTUSDT');
      expect(await registry.isRecoveryBanned('TESTUSDT')).toBe(true);
    });

    it('should return false for symbol with no recovery history', async () => {
      expect(await registry.isRecoveryBanned('CLEANUSDT')).toBe(false);
    });

    it('should return false after recovery cooldown expires', async () => {
      // Use fake timers to test expiry
      jest.useFakeTimers();
      const now = Date.now();
      jest.setSystemTime(now);

      await registry.recordRecoveryFail('TESTUSDT');
      expect(await registry.isRecoveryBanned('TESTUSDT')).toBe(true);

      // Advance past 4h cooldown
      jest.advanceTimersByTime(4 * 60 * 60 * 1000 + 1000);
      expect(await registry.isRecoveryBanned('TESTUSDT')).toBe(false);

      jest.useRealTimers();
    });

    it('should return false if recordRecoveryFail not yet implemented', async () => {
      // Graceful: if method doesn't exist, isRecoveryBanned returns false
      const result = await registry.isRecoveryBanned('NEVERUSDT');
      expect(result).toBe(false);
    });
  });
});
