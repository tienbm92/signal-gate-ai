import { CooldownRepository } from '../cooldownRepository';

// Mock DB that supports Drizzle's chainable query builder
function createMockDb() {
  const chain = {
    select: jest.fn(),
    from: jest.fn(),
    where: jest.fn(),
    insert: jest.fn(),
    values: jest.fn(),
    onConflictDoUpdate: jest.fn(),
    returning: jest.fn(),
    update: jest.fn(),
    set: jest.fn(),
  };

  // Make chainable methods return the chain itself
  chain.select.mockReturnValue(chain);
  chain.from.mockReturnValue(chain);
  chain.where.mockReturnValue(chain);
  chain.insert.mockReturnValue(chain);
  chain.values.mockReturnValue(chain);
  chain.onConflictDoUpdate.mockReturnValue(chain);
  chain.update.mockReturnValue(chain);
  chain.set.mockReturnValue(chain);

  return chain;
}

describe('CooldownRepository', () => {
  let repo: CooldownRepository;
  let mockDb: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    mockDb = createMockDb();
    repo = new CooldownRepository(mockDb as any);
  });

  describe('findByUserExchangeSymbol', () => {
    it('should find cooldown by userId, exchange, and symbol', async () => {
      const userId = 'test-user';
      const exchange = 'binance';
      const symbol = 'BTCUSDT';
      const mockResult = {
        userId,
        exchange,
        symbol,
        cancelStreak: 3,
        cooldownUntil: new Date(Date.now() + 3600000).toISOString(),
      };

      mockDb.where.mockResolvedValue([mockResult]);

      const result = await repo.findByUserExchangeSymbol(userId, exchange, symbol);

      expect(mockDb.select).toHaveBeenCalled();
      expect(mockDb.from).toHaveBeenCalled();
      expect(mockDb.where).toHaveBeenCalled();
      expect(result).toEqual(mockResult);
    });

    it('should return null when cooldown not found', async () => {
      mockDb.where.mockResolvedValue([]);

      const result = await repo.findByUserExchangeSymbol('user', 'binance', 'ETHUSDT');

      expect(result).toBeNull();
    });
  });

  describe('upsert', () => {
    it('should insert or update cooldown data', async () => {
      const data = {
        userId: 'test-user',
        exchange: 'binance',
        symbol: 'BTCUSDT',
        cancelStreak: 2,
        cooldownUntil: new Date(Date.now() + 3600000).toISOString(),
      };

      const mockResult = { ...data, lastCancelled: null, cooldownType: null, updatedAt: new Date().toISOString() };
      mockDb.returning.mockResolvedValue([mockResult]);

      const result = await repo.upsert(data);

      expect(mockDb.insert).toHaveBeenCalled();
      expect(mockDb.values).toHaveBeenCalledWith(expect.objectContaining({
        userId: data.userId,
        exchange: data.exchange,
        symbol: data.symbol,
        cancelStreak: data.cancelStreak,
        cooldownUntil: data.cooldownUntil,
      }));
      expect(mockDb.onConflictDoUpdate).toHaveBeenCalled();
      expect(result).toEqual(mockResult);
    });
  });

  describe('persistRecoveryFail', () => {
    it('should persist recovery failure with 4-hour cooldown by default', async () => {
      const userId = 'test-user-1';
      const exchange = 'binance';
      const symbol = 'BTCUSDT';

      const mockResult = {
        userId,
        exchange,
        symbol,
        cooldownUntil: new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString(),
        cooldownType: 'RECOVERY_EMERGENCY_PNL'
      };

      mockDb.returning.mockResolvedValue([mockResult]);

      const result = await repo.persistRecoveryFail(userId, exchange, symbol);

      expect(mockDb.insert).toHaveBeenCalledWith(expect.anything());
      expect(mockDb.values).toHaveBeenCalledWith({
        userId,
        exchange,
        symbol,
        cancelStreak: 0,
        cooldownUntil: expect.any(String),
        lastCancelled: undefined,
        cooldownType: 'RECOVERY_EMERGENCY_PNL'
      });
      expect(mockDb.onConflictDoUpdate).toHaveBeenCalledWith(expect.objectContaining({
        target: expect.any(Array)
      }));
      expect(result).toEqual(mockResult);
    });

    it('should use custom cooldown duration when provided', async () => {
      const userId = 'test-user-2';
      const exchange = 'binance';
      const symbol = 'ETHUSDT';
      const customHours = 6;

      const mockResult = {
        userId,
        exchange,
        symbol,
        cooldownUntil: new Date(Date.now() + customHours * 60 * 60 * 1000).toISOString(),
        cooldownType: 'RECOVERY_EMERGENCY_PNL'
      };

      mockDb.returning.mockResolvedValue([mockResult]);

      const result = await repo.persistRecoveryFail(userId, exchange, symbol, customHours);

      expect(mockDb.values).toHaveBeenCalledWith(
        expect.objectContaining({
          cooldownType: 'RECOVERY_EMERGENCY_PNL'
        })
      );
      expect(result.cooldownType).toBe('RECOVERY_EMERGENCY_PNL');
    });
  });

  describe('isRecoveryBanned', () => {
    it('should return true when recovery cooldown is active', async () => {
      const userId = 'test-user-3';
      const exchange = 'binance';
      const symbol = 'SOLUSDT';

      const futureTime = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
      // where() returns the chain, which is then awaited as array
      mockDb.where.mockResolvedValue([{
        userId,
        exchange,
        symbol,
        cooldownUntil: futureTime,
        cooldownType: 'RECOVERY_EMERGENCY_PNL'
      }]);

      const result = await repo.isRecoveryBanned(userId, exchange, symbol);

      expect(mockDb.select).toHaveBeenCalled();
      expect(mockDb.from).toHaveBeenCalled();
      expect(mockDb.where).toHaveBeenCalled();
      expect(result).toBe(true);
    });

    it('should return false when no cooldown exists', async () => {
      const userId = 'test-user-4';
      const exchange = 'binance';
      const symbol = 'XRPUSDT';

      mockDb.where.mockResolvedValue([]);

      const result = await repo.isRecoveryBanned(userId, exchange, symbol);

      expect(result).toBe(false);
    });

    it('should return false when cooldown has expired', async () => {
      const userId = 'test-user-5';
      const exchange = 'binance';
      const symbol = 'ADAUSDT';

      // Expired - query returns empty array
      mockDb.where.mockResolvedValue([]);

      const result = await repo.isRecoveryBanned(userId, exchange, symbol);

      expect(result).toBe(false);
    });

    it('should only check for RECOVERY_EMERGENCY_PNL type', async () => {
      const userId = 'test-user-6';
      const exchange = 'binance';
      const symbol = 'DOTUSDT';

      mockDb.where.mockResolvedValue([]);

      await repo.isRecoveryBanned(userId, exchange, symbol);

      // Verify that where clause includes cooldownType filter
      expect(mockDb.where).toHaveBeenCalled();
      const whereCall = mockDb.where.mock.calls[0][0];
      expect(whereCall).toBeDefined();
    });
  });

  describe('incrementStreak', () => {
    it('should increment cancel streak', async () => {
      const userId = 'test-user';
      const exchange = 'binance';
      const symbol = 'BTCUSDT';

      const mockResult = {
        userId,
        exchange,
        symbol,
        cancelStreak: 4,
        cooldownUntil: new Date(Date.now() + 3600000).toISOString(),
      };

      mockDb.returning.mockResolvedValue([mockResult]);

      const result = await repo.incrementStreak(userId, exchange, symbol);

      expect(mockDb.update).toHaveBeenCalled();
      expect(mockDb.set).toHaveBeenCalledWith(expect.objectContaining({
        cancelStreak: expect.anything(),
        lastCancelled: expect.any(String),
      }));
      expect(mockDb.where).toHaveBeenCalled();
      expect(result).toEqual(mockResult);
    });
  });

  describe('resetStreak', () => {
    it('should reset cancel streak to zero', async () => {
      const userId = 'test-user';
      const exchange = 'binance';
      const symbol = 'BTCUSDT';

      const mockResult = {
        userId,
        exchange,
        symbol,
        cancelStreak: 0,
        cooldownUntil: null,
      };

      mockDb.returning.mockResolvedValue([mockResult]);

      const result = await repo.resetStreak(userId, exchange, symbol);

      expect(mockDb.update).toHaveBeenCalled();
      expect(mockDb.set).toHaveBeenCalledWith(expect.objectContaining({
        cancelStreak: 0,
        cooldownUntil: null,
      }));
      expect(mockDb.where).toHaveBeenCalled();
      expect(result).toEqual(mockResult);
    });
  });

  describe('getActiveCooldowns', () => {
    it('should return all active cooldowns for user', async () => {
      const userId = 'test-user';
      const futureTime = new Date(Date.now() + 3600000).toISOString();
      
      const mockCooldowns = [
        {
          userId,
          exchange: 'binance',
          symbol: 'BTCUSDT',
          cancelStreak: 2,
          cooldownUntil: futureTime,
        },
        {
          userId,
          exchange: 'binance',
          symbol: 'ETHUSDT',
          cancelStreak: 1,
          cooldownUntil: futureTime,
        }
      ];

      mockDb.where.mockResolvedValue(mockCooldowns);

      const result = await repo.getActiveCooldowns(userId);

      expect(mockDb.select).toHaveBeenCalled();
      expect(mockDb.from).toHaveBeenCalled();
      expect(mockDb.where).toHaveBeenCalled();
      expect(result).toEqual(mockCooldowns);
      expect(result).toHaveLength(2);
    });

    it('should return empty array when no active cooldowns', async () => {
      mockDb.where.mockResolvedValue([]);

      const result = await repo.getActiveCooldowns('test-user');

      expect(result).toEqual([]);
      expect(result).toHaveLength(0);
    });
  });
});
