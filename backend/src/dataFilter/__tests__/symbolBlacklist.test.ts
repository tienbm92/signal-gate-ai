/**
 * Unit tests — Symbol Blacklist (Three-Tier System)
 *
 * Tier 1: PERMANENT_BLACKLIST (hardcoded)
 * Tier 2: PERFORMANCE_BLACKLIST (hardcoded, auto-expires after 7d)
 * Tier 3: Dynamic from symbol_profiles table (cached 6h)
 */

import { filterBlacklist, isBlacklisted, getActiveBlacklist, PERMANENT_BLACKLIST, PERFORMANCE_BLACKLIST, computeAutoBlacklist, AutoBlacklistConfig, SymbolProfileSummary, invalidateBlacklistCache } from '../symbolBlacklist';
import { getTimeBasedScanInterval, DEFAULT_TIME_FILTER } from '../timeBasedScan';
import { getDb } from '../../db/connection';

// Mock DB connection
jest.mock('../../db/connection');

// ─── Tier 1 + Tier 2 Tests ────────────────────────────────────────────────

describe('Two-Tier Blacklist System', () => {
    beforeEach(() => {
        invalidateBlacklistCache();
        jest.clearAllMocks();
        // Mock DB to return empty for all dynamic blacklist tests in this block
        const mockDb = {
            select: jest.fn().mockReturnValue({
                from: jest.fn().mockResolvedValue([]),
            }),
        };
        (getDb as jest.Mock).mockReturnValue(mockDb);
    });

    it('PERMANENT_BLACKLIST should contain ZHIPUUSDT (requires Binance agreement)', () => {
        expect(PERMANENT_BLACKLIST).toContain('ZHIPUUSDT');
    });

    it('PERFORMANCE_BLACKLIST should contain SL=0 bug symbols (all expired since Jul 29)', () => {
        const sl0Symbols = PERFORMANCE_BLACKLIST.filter(e =>
            ['HYPEUSDT', 'NEARUSDT', 'WLDUSDT', 'WLFIUSDT'].includes(e.symbol)
        );
        expect(sl0Symbols).toHaveLength(4);
        for (const e of sl0Symbols) {
            expect(new Date(e.expiresAt).getTime()).toBeLessThanOrEqual(Date.now());
        }
    });

    it('PERFORMANCE_BLACKLIST entries should auto-expire after 7 days (banned Jul 22 → expired Jul 29)', () => {
        const now = Date.now();
        let expiredCount = 0;
        for (const e of PERFORMANCE_BLACKLIST) {
            const bannedAt = new Date(e.bannedAt).getTime();
            const expiresAt = new Date(e.expiresAt).getTime();
            const diffDays = (expiresAt - bannedAt) / (1000 * 60 * 60 * 24);
            expect(diffDays).toBeCloseTo(7, 1);
            if (expiresAt <= now) expiredCount++;
        }
        expect(expiredCount).toBe(PERFORMANCE_BLACKLIST.length);
    });

    it('getActiveBlacklist() should include only permanent entries (all performance expired)', async () => {
        const active = await getActiveBlacklist();
        expect(active).toContain('ZHIPUUSDT');
        expect(active).toEqual(['ZHIPUUSDT']);
    });

    it('getActiveBlacklist() should return only permanent when all performance expired', async () => {
        const active = await getActiveBlacklist();
        expect(active.length).toBe(PERMANENT_BLACKLIST.length);
        expect(active).toEqual(PERMANENT_BLACKLIST);
    });

    it('should filter all bad symbols from mixed list', async () => {
        const symbols = ['BTCUSDT', 'HYPEUSDT', 'LITUSDT', 'WLDUSDT', 'ZHIPUUSDT'];
        const blacklist = ['HYPEUSDT', 'WLDUSDT', 'ZHIPUUSDT'];

        const result = await filterBlacklist(symbols, blacklist);

        expect(result.symbols).toEqual(['BTCUSDT', 'LITUSDT']);
    });

    it('should handle empty blacklist (all symbols pass)', async () => {
        const symbols = ['BTCUSDT', 'ETHUSDT', 'LITUSDT'];
        const blacklist: string[] = [];

        const result = await filterBlacklist(symbols, blacklist);

        expect(result.symbols).toEqual(symbols);
        expect(result.filteredCount).toBe(0);
    });

    it('should handle all symbols blacklisted (empty result)', async () => {
        const symbols = ['HYPEUSDT', 'WLDUSDT'];
        const blacklist = ['HYPEUSDT', 'WLDUSDT'];

        const result = await filterBlacklist(symbols, blacklist);

        expect(result.symbols).toEqual([]);
        expect(result.filteredCount).toBe(2);
    });

    it('should be case-insensitive', async () => {
        const symbols = ['BTCUSDT', 'hypeusdt'];
        const blacklist = ['HYPEUSDT'];

        const result = await filterBlacklist(symbols, blacklist);

        expect(result.symbols).toEqual(['BTCUSDT']);
    });

    it('should return filteredCount and filteredSymbols', async () => {
        const symbols = ['BTCUSDT', 'HYPEUSDT', 'WLDUSDT', 'LITUSDT'];
        const blacklist = ['HYPEUSDT', 'WLDUSDT'];

        const result = await filterBlacklist(symbols, blacklist);

        expect(result.filteredCount).toBe(2);
        expect(result.filteredSymbols).toEqual(['HYPEUSDT', 'WLDUSDT']);
        expect(result.symbols).toEqual(['BTCUSDT', 'LITUSDT']);
    });

    it('should use active blacklist when no blacklist provided', async () => {
        const symbols = ['BTCUSDT', 'ZHIPUUSDT', 'LITUSDT'];
        const result = await filterBlacklist(symbols);

        expect(result.symbols).toContain('BTCUSDT');
        expect(result.symbols).toContain('LITUSDT');
        expect(result.symbols).not.toContain('ZHIPUUSDT');
    });
});

describe('getTimeBasedScanInterval', () => {
    it('should return 30min (1800s) during night hours (23:00 VN)', () => {
        const result = getTimeBasedScanInterval(new Date('2026-05-23T16:00:00Z'), 'Asia/Ho_Chi_Minh');
        expect(result.intervalMs).toBe(1_800_000);
        expect(result.slot).toBe('night');
    });

    it('should return 30min (1800s) during night hours (02:00 VN)', () => {
        const result = getTimeBasedScanInterval(new Date('2026-05-22T19:00:00Z'), 'Asia/Ho_Chi_Minh');
        expect(result.intervalMs).toBe(1_800_000);
        expect(result.slot).toBe('night');
    });

    it('should return 10min (600s) during morning hours (08:00 VN)', () => {
        const result = getTimeBasedScanInterval(new Date('2026-05-23T01:00:00Z'), 'Asia/Ho_Chi_Minh');
        expect(result.intervalMs).toBe(600_000);
        expect(result.slot).toBe('morning');
    });

    it('should return 15min (900s) during afternoon hours (16:00 VN)', () => {
        const result = getTimeBasedScanInterval(new Date('2026-05-23T09:00:00Z'), 'Asia/Ho_Chi_Minh');
        expect(result.intervalMs).toBe(900_000);
        expect(result.slot).toBe('afternoon');
    });

    it('should use default interval if timezone is invalid', () => {
        const result = getTimeBasedScanInterval(new Date('2026-05-23T01:00:00Z'), 'Invalid/Timezone');
        expect(result.slot).toBe('night');
    });

    it('should use morning scan interval for 08:00 VN (01:00 UTC)', () => {
        const result = getTimeBasedScanInterval(new Date('2026-05-23T01:00:00Z'), 'Asia/Ho_Chi_Minh');
        expect(result.intervalMs).toBe(600_000);
        expect(result.slot).toBe('morning');
    });
});

describe('isBlacklisted (EntryWorker safety check)', () => {
    beforeEach(() => {
        invalidateBlacklistCache();
        jest.clearAllMocks();
        const mockDb = {
            select: jest.fn().mockReturnValue({
                from: jest.fn().mockResolvedValue([]),
            }),
        };
        (getDb as jest.Mock).mockReturnValue(mockDb);
    });

    it('should return true for blacklisted symbol', async () => {
        expect(await isBlacklisted('HYPEUSDT', ['HYPEUSDT', 'WLDUSDT'])).toBe(true);
    });

    it('should return false for non-blacklisted symbol', async () => {
        expect(await isBlacklisted('BTCUSDT', ['HYPEUSDT', 'WLDUSDT'])).toBe(false);
    });

    it('should handle empty blacklist (always false)', async () => {
        expect(await isBlacklisted('HYPEUSDT', [])).toBe(false);
    });

    it('should be case-insensitive', async () => {
        expect(await isBlacklisted('hypeusdt', ['HYPEUSDT'])).toBe(true);
    });
});

// ─── computeAutoBlacklist (pure function tests) ────────────────────────────

describe('computeAutoBlacklist — from symbol_profiles', () => {
  const defaultConfig: AutoBlacklistConfig = {
    minTrades: 5,
    maxWinRate: 0.30,
    minLossUsdt: -1.0,
    lookbackDays: 7,
  };

  const makeProfile = (overrides: Partial<SymbolProfileSummary> = {}): SymbolProfileSummary => ({
    symbol: 'TESTUSDT',
    longWinRate: 0.20,
    shortWinRate: 0.25,
    totalTrades: 10,
    totalPnlUsdt: -3.0,
    lastTradeAt: new Date().toISOString(),
    ...overrides,
  });

  it('should blacklist symbol with <30% WR and >= 5 trades', () => {
    const profiles = [makeProfile({ symbol: 'BADUSDT', longWinRate: 0.20, shortWinRate: 0.25 })];
    const result = computeAutoBlacklist(profiles, defaultConfig);
    expect(result).toContain('BADUSDT');
  });

  it('should NOT blacklist symbol with >30% WR', () => {
    const profiles = [makeProfile({ symbol: 'GOODUSDT', longWinRate: 0.45, shortWinRate: 0.40 })];
    const result = computeAutoBlacklist(profiles, defaultConfig);
    expect(result).not.toContain('GOODUSDT');
  });

  it('should NOT blacklist symbol with < 5 trades (insufficient data)', () => {
    const profiles = [makeProfile({ symbol: 'NEWUSDT', longWinRate: 0.10, shortWinRate: 0.10, totalTrades: 3 })];
    const result = computeAutoBlacklist(profiles, defaultConfig);
    expect(result).not.toContain('NEWUSDT');
  });

  it('should blacklist symbol with positive PnL but terrible WR', () => {
    const profiles = [makeProfile({ symbol: 'LUCKYUSDT', longWinRate: 0.15, shortWinRate: 0.15, totalPnlUsdt: 0.50 })];
    const result = computeAutoBlacklist(profiles, defaultConfig);
    expect(result).toContain('LUCKYUSDT');
  });

  it('should skip symbols with stale lastTradeAt (>7 days)', () => {
    const staleDate = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    const profiles = [makeProfile({ symbol: 'STALEUSDT', longWinRate: 0.10, shortWinRate: 0.10, lastTradeAt: staleDate })];
    const result = computeAutoBlacklist(profiles, defaultConfig);
    expect(result).not.toContain('STALEUSDT');
  });

  it('should handle empty profiles', () => {
    expect(computeAutoBlacklist([], defaultConfig)).toEqual([]);
  });

  it('should use worst win rate (LONG or SHORT) for decision', () => {
    const profiles = [makeProfile({ symbol: 'MIXEDUSDT', longWinRate: 0.70, shortWinRate: 0.10, totalTrades: 20 })];
    const result = computeAutoBlacklist(profiles, defaultConfig);
    expect(result).toContain('MIXEDUSDT');
  });

  it('should NOT blacklist if both LONG and SHORT WR are good', () => {
    const profiles = [makeProfile({ symbol: 'BOTHGOOD', longWinRate: 0.60, shortWinRate: 0.55, totalTrades: 30 })];
    const result = computeAutoBlacklist(profiles, defaultConfig);
    expect(result).not.toContain('BOTHGOOD');
  });

  it('should blacklist multiple bad symbols', () => {
    const profiles = [
      makeProfile({ symbol: 'BAD1', longWinRate: 0.10, totalTrades: 10 }),
      makeProfile({ symbol: 'BAD2', shortWinRate: 0.05, totalTrades: 15 }),
      makeProfile({ symbol: 'GOOD', longWinRate: 0.50, shortWinRate: 0.40, totalTrades: 20 }),
    ];
    const result = computeAutoBlacklist(profiles, defaultConfig);
    expect(result).toEqual(['BAD1', 'BAD2']);
    expect(result).not.toContain('GOOD');
  });
});

// ─── Tier 3: Dynamic Blacklist Integration Tests ───────────────────────────

/**
 * Helper: create a mock DB that returns the given profiles from select().from()
 * Drizzle ORM: db.select().from(table) returns Promise<Row[]>
 */
function mockDbReturns(profiles: any[]) {
    const mockDb = {
        select: jest.fn().mockReturnValue({
            from: jest.fn().mockResolvedValue(profiles),
        }),
    };
    (getDb as jest.Mock).mockReturnValue(mockDb);
    return mockDb;
}

describe('getActiveBlacklist() with dynamic blacklist from DB', () => {
  beforeEach(() => {
    invalidateBlacklistCache();
    jest.clearAllMocks();
  });

  it('should include symbols from symbol_profiles when win rate < 30%', async () => {
    mockDbReturns([
      {
        symbol: 'ZECUSDT',
        longWinRate: 0.15,
        shortWinRate: 0.44,
        totalTrades: 61,
        totalPnlUsdt: -3.46,
        lastTradeAt: new Date().toISOString(),
      },
    ]);

    const blacklist = await getActiveBlacklist();

    expect(blacklist).toContain('ZECUSDT');
  });

  it('should cache dynamic blacklist for 6 hours', async () => {
    const mockDb = mockDbReturns([
      {
        symbol: 'BADUSDT',
        longWinRate: 0.10,
        shortWinRate: 0.20,
        totalTrades: 10,
        totalPnlUsdt: -2.0,
        lastTradeAt: new Date().toISOString(),
      },
    ]);

    // Call twice within 6 hours
    await getActiveBlacklist();
    await getActiveBlacklist();

    // select() should only be called once (second call uses cache)
    expect(mockDb.select).toHaveBeenCalledTimes(1);
  });

  it('should merge static and dynamic blacklists', async () => {
    mockDbReturns([
      {
        symbol: 'ZECUSDT',
        longWinRate: 0.15,
        shortWinRate: 0.44,
        totalTrades: 61,
        totalPnlUsdt: -3.46,
        lastTradeAt: new Date().toISOString(),
      },
    ]);

    const blacklist = await getActiveBlacklist();

    expect(blacklist).toContain('ZHIPUUSDT'); // permanent
    expect(blacklist).toContain('ZECUSDT');   // dynamic
  });

  it('should handle DB errors gracefully and return static blacklist', async () => {
    const mockDb = {
        select: jest.fn().mockReturnValue({
            from: jest.fn().mockRejectedValue(new Error('DB connection failed')),
        }),
    };
    (getDb as jest.Mock).mockReturnValue(mockDb);

    const blacklist = await getActiveBlacklist();

    // Should still return permanent blacklist
    expect(blacklist).toContain('ZHIPUUSDT');
    // Dynamic blacklist should be empty (DB error)
    expect(blacklist).toEqual(['ZHIPUUSDT']);
  });

  it('should invalidate cache when invalidateBlacklistCache() is called', async () => {
    const mockDb = mockDbReturns([
      {
        symbol: 'BADUSDT',
        longWinRate: 0.10,
        shortWinRate: 0.20,
        totalTrades: 10,
        totalPnlUsdt: -2.0,
        lastTradeAt: new Date().toISOString(),
      },
    ]);

    // First call
    await getActiveBlacklist();
    expect(mockDb.select).toHaveBeenCalledTimes(1);

    // Invalidate cache
    invalidateBlacklistCache();

    // Second call should query DB again
    await getActiveBlacklist();
    expect(mockDb.select).toHaveBeenCalledTimes(2);
  });

  it('should deduplicate symbols in final blacklist', async () => {
    mockDbReturns([
      {
        symbol: 'ZHIPUUSDT', // Already in permanent blacklist
        longWinRate: 0.10,
        shortWinRate: 0.20,
        totalTrades: 10,
        totalPnlUsdt: -2.0,
        lastTradeAt: new Date().toISOString(),
      },
    ]);

    const blacklist = await getActiveBlacklist();

    // Should not duplicate ZHIPUUSDT
    const zhipuCount = blacklist.filter(s => s === 'ZHIPUUSDT').length;
    expect(zhipuCount).toBe(1);
  });

  it('should NOT blacklist symbols with >= 30% win rate', async () => {
    mockDbReturns([
      {
        symbol: 'BTCUSDT',
        longWinRate: 0.40,
        shortWinRate: 0.43,
        totalTrades: 31,
        totalPnlUsdt: -1.48,
        lastTradeAt: new Date().toISOString(),
      },
    ]);

    const blacklist = await getActiveBlacklist();

    // BTCUSDT has worst WR = 0.40 >= 0.30 → NOT blacklisted
    expect(blacklist).not.toContain('BTCUSDT');
    // Only permanent should remain
    expect(blacklist).toEqual(['ZHIPUUSDT']);
  });
});
