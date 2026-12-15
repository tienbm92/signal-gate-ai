/**
 * Unit tests for ConsecutiveLossTracker
 *
 * Covers:
 * - Config loading (valid, missing, disabled)
 * - Loss counting (0, 1, 2, 3+ losses within 4h window)
 * - Cooldown status for single symbol
 * - Cooldown status for multiple symbols
 * - Cache behavior (TTL, reload)
 * - DB query error handling
 * - Timezone regression (::timestamptz vs ::timestamp)
 */

// Jest globals: describe, it, expect, beforeEach, afterEach, jest — no imports needed
import { readFileSync, existsSync } from 'fs';

// Mock fs module
jest.mock('fs', () => ({
  readFileSync: jest.fn(),
  existsSync: jest.fn(),
}));

// Create mock query function we can control per test
const mockQuery = jest.fn();

// Mock DB connection
jest.mock('../../db/connection', () => ({
  getPool: jest.fn(() => ({
    query: mockQuery,
  })),
}));

// Import after mocks
import { getPool } from '../../db/connection';

// Import functions under test via require to avoid hoisting issues
let getCooldownStatus: any;
let isSymbolOnCooldown: any;
let reloadCooldownConfig: any;

beforeAll(async () => {
  const mod = await import('../consecutiveLossTracker');
  getCooldownStatus = mod.getCooldownStatus;
  isSymbolOnCooldown = mod.isSymbolOnCooldown;
  reloadCooldownConfig = mod.reloadCooldownConfig;
});

describe('ConsecutiveLossTracker', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockQuery.mockReset();
    reloadCooldownConfig?.();
  });

  describe('loadConfig', () => {
    it('should return null when config file does not exist', async () => {
      (existsSync as jest.Mock).mockReturnValue(false);

      const result = await getCooldownStatus();

      expect(result.size).toBe(0);
    });

    it('should return null when consecutiveLossCooldown is disabled', async () => {
      (existsSync as jest.Mock).mockReturnValue(true);
      (readFileSync as jest.Mock).mockReturnValue(JSON.stringify({
        dynamicAdjustments: {
          consecutiveLossCooldown: {
            enabled: false,
            rules: [
              { losses: 2, cooldownMin: 120, reason: 'test' },
            ],
          },
        },
      }));

      const result = await getCooldownStatus();

      expect(result.size).toBe(0);
    });

    it('should return null when rules array is missing', async () => {
      (existsSync as jest.Mock).mockReturnValue(true);
      (readFileSync as jest.Mock).mockReturnValue(JSON.stringify({
        dynamicAdjustments: {
          consecutiveLossCooldown: {
            enabled: true,
          },
        },
      }));

      const result = await getCooldownStatus();

      expect(result.size).toBe(0);
    });

    it('should load valid config with rules', async () => {
      (existsSync as jest.Mock).mockReturnValue(true);
      (readFileSync as jest.Mock).mockReturnValue(JSON.stringify({
        dynamicAdjustments: {
          consecutiveLossCooldown: {
            enabled: true,
            rules: [
              { losses: 1, cooldownMin: 30, reason: 'auto_cooldown_after_sl' },
              { losses: 2, cooldownMin: 120, reason: 'auto_blacklist_multiple_sl' },
              { losses: 3, cooldownMin: 360, reason: 'auto_blacklist_repeated_loss' },
            ],
          },
        },
      }));

      // Mock DB to return 0 losses
      mockQuery.mockResolvedValue({ rows: [] });

      const result = await getCooldownStatus();

      // Should query DB and return empty map (no losses)
      expect(mockQuery).toHaveBeenCalled();
      expect(result.size).toBe(0);
    });
  });

  describe('isSymbolOnCooldown', () => {
    beforeEach(() => {
      (existsSync as jest.Mock).mockReturnValue(true);
      (readFileSync as jest.Mock).mockReturnValue(JSON.stringify({
        dynamicAdjustments: {
          consecutiveLossCooldown: {
            enabled: true,
            rules: [
              { losses: 1, cooldownMin: 30, reason: 'auto_cooldown_after_sl' },
              { losses: 2, cooldownMin: 120, reason: 'auto_blacklist_multiple_sl' },
              { losses: 3, cooldownMin: 360, reason: 'auto_blacklist_repeated_loss' },
            ],
          },
        },
      }));
    });

    it('should return blocked: false when symbol has 0 losses', async () => {
      mockQuery.mockResolvedValue({ rows: [] });

      const result = await isSymbolOnCooldown('BTCUSDT');

      expect(result.blocked).toBe(false);
      expect(result.lossCount).toBe(0);
      expect(result.cooldownMin).toBe(0);
    });

    it('should return blocked: true with 30min cooldown when symbol has 1 loss', async () => {
      mockQuery.mockResolvedValue({
        rows: [{ symbol: 'BTCUSDT', loss_count: '1' }],
      });

      const result = await isSymbolOnCooldown('BTCUSDT');

      expect(result.blocked).toBe(true);
      expect(result.lossCount).toBe(1);
      expect(result.cooldownMin).toBe(30);
      expect(result.reason).toBe('auto_cooldown_after_sl');
    });

    it('should return blocked: true with 120min cooldown when symbol has 2 losses', async () => {
      mockQuery.mockResolvedValue({
        rows: [{ symbol: 'BTCUSDT', loss_count: '2' }],
      });

      const result = await isSymbolOnCooldown('BTCUSDT');

      expect(result.blocked).toBe(true);
      expect(result.lossCount).toBe(2);
      expect(result.cooldownMin).toBe(120);
      expect(result.reason).toBe('auto_blacklist_multiple_sl');
    });

    it('should return blocked: true with 360min cooldown when symbol has 3 losses', async () => {
      mockQuery.mockResolvedValue({
        rows: [{ symbol: 'BTCUSDT', loss_count: '3' }],
      });

      const result = await isSymbolOnCooldown('BTCUSDT');

      expect(result.blocked).toBe(true);
      expect(result.lossCount).toBe(3);
      expect(result.cooldownMin).toBe(360);
      expect(result.reason).toBe('auto_blacklist_repeated_loss');
    });

    it('should return blocked: false for symbol not in results', async () => {
      mockQuery.mockResolvedValue({
        rows: [{ symbol: 'ETHUSDT', loss_count: '2' }],
      });

      const result = await isSymbolOnCooldown('BTCUSDT');

      expect(result.blocked).toBe(false);
      expect(result.lossCount).toBe(0);
    });
  });

  describe('getCooldownStatus', () => {
    beforeEach(() => {
      (existsSync as jest.Mock).mockReturnValue(true);
      (readFileSync as jest.Mock).mockReturnValue(JSON.stringify({
        dynamicAdjustments: {
          consecutiveLossCooldown: {
            enabled: true,
            rules: [
              { losses: 1, cooldownMin: 30, reason: 'auto_cooldown_after_sl' },
              { losses: 2, cooldownMin: 120, reason: 'auto_blacklist_multiple_sl' },
              { losses: 3, cooldownMin: 360, reason: 'auto_blacklist_repeated_loss' },
            ],
          },
        },
      }));
    });

    it('should return empty map when no symbols have losses', async () => {
      mockQuery.mockResolvedValue({ rows: [] });

      const result = await getCooldownStatus();

      expect(result.size).toBe(0);
    });

    it('should return cooldown info for multiple symbols', async () => {
      mockQuery.mockResolvedValue({
        rows: [
          { symbol: 'BTCUSDT', loss_count: '2' },
          { symbol: 'ETHUSDT', loss_count: '3' },
          { symbol: 'SOLUSDT', loss_count: '1' },
        ],
      });

      const result = await getCooldownStatus();

      expect(result.size).toBe(3);

      const btc = result.get('BTCUSDT');
      expect(btc?.blocked).toBe(true);
      expect(btc?.lossCount).toBe(2);
      expect(btc?.cooldownMin).toBe(120);

      const eth = result.get('ETHUSDT');
      expect(eth?.blocked).toBe(true);
      expect(eth?.lossCount).toBe(3);
      expect(eth?.cooldownMin).toBe(360);

      const sol = result.get('SOLUSDT');
      expect(sol?.blocked).toBe(true);
      expect(sol?.lossCount).toBe(1);
      expect(sol?.cooldownMin).toBe(30);
    });

    it('should apply highest matching rule for each symbol', async () => {
      mockQuery.mockResolvedValue({
        rows: [{ symbol: 'CLOUSDT', loss_count: '5' }],
      });

      const result = await getCooldownStatus();

      const clo = result.get('CLOUSDT');
      // 5 losses >= 3, so highest rule (3 losses) should apply
      expect(clo?.cooldownMin).toBe(360);
      expect(clo?.reason).toBe('auto_blacklist_repeated_loss');
    });
  });

  describe('cache behavior', () => {
    it('should reload config after reloadCooldownConfig()', async () => {
      (existsSync as jest.Mock).mockReturnValue(true);
      (readFileSync as jest.Mock).mockReturnValue(JSON.stringify({
        dynamicAdjustments: {
          consecutiveLossCooldown: {
            enabled: true,
            rules: [{ losses: 2, cooldownMin: 120, reason: 'test' }],
          },
        },
      }));

      mockQuery.mockResolvedValue({ rows: [] });

      // Count readFileSync calls before
      const before = (readFileSync as jest.Mock).mock.calls.length;

      // First call
      await getCooldownStatus();

      // Second call within TTL — should use cache, not re-read file
      await getCooldownStatus();
      // readFileSync should NOT have been called again (cache hit)
      // Note: loadConfig reads file on first call, caches for 30s
      const afterSecond = (readFileSync as jest.Mock).mock.calls.length;
      // First call reads config, second uses cache → no additional read
      expect(afterSecond).toBe(before + 1);

      // Reload config
      reloadCooldownConfig();

      // Third call — should read file again
      await getCooldownStatus();
      const afterReload = (readFileSync as jest.Mock).mock.calls.length;
      expect(afterReload).toBe(before + 2);
    });
  });

  describe('error handling', () => {
    it('should return blocked: false when config file is invalid JSON', async () => {
      (existsSync as jest.Mock).mockReturnValue(true);
      (readFileSync as jest.Mock).mockReturnValue('{ invalid json }');

      const result = await isSymbolOnCooldown('BTCUSDT');

      expect(result.blocked).toBe(false);
    });

    it('should throw when DB query throws error', async () => {
      (existsSync as jest.Mock).mockReturnValue(true);
      (readFileSync as jest.Mock).mockReturnValue(JSON.stringify({
        dynamicAdjustments: {
          consecutiveLossCooldown: {
            enabled: true,
            rules: [{ losses: 2, cooldownMin: 120, reason: 'test' }],
          },
        },
      }));

      mockQuery.mockRejectedValue(new Error('DB connection failed'));

      await expect(isSymbolOnCooldown('BTCUSDT')).rejects.toThrow('DB connection failed');
    });
  });

  describe('timezone regression — text created_at with timestamptz cast', () => {
    beforeEach(() => {
      (existsSync as jest.Mock).mockReturnValue(true);
      (readFileSync as jest.Mock).mockReturnValue(JSON.stringify({
        dynamicAdjustments: {
          consecutiveLossCooldown: {
            enabled: true,
            rules: [
              { losses: 3, cooldownMin: 360, reason: 'auto_blacklist_repeated_loss' },
            ],
          },
        },
      }));
    });

    it('should use ::timestamptz cast, not ::timestamp (timezone bug fix)', async () => {
      let capturedSQL = '';
      mockQuery.mockImplementation((sql: string) => {
        capturedSQL = sql;
        return Promise.resolve({ rows: [] });
      });

      await isSymbolOnCooldown('ZECUSDT');

      // MUST use ::timestamptz, NOT bare ::timestamp (causes timezone mismatch with TEXT column)
      // Note: '::timestamptz' contains '::timestamp' as substring, so use regex with word boundary
      expect(capturedSQL).toMatch(/created_at::timestamptz\b/);
      expect(capturedSQL).not.toMatch(/created_at::timestamp\s/);
    });

    it('should detect losses from text-format created_at with timezone offset', async () => {
      mockQuery.mockResolvedValue({
        rows: [{ symbol: 'ZECUSDT', loss_count: '15' }],
      });

      const result = await isSymbolOnCooldown('ZECUSDT');

      // 15 losses >= 3 → 360min cooldown
      expect(result.blocked).toBe(true);
      expect(result.lossCount).toBe(15);
      expect(result.cooldownMin).toBe(360);
      expect(result.reason).toBe('auto_blacklist_repeated_loss');
    });
  });
});
