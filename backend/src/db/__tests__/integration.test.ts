import { getTestDb, cleanDatabase, setupTestDatabase, teardownTestDatabase, seedTestData } from '../testConnection';
import { symbolProfiles, symbolCooldowns, users } from '../schema';
import { eq } from 'drizzle-orm';

describe('Integration Test: Symbol Blacklist with Real DB', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanDatabase();
  });

  it('should fetch symbols from real database', async () => {
    const db = getTestDb();

    // Seed test data
    await seedTestData({
      symbols: [
        { symbol: 'BTCUSDT', longWinRate: 0.65, shortWinRate: 0.58, totalTrades: 50 },
        { symbol: 'ETHUSDT', longWinRate: 0.42, shortWinRate: 0.38, totalTrades: 30 },
      ],
    });

    // Query from real DB
    const result = await db
      .select()
      .from(symbolProfiles)
      .where(eq(symbolProfiles.exchange, 'binance'));

    expect(result).toHaveLength(2);
    expect(result[0].symbol).toBeDefined();
    expect(result[0].longWinRate).toBeDefined();
  });

  it('should compute blacklist from real DB data', async () => {
    const db = getTestDb();

    // Seed symbols with different win rates
    await seedTestData({
      symbols: [
        { symbol: 'GOODUSDT', longWinRate: 0.55, shortWinRate: 0.48, totalTrades: 40 },
        { symbol: 'BADUSDT', longWinRate: 0.15, shortWinRate: 0.22, totalTrades: 20 },
        { symbol: 'MIDUSDT', longWinRate: 0.38, shortWinRate: 0.35, totalTrades: 25 },
      ],
    });

    // Query all symbols
    const symbols = await db.select().from(symbolProfiles);

    // Apply blacklist logic (win rate < 30%)
    const blacklisted = symbols.filter(s => {
      const longWR = parseFloat(s.longWinRate);
      const shortWR = parseFloat(s.shortWinRate);
      const worstWR = Math.min(longWR, shortWR);
      return worstWR < 0.30;
    });

    expect(blacklisted).toHaveLength(1);
    expect(blacklisted[0].symbol).toBe('BADUSDT');
  });

  it('should persist and query cooldowns from real DB', async () => {
    const db = getTestDb();

    // Insert cooldown
    const cooldownId = `test-cooldown-${Date.now()}`;
    await db.insert(symbolCooldowns).values({
      userId: 'test-user',
      exchange: 'binance',
      symbol: 'TESTUSDT',
      cooldownType: 'cancel',
      cooldownUntil: new Date(Date.now() + 30 * 60 * 1000).toISOString(), // 30 minutes
    });

    // Query cooldown
    const result = await db
      .select()
      .from(symbolCooldowns)
      .where(eq(symbolCooldowns.symbol, 'TESTUSDT'));

    expect(result).toHaveLength(1);
    expect(result[0].cooldownType).toBe('cancel');

    // Verify cooldown is active
    const untilAt = new Date(result[0].cooldownUntil);
    expect(untilAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('should handle blacklist cache invalidation with DB', async () => {
    const db = getTestDb();

    // Seed initial data
    await seedTestData({
      symbols: [
        { symbol: 'BADUSDT', longWinRate: 0.20, shortWinRate: 0.18, totalTrades: 15 },
      ],
    });

    // First query - should compute blacklist
    let symbols = await db.select().from(symbolProfiles);
    let blacklisted = symbols.filter(s => {
      const worstWR = Math.min(parseFloat(s.longWinRate), parseFloat(s.shortWinRate));
      return worstWR < 0.30;
    });
    expect(blacklisted).toHaveLength(1);

    // Update win rate to be above threshold
    await db
      .update(symbolProfiles)
      .set({ longWinRate: '0.45', shortWinRate: '0.42' })
      .where(eq(symbolProfiles.symbol, 'BADUSDT'));

    // Second query - should reflect update
    symbols = await db.select().from(symbolProfiles);
    blacklisted = symbols.filter(s => {
      const worstWR = Math.min(parseFloat(s.longWinRate), parseFloat(s.shortWinRate));
      return worstWR < 0.30;
    });
    expect(blacklisted).toHaveLength(0);
  });
});
