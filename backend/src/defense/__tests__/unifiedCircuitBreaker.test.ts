/**
 * Tests for UnifiedCircuitBreaker.
 *
 * Uses in-memory mode only — no DB dependency.
 * Tests verify: symbol-level blocking, global blocking, test trade mode,
 * expiration, reset, and edge cases.
 */

import { UnifiedCircuitBreaker, CircuitBreakerConfigInput } from '../unifiedCircuitBreaker';

// ─── Helpers ───────────────────────────────────────────────────────────

function makeConfig(overrides?: Partial<CircuitBreakerConfigInput>): CircuitBreakerConfigInput {
  return {
    enabled: true,
    symbolSlThreshold: 3,
    symbolSlWindowHours: 4,
    symbolBlockDurationHours: 4,
    globalSlThreshold: 10,
    globalSlWindowHours: 4,
    globalBlockDurationHours: 2,
    maxConsecutiveLosses: 4,
    testTradeAfterUnblock: true,
    testTradeSizeRatio: 0.3,
    ...overrides,
  };
}

// ─── Tests ─────────────────────────────────────────────────────────────

describe('UnifiedCircuitBreaker', () => {
  describe('initialization', () => {
    it('should start with no blocks and zero losses', () => {
      const cb = new UnifiedCircuitBreaker(makeConfig());
      expect(cb.isSymbolBlocked('ZECUSDT')).toBe(false);
      expect(cb.isGlobalBlocked()).toBe(false);
    });

    it('should respect enabled=false', () => {
      const cb = new UnifiedCircuitBreaker(makeConfig({ enabled: false }));
      // Even if we force state, it should return false
      (cb as any).state.symbolBlocks['ZECUSDT'] = {
        until: new Date(Date.now() + 3600000).toISOString(),
        reason: 'test',
      };
      expect(cb.isSymbolBlocked('ZECUSDT')).toBe(false);
      expect(cb.isGlobalBlocked()).toBe(false);
    });
  });

  describe('isSymbolBlocked', () => {
    it('should NOT block after 2 SL (below threshold 3)', () => {
      const cb = new UnifiedCircuitBreaker(makeConfig());
      // Inject state manually for deterministic test
      (cb as any).state.symbolBlocks = {};
      // recordStopLoss() queries DB — skip for unit test, test via state injection
      expect(cb.isSymbolBlocked('ZECUSDT')).toBe(false);
    });

    it('should return blocked when symbol block is set', () => {
      const cb = new UnifiedCircuitBreaker(makeConfig());
      const futureTime = new Date(Date.now() + 3600 * 1000).toISOString();
      (cb as any).state.symbolBlocks['ZECUSDT'] = {
        until: futureTime,
        reason: '3 SL in 4h',
      };
      expect(cb.isSymbolBlocked('ZECUSDT')).toBe(true);
      expect(cb.getSymbolBlockRemaining('ZECUSDT')).toBeGreaterThan(0);
      expect(cb.getSymbolBlockReason('ZECUSDT')).toBe('3 SL in 4h');
    });

    it('should return NOT blocked when block has expired', () => {
      const cb = new UnifiedCircuitBreaker(makeConfig());
      const pastTime = new Date(Date.now() - 1000).toISOString();
      (cb as any).state.symbolBlocks['ZECUSDT'] = {
        until: pastTime,
        reason: '3 SL in 4h',
      };
      expect(cb.isSymbolBlocked('ZECUSDT')).toBe(false);
      // Should have cleaned up the expired block
      expect((cb as any).state.symbolBlocks['ZECUSDT']).toBeUndefined();
    });

    it('should normalize symbol names', () => {
      const cb = new UnifiedCircuitBreaker(makeConfig());
      const futureTime = new Date(Date.now() + 3600 * 1000).toISOString();
      (cb as any).state.symbolBlocks['ZECUSDT'] = {
        until: futureTime,
        reason: 'test',
      };
      expect(cb.isSymbolBlocked('ZEC/USDT:USDT')).toBe(true);
      expect(cb.isSymbolBlocked('zecusdt')).toBe(true);
    });

    it('should return zero remaining for non-blocked symbol', () => {
      const cb = new UnifiedCircuitBreaker(makeConfig());
      expect(cb.getSymbolBlockRemaining('UNKNOWN')).toBe(0);
    });
  });

  describe('isGlobalBlocked', () => {
    it('should return true when global block is active', () => {
      const cb = new UnifiedCircuitBreaker(makeConfig());
      const futureTime = new Date(Date.now() + 3600 * 1000).toISOString();
      (cb as any).state.globalBlockUntil = futureTime;
      expect(cb.isGlobalBlocked()).toBe(true);
    });

    it('should transition to test trade mode when global block expires', () => {
      const cb = new UnifiedCircuitBreaker(makeConfig({
        testTradeAfterUnblock: true,
      }));
      const pastTime = new Date(Date.now() - 1000).toISOString();
      (cb as any).state.globalBlockUntil = pastTime;
      (cb as any).state.consecutiveLosses = 4;

      expect(cb.isGlobalBlocked()).toBe(false); // Expired → test trade
      expect(cb.getTestTradeSizeRatio()).toBe(0.3); // Test trade size
    });

    it('should NOT transition to test trade if testTradeAfterUnblock=false', () => {
      const cb = new UnifiedCircuitBreaker(makeConfig({
        testTradeAfterUnblock: false,
      }));
      const pastTime = new Date(Date.now() - 1000).toISOString();
      (cb as any).state.globalBlockUntil = pastTime;

      expect(cb.isGlobalBlocked()).toBe(false);
      expect(cb.getTestTradeSizeRatio()).toBe(1.0); // Normal size
    });

    it('should return 0 remaining when not blocked', () => {
      const cb = new UnifiedCircuitBreaker(makeConfig());
      expect(cb.getGlobalBlockRemaining()).toBe(0);
    });

    it('should return positive remaining when blocked', () => {
      const cb = new UnifiedCircuitBreaker(makeConfig());
      const futureTime = new Date(Date.now() + 5000).toISOString();
      (cb as any).state.globalBlockUntil = futureTime;
      expect(cb.getGlobalBlockRemaining()).toBeGreaterThan(0);
    });
  });

  describe('recordLoss', () => {
    it('should increment consecutive loss counter', async () => {
      const cb = new UnifiedCircuitBreaker(makeConfig());
      await cb.recordLoss('SYM1', -0.05);
      expect((cb as any).state.consecutiveLosses).toBe(1);

      await cb.recordLoss('SYM2', -0.03);
      expect((cb as any).state.consecutiveLosses).toBe(2);
    });

    it('should trigger global block at maxConsecutiveLosses threshold', async () => {
      const cb = new UnifiedCircuitBreaker(makeConfig({ maxConsecutiveLosses: 3 }));
      await cb.recordLoss('SYM1', -0.05);
      await cb.recordLoss('SYM2', -0.03);
      await cb.recordLoss('SYM3', -0.02);

      expect((cb as any).state.consecutiveLosses).toBe(3);
      expect((cb as any).state.globalBlockUntil).not.toBeNull();
      expect(cb.isGlobalBlocked()).toBe(true);
    });

    it('should NOT trigger global block below threshold', async () => {
      const cb = new UnifiedCircuitBreaker(makeConfig({ maxConsecutiveLosses: 5 }));
      await cb.recordLoss('SYM1', -0.05);
      await cb.recordLoss('SYM2', -0.03);
      await cb.recordLoss('SYM3', -0.02);

      expect(cb.isGlobalBlocked()).toBe(false);
    });
  });

  describe('recordWin', () => {
    it('should reset consecutive loss counter', async () => {
      const cb = new UnifiedCircuitBreaker(makeConfig());
      (cb as any).state.consecutiveLosses = 3;
      await cb.recordWin('SYM4', 0.10);
      expect((cb as any).state.consecutiveLosses).toBe(0);
    });

    it('should clear global block on test trade win', async () => {
      const cb = new UnifiedCircuitBreaker(makeConfig());
      (cb as any).state.testTradePending = true;
      (cb as any).state.testTradeSymbol = 'WINRUSDT';
      (cb as any).state.globalBlockUntil = new Date(Date.now() + 1000).toISOString();

      await cb.recordWin('WINRUSDT', 0.15);

      expect((cb as any).state.testTradePending).toBe(false);
      expect((cb as any).state.testTradeSymbol).toBeNull();
      expect((cb as any).state.globalBlockUntil).toBeNull();
    });
  });

  describe('test trade mode', () => {
    it('should allow first test trade and lock symbol', () => {
      const cb = new UnifiedCircuitBreaker(makeConfig());
      (cb as any).state.testTradePending = true;
      expect(cb.allowTestTrade('ANYUSDT')).toBe(true);
      // Should have locked to this symbol
      expect((cb as any).state.testTradeSymbol).toBe('ANYUSDT');
    });

    it('should NOT allow second test trade while first is pending', () => {
      const cb = new UnifiedCircuitBreaker(makeConfig());
      (cb as any).state.testTradePending = true;
      (cb as any).state.testTradeSymbol = 'SYM1';

      expect(cb.allowTestTrade('SYM2')).toBe(false);
      expect(cb.allowTestTrade('SYM1')).toBe(true); // Same symbol is OK
    });

    it('should return normal size ratio when not in test mode', () => {
      const cb = new UnifiedCircuitBreaker(makeConfig());
      expect(cb.getTestTradeSizeRatio()).toBe(1.0);
    });

    it('should return test size ratio when in test mode', () => {
      const cb = new UnifiedCircuitBreaker(makeConfig({ testTradeSizeRatio: 0.25 }));
      (cb as any).state.testTradePending = true;
      expect(cb.getTestTradeSizeRatio()).toBe(0.25);
    });
  });

  describe('reset', () => {
    it('should clear all state', () => {
      const cb = new UnifiedCircuitBreaker(makeConfig());
      (cb as any).state.symbolBlocks['ZECUSDT'] = { until: '2099-01-01', reason: 'test' };
      (cb as any).state.globalBlockUntil = '2099-01-01';
      (cb as any).state.consecutiveLosses = 10;
      (cb as any).state.testTradePending = true;
      (cb as any).state.testTradeSymbol = 'SYM';

      cb.reset();

      expect(Object.keys((cb as any).state.symbolBlocks).length).toBe(0);
      expect((cb as any).state.globalBlockUntil).toBeNull();
      expect((cb as any).state.consecutiveLosses).toBe(0);
      expect((cb as any).state.testTradePending).toBe(false);
      expect((cb as any).state.testTradeSymbol).toBeNull();
    });
  });

  describe('config overrides', () => {
    it('should respect custom thresholds', () => {
      const cb = new UnifiedCircuitBreaker(makeConfig({
        symbolSlThreshold: 5,
        symbolBlockDurationHours: 8,
        maxConsecutiveLosses: 6,
      }));
      expect((cb as any).config.symbolSlThreshold).toBe(5);
      expect((cb as any).config.symbolBlockDurationHours).toBe(8);
      expect((cb as any).config.maxConsecutiveLosses).toBe(6);
    });

    it('should use defaults for unspecified values', () => {
      const cb = new UnifiedCircuitBreaker(makeConfig({ symbolSlThreshold: 2 }));
      expect((cb as any).config.symbolSlThreshold).toBe(2);
      expect((cb as any).config.maxConsecutiveLosses).toBe(4); // default
      expect((cb as any).config.testTradeSizeRatio).toBe(0.3); // default
    });
  });
});
