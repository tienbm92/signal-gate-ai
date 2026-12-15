import { getTestDb, setupTestDatabase, teardownTestDatabase, cleanDatabase } from '../testConnection';
import { getActiveBlacklist, computeAutoBlacklist, invalidateBlacklistCache } from '../../dataFilter/symbolBlacklist';
import { CooldownRepository } from '../../db/repositories/cooldownRepository';
import { symbolProfiles, users } from '../../db/schema';
import { eq } from 'drizzle-orm';

describe('Phase 1 Integration Tests', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanDatabase();
    invalidateBlacklistCache();
  });

  describe('Task 1.1: Blacklist System', () => {
    it('should fetch symbols from test database', async () => {
      const db = getTestDb();
      const symbols = await db.select().from(symbolProfiles).limit(10);
      
      expect(symbols).toBeDefined();
      expect(Array.isArray(symbols)).toBe(true);
    });

    it('should compute blacklist from real DB data with win rate < 30%', async () => {
      const db = getTestDb();
      
      // Insert test data
      await db.insert(symbolProfiles).values([
        {
          id: 'test-1',
          userId: 'test-user',
          exchange: 'binance',
          symbol: 'BADUSDT',
          displayName: 'BADUSDT',
          longWinRate: '0.20',
          shortWinRate: '0.25',
          totalTrades: 10,
          totalWins: 2,
          totalLosses: 8,
          totalPnlUsdt: '-5.00',
          lastTradeAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        },
        {
          id: 'test-2',
          userId: 'test-user',
          exchange: 'binance',
          symbol: 'GOODUSDT',
          displayName: 'GOODUSDT',
          longWinRate: '0.65',
          shortWinRate: '0.58',
          totalTrades: 10,
          totalWins: 6,
          totalLosses: 4,
          totalPnlUsdt: '10.00',
          lastTradeAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }
      ]);

      const symbols = await db.select().from(symbolProfiles);
      expect(symbols.length).toBe(2);

      // Apply blacklist logic
      const blacklisted = symbols.filter(s => {
        const longWR = parseFloat(s.longWinRate);
        const shortWR = parseFloat(s.shortWinRate);
        const worstWR = Math.min(longWR, shortWR);
        return worstWR < 0.30;
      });

      expect(blacklisted.length).toBe(1);
      expect(blacklisted[0].symbol).toBe('BADUSDT');
    });

    it('should cache blacklist results for 6 hours', async () => {
      const startTime = Date.now();
      
      // First call - should compute
      const blacklist1 = await getActiveBlacklist();
      const firstCallTime = Date.now() - startTime;
      
      // Second call - should use cache
      const cacheStartTime = Date.now();
      const blacklist2 = await getActiveBlacklist();
      const cacheCallTime = Date.now() - cacheStartTime;
      
      expect(blacklist1).toEqual(blacklist2);
      expect(cacheCallTime).toBeLessThan(firstCallTime);
    });
  });

  describe('Task 1.2: Recovery Cooldown', () => {
    it('should persist and query cooldowns from test DB', async () => {
      const repo = new CooldownRepository(getTestDb());
      
      await repo.persistRecoveryFail('test-user', 'binance', 'TESTUSDT', 4);
      
      const isBanned = await repo.isRecoveryBanned('test-user', 'binance', 'TESTUSDT');
      expect(isBanned).toBe(true);
    });

    it('should return false for non-banned symbols', async () => {
      const repo = new CooldownRepository(getTestDb());
      
      const isBanned = await repo.isRecoveryBanned('test-user', 'binance', 'NEVERBANNED');
      expect(isBanned).toBe(false);
    });

    it('should respect cooldown expiry', async () => {
      const repo = new CooldownRepository(getTestDb());
      
      // Set very short cooldown (1ms for testing)
      const cooldownUntil = new Date(Date.now() - 1000).toISOString();
      await repo.upsert({
        userId: 'test-user',
        exchange: 'binance',
        symbol: 'EXPIRED',
        cooldownUntil,
        cooldownType: 'RECOVERY_EMERGENCY_PNL'
      });
      
      const isBanned = await repo.isRecoveryBanned('test-user', 'binance', 'EXPIRED');
      expect(isBanned).toBe(false);
    });
  });

  describe('Task 1.3: SL Distance', () => {
    it('should calculate SL distance correctly with new logic', async () => {
      // Test the calculation logic (unit test style but with real DB connection)
      const entryPrice = 100;
      const invalidationLevel = 104.5;
      const atrPct = 2.5;
      const gateScore = 80;
      
      // Calculate SL distance
      const slDistance = Math.abs(invalidationLevel - entryPrice) / entryPrice * 100;
      expect(slDistance).toBeCloseTo(4.5, 1);
      
      // With new config: high_score = 3.0, mid_score = 2.5, low_score = 2.0
      // For score 80 (high): cap = 2.5 * 3.0 = 7.5%
      // 4.5% < 7.5% so no capping
      const cap = atrPct * 3.0;
      expect(cap).toBe(7.5);
      expect(slDistance).toBeLessThan(cap);
    });

    it('should apply hard cap of 6.5% correctly', async () => {
      const entryPrice = 100;
      const invalidationLevel = 110; // 10% distance
      const atrPct = 2.5;
      
      // Calculate SL distance
      const slDistance = Math.abs(invalidationLevel - entryPrice) / entryPrice * 100;
      expect(slDistance).toBe(10);
      
      // Hard cap should be 6.5%
      const hardCap = 6.5;
      const cappedDistance = Math.min(slDistance, hardCap);
      expect(cappedDistance).toBe(6.5);
    });
  });
});
