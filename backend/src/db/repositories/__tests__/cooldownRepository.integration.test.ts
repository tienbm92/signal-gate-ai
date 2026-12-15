import { getTestDb, setupTestDatabase, teardownTestDatabase, cleanDatabase } from '../../testConnection';
import { CooldownRepository } from '../cooldownRepository';
import { users, symbolCooldowns } from '../../schema';
import { eq } from 'drizzle-orm';

const TEST_USER_ID = 'test-user';

async function createTestUser(db: any) {
  await db.insert(users).values({
    id: TEST_USER_ID,
    telegramUserId: 'test-telegram-12345',
    role: 'user',
    status: 'active',
  });
}

describe('Phase 1.2: Recovery Cooldown Integration', () => {
  let db: any;
  let repo: CooldownRepository;

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanDatabase();
    db = getTestDb();
    repo = new CooldownRepository(db);
  });

  describe('persistRecoveryFail', () => {
    it('should persist recovery failure with 4-hour cooldown by default', async () => {
      const userId = TEST_USER_ID;
      const exchange = 'binance';
      const symbol = 'BTCUSDT';

      await repo.persistRecoveryFail(userId, exchange, symbol);

      const result = await db.select().from(symbolCooldowns).where(eq(symbolCooldowns.symbol, symbol));

      expect(result).toBeDefined();
      expect(result.length).toBeGreaterThan(0);
      expect(result[0].cooldownType).toBe('RECOVERY_EMERGENCY_PNL');
      expect(result[0].cooldownUntil).toBeDefined();

      const cooldownTime = new Date(result[0].cooldownUntil);
      const now = new Date();
      const diffHours = (cooldownTime.getTime() - now.getTime()) / (1000 * 60 * 60);
      expect(diffHours).toBeCloseTo(4, 0);
    });

    it('should use custom cooldown duration when provided', async () => {
      const userId = TEST_USER_ID;
      const exchange = 'binance';
      const symbol = 'ETHUSDT';
      const customHours = 6;

      await repo.persistRecoveryFail(userId, exchange, symbol, customHours);

      const result = await db.select().from(symbolCooldowns).where(eq(symbolCooldowns.symbol, symbol));

      const cooldownTime = new Date(result[0].cooldownUntil);
      const now = new Date();
      const diffHours = (cooldownTime.getTime() - now.getTime()) / (1000 * 60 * 60);
      expect(diffHours).toBeCloseTo(customHours, 0);
    });

    it('should upsert when record already exists', async () => {
      const userId = TEST_USER_ID;
      const exchange = 'binance';
      const symbol = 'SOLUSDT';

      await repo.persistRecoveryFail(userId, exchange, symbol, 2);
      await repo.persistRecoveryFail(userId, exchange, symbol, 8);

      const result = await db.select().from(symbolCooldowns).where(eq(symbolCooldowns.symbol, symbol));

      const cooldownTime = new Date(result[0].cooldownUntil);
      const now = new Date();
      const diffHours = (cooldownTime.getTime() - now.getTime()) / (1000 * 60 * 60);
      expect(diffHours).toBeCloseTo(8, 0);
    });
  });

  describe('isRecoveryBanned', () => {
    it('should return true when recovery cooldown is active', async () => {
      const isBanned = await repo.isRecoveryBanned(TEST_USER_ID, 'binance', 'XRPUSDT');
      expect(isBanned).toBe(false);

      await repo.persistRecoveryFail(TEST_USER_ID, 'binance', 'XRPUSDT', 4);

      const isBannedAfter = await repo.isRecoveryBanned(TEST_USER_ID, 'binance', 'XRPUSDT');
      expect(isBannedAfter).toBe(true);
    });

    it('should return false when no cooldown exists', async () => {
      const isBanned = await repo.isRecoveryBanned(TEST_USER_ID, 'binance', 'DOGEUSDT');
      expect(isBanned).toBe(false);
    });

    it('should return false when cooldown has expired', async () => {
      const userId = TEST_USER_ID;
      const exchange = 'binance';
      const symbol = 'ADAUSDT';

      // Manually insert an expired cooldown
      await repo.upsert({
        userId,
        exchange,
        symbol,
        cooldownUntil: new Date(Date.now() - 1000).toISOString(), // 1 second ago
        cooldownType: 'RECOVERY_EMERGENCY_PNL',
      });

      const isBanned = await repo.isRecoveryBanned(userId, exchange, symbol);
      expect(isBanned).toBe(false);
    });

    it('should only check for RECOVERY_EMERGENCY_PNL type', async () => {
      const userId = TEST_USER_ID;
      const exchange = 'binance';
      const symbol = 'DOTUSDT';

      await repo.upsert({
        userId,
        exchange,
        symbol,
        cooldownUntil: new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString(),
        cooldownType: 'MANUAL_BLACKLIST',
      });

      const isBanned = await repo.isRecoveryBanned(userId, exchange, symbol);
      expect(isBanned).toBe(false);
    });

    it('should handle multiple symbols independently', async () => {
      const userId = TEST_USER_ID;
      const exchange = 'binance';

      await repo.persistRecoveryFail(userId, exchange, 'BTCUSDT', 4);
      await repo.persistRecoveryFail(userId, exchange, 'ETHUSDT', 2);

      const btcBanned = await repo.isRecoveryBanned(userId, exchange, 'BTCUSDT');
      const ethBanned = await repo.isRecoveryBanned(userId, exchange, 'ETHUSDT');
      const solBanned = await repo.isRecoveryBanned(userId, exchange, 'SOLUSDT');

      expect(btcBanned).toBe(true);
      expect(ethBanned).toBe(true);
      expect(solBanned).toBe(false);
    });
  });
});
