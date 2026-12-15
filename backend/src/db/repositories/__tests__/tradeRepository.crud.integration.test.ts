/**
 * Comprehensive Integration Tests for TradeRepository CRUD operations
 *
 * Covers:
 *  1. create() — gateScoreAtEntry, NULL handling, double-entry guard, all required fields
 *  2. updateExit() UPDATE path — when trade exists with exitReason='OPEN'
 *  3. updateExit() exit-* path — when trade already has exit data, creates new record
 *  4. updateExit() fallback-* path — when no trade exists, creates fallback
 *  5. updateExit() DEDUP — terminal exit should be blocked
 *  6. findByPositionId() — returns all trades for position
 *  7. findBySymbolAndSide() — returns most recent trade
 *  8. findOpenByPredictionId() — double-entry guard
 *  9. findProximate() — dedup proximity check
 * 10. findById() — single trade lookup
 * 11. getTradeHistory() — paginated history
 * 12. getPnlAggregation() — PnL aggregation
 * 13. getSymbolWinRate() — symbol win rate
 */

import { getTestDb, setupTestDatabase, teardownTestDatabase, cleanDatabase } from '../../testConnection';
import { TradeRepository } from '../tradeRepository';
import { predictions, positions, trades } from '../../schema';
import { eq } from 'drizzle-orm';

const TEST_USER_ID = 'test-user';

// ═══════════════════════════════════════════════════════════════════════════
// Helpers
// ═══════════════════════════════════════════════════════════════════════════

async function seedPrediction(db: any, overrides: Partial<{
  symbol: string;
  direction: string;
}> = {}) {
  const id = `pred-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const now = new Date().toISOString();
  const symbol = overrides.symbol ?? 'BTCUSDT';
  const direction = overrides.direction ?? 'LONG';

  await db.execute(
    `INSERT INTO predictions (id, user_id, exchange, cycle_number, symbol, direction, confidence, entry_zone_high, entry_zone_low, invalidation_level, target_price, status, created_at)
     VALUES ('${id}', '${TEST_USER_ID}', 'binance', 1, '${symbol}', '${direction}', '0.75', '51000', '49000', '48500', '52000', 'FILLED', '${now}')
     ON CONFLICT (id) DO NOTHING`
  );
  return id;
}

async function seedPosition(db: any, gateScore: string | null, overrides: Partial<{
  symbol: string;
  side: string;
  entryPrice: string;
  size: string;
  leverage: string;
  stopLoss: string;
}> = {}) {
  const predictionId = await seedPrediction(db, {
    symbol: overrides.symbol,
    direction: overrides.side ?? 'LONG',
  });
  const id = `pos-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const now = new Date().toISOString();

  await db.insert(positions).values({
    id,
    userId: TEST_USER_ID,
    exchange: 'binance',
    predictionId,
    symbol: overrides.symbol ?? 'BTCUSDT',
    side: overrides.side ?? 'LONG',
    size: overrides.size ?? '0.01',
    entryPrice: overrides.entryPrice ?? '50000',
    leverage: overrides.leverage ?? '5',
    stopLoss: ('stopLoss' in overrides) ? overrides.stopLoss : '49000',
    takeProfit: '52000',
    state: 'HOLD',
    createdAt: now,
    updatedAt: now,
    gateScoreAtEntry: gateScore,
  });
  return id;
}

function makeExitData(overrides: Partial<{
  exitPrice: string;
  pnlUsdt: string;
  pnlPct: string;
  exitReason: string;
  durationMinutes: number;
  closedSize: string;
  closedAt: string;
  netPnlUsdt: string;
  rawPnlPct: string;
  peakPnlPct: string;
  maxDrawdownPct: string;
  exitFeeUsdt: string;
  totalFundingUsdt: string;
}> = {}) {
  const now = new Date().toISOString();
  return {
    exitPrice: overrides.exitPrice ?? '51000',
    pnlUsdt: overrides.pnlUsdt ?? '10',
    pnlPct: overrides.pnlPct ?? '2.0',
    exitReason: overrides.exitReason ?? 'TAKE_PROFIT',
    durationMinutes: overrides.durationMinutes ?? 30,
    closedAt: overrides.closedAt ?? now,
    closedSize: overrides.closedSize ?? '0.01',
    netPnlUsdt: overrides.netPnlUsdt ?? '9.75',
    rawPnlPct: overrides.rawPnlPct ?? '2.0',
    peakPnlPct: overrides.peakPnlPct ?? '2.0',
    maxDrawdownPct: overrides.maxDrawdownPct ?? '0',
    exitFeeUsdt: overrides.exitFeeUsdt ?? '0.25',
    totalFundingUsdt: overrides.totalFundingUsdt ?? '0',
  };
}

function makeCreateData(positionId: string, overrides: Partial<{
  id: string;
  symbol: string;
  side: string;
  entryPrice: string;
  exitPrice: string;
  slPrice: string;
  size: string;
  closedSize: string;
  leverage: string;
  pnlUsdt: string;
  pnlPct: string;
  rawPnlPct: string;
  netPnlUsdt: string;
  exitReason: string;
  durationMinutes: number;
  peakPnlPct: string;
  maxDrawdownPct: string;
  closedAt: string;
  gateScoreAtEntry: string | undefined;
  predictionId: string | undefined;
  entryFeeUsdt: string;
  exitFeeUsdt: string;
  totalFundingUsdt: string;
  totalFeesUsdt: string;
}> = {}) {
  const now = new Date().toISOString();
  const tradeId = overrides.id ?? `trade-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    id: tradeId,
    userId: TEST_USER_ID,
    exchange: 'binance',
    positionId,
    predictionId: overrides.predictionId,
    symbol: overrides.symbol ?? 'BTCUSDT',
    side: overrides.side ?? 'LONG',
    entryPrice: overrides.entryPrice ?? '50000',
    exitPrice: overrides.exitPrice ?? '50000',
    slPrice: overrides.slPrice ?? '49000',
    size: overrides.size ?? '0.01',
    closedSize: overrides.closedSize ?? '0',
    leverage: overrides.leverage ?? '5',
    pnlUsdt: overrides.pnlUsdt ?? '0',
    pnlPct: overrides.pnlPct ?? '0',
    rawPnlPct: overrides.rawPnlPct ?? '0',
    netPnlUsdt: overrides.netPnlUsdt ?? '0',
    exitReason: overrides.exitReason ?? 'OPEN',
    durationMinutes: overrides.durationMinutes ?? 0,
    peakPnlPct: overrides.peakPnlPct ?? '0',
    maxDrawdownPct: overrides.maxDrawdownPct ?? '0',
    closedAt: overrides.closedAt ?? now,
    gateScoreAtEntry: overrides.gateScoreAtEntry,
    entryFeeUsdt: overrides.entryFeeUsdt,
    exitFeeUsdt: overrides.exitFeeUsdt,
    totalFundingUsdt: overrides.totalFundingUsdt,
    totalFeesUsdt: overrides.totalFeesUsdt,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// Test Suite
// ═══════════════════════════════════════════════════════════════════════════

describe('TradeRepository CRUD Integration Tests', () => {
  let db: any;
  let tradeRepo: TradeRepository;

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanDatabase();
    db = getTestDb();
    tradeRepo = new TradeRepository(db);
  });

  // ═════════════════════════════════════════════════════════════════════════
  // create()
  // ═════════════════════════════════════════════════════════════════════════
  describe('create()', () => {
    it('should create a trade with all required fields', async () => {
      const positionId = await seedPosition(db, '8.50');
      const data = makeCreateData(positionId, { exitReason: 'OPEN' });

      const result = await tradeRepo.create(data);

      expect(result).toBeDefined();
      expect(result.id).toBe(data.id);
      expect(result.userId).toBe(TEST_USER_ID);
      expect(result.positionId).toBe(positionId);
      expect(result.symbol).toBe('BTCUSDT');
      expect(result.side).toBe('LONG');
      expect(result.entryPrice).toBe('50000.00000000');
      expect(result.exitPrice).toBe('50000.00000000');
      expect(result.slPrice).toBe('49000.00000000');
      expect(result.size).toBe('0.01000000');
      expect(result.closedSize).toBe('0.00000000');
      expect(result.leverage).toBe('5.00');
      expect(result.pnlUsdt).toBe('0.00');
      expect(result.netPnlUsdt).toBe('0.00');
      expect(result.exitReason).toBe('OPEN');
      expect(result.durationMinutes).toBe(0);
      expect(result.peakPnlPct).toBe('0.0000');
      expect(result.maxDrawdownPct).toBe('0.0000');
    });

    it('should store gateScoreAtEntry when provided', async () => {
      const positionId = await seedPosition(db, '8.50');
      const data = makeCreateData(positionId, { exitReason: 'OPEN', gateScoreAtEntry: '8.50' });

      const result = await tradeRepo.create(data);

      const stored = await db.select().from(trades).where(eq(trades.id, data.id));
      expect(stored[0].gateScoreAtEntry).toBe('8.50');
    });

    it('should store NULL gateScoreAtEntry when not provided', async () => {
      const positionId = await seedPosition(db, null);
      const data = makeCreateData(positionId, { exitReason: 'OPEN', gateScoreAtEntry: undefined });

      const result = await tradeRepo.create(data);

      const stored = await db.select().from(trades).where(eq(trades.id, data.id));
      expect(stored[0].gateScoreAtEntry).toBeNull();
    });

    it('should store optional fields: predictionId, fees, funding, entry metadata', async () => {
      const positionId = await seedPosition(db, '7.00');
      const predictionId = `pred-ref-${Date.now()}`;
      // Override predictionId in seed data
      await db.execute(
        `INSERT INTO predictions (id, user_id, exchange, cycle_number, symbol, direction, confidence, entry_zone_high, entry_zone_low, invalidation_level, target_price, status, created_at)
         VALUES ('${predictionId}', '${TEST_USER_ID}', 'binance', 1, 'ETHUSDT', 'SHORT', '0.80', '3100', '2900', '3150', '2800', 'FILLED', '${new Date().toISOString()}')
         ON CONFLICT (id) DO NOTHING`
      );

      const data = makeCreateData(positionId, {
        predictionId,
        symbol: 'ETHUSDT',
        side: 'SHORT',
        entryPrice: '3000',
        exitPrice: '3000',
        slPrice: '3150',
        exitReason: 'OPEN',
        entryFeeUsdt: '0.025',
        exitFeeUsdt: '0',
        totalFundingUsdt: '0.005',
        totalFeesUsdt: '0.030',
        gateScoreAtEntry: '7.00',
      });

      const result = await tradeRepo.create(data);

      const stored = await db.select().from(trades).where(eq(trades.id, data.id));
      expect(stored[0].predictionId).toBe(predictionId);
      expect(stored[0].entryFeeUsdt).toBe('0.0250');
      expect(stored[0].exitFeeUsdt).toBe('0.0000');
      expect(stored[0].totalFundingUsdt).toBe('0.0050');
      expect(stored[0].totalFeesUsdt).toBe('0.0300');
      expect(stored[0].gateScoreAtEntry).toBe('7.00');
    });

    it('should derive netPnlUsdt when not provided (using fees)', async () => {
      const positionId = await seedPosition(db, null);
      // pnlUsdt = 10, entryFee = 0.01, exitFee = 0.02, funding = 0
      // net should be 10 - 0.03 = 9.97
      const data = makeCreateData(positionId, {
        exitReason: 'TAKE_PROFIT',
        pnlUsdt: '10',
        netPnlUsdt: undefined as any,
        exitPrice: '51000',
        entryFeeUsdt: '0.01',
        exitFeeUsdt: '0.02',
        totalFundingUsdt: '0',
        closedSize: '0.01',
      });
      // Delete netPnlUsdt from the object so deriveNetPnlUsdt kicks in
      delete (data as any).netPnlUsdt;

      await tradeRepo.create(data);

      const stored = await db.select().from(trades).where(eq(trades.id, data.id));
      // netPnlUsdt should be derived: 10 - 0.01 - 0.02 - 0 = 9.97
      expect(parseFloat(stored[0].netPnlUsdt)).toBeCloseTo(9.97, 2);
    });

    it('should derive netPnlUsdt using totalFeesUsdt when provided', async () => {
      const positionId = await seedPosition(db, null);
      const data = makeCreateData(positionId, {
        exitReason: 'TAKE_PROFIT',
        pnlUsdt: '10',
        netPnlUsdt: undefined as any,
        exitPrice: '51000',
        totalFeesUsdt: '0.50',
        entryFeeUsdt: '0.01',
        exitFeeUsdt: '0.02',
        closedSize: '0.01',
      });
      // Delete netPnlUsdt from the object so deriveNetPnlUsdt kicks in
      delete (data as any).netPnlUsdt;

      await tradeRepo.create(data);

      const stored = await db.select().from(trades).where(eq(trades.id, data.id));
      // netPnlUsdt = 10 - 0.50 = 9.50 (totalFeesUsdt takes priority)
      expect(parseFloat(stored[0].netPnlUsdt)).toBeCloseTo(9.50, 2);
    });

    // ═══════════════════════════════════════════════════════════════════════
    // DOUBLE-ENTRY GUARD
    // ═══════════════════════════════════════════════════════════════════════
    it('should throw on double-entry (same predictionId, OPEN)', async () => {
      const positionId = await seedPosition(db, null);
      const predictionId = `pred-dedup-${Date.now()}`;
      await db.execute(
        `INSERT INTO predictions (id, user_id, exchange, cycle_number, symbol, direction, confidence, entry_zone_high, entry_zone_low, invalidation_level, target_price, status, created_at)
         VALUES ('${predictionId}', '${TEST_USER_ID}', 'binance', 1, 'BTCUSDT', 'LONG', '0.75', '51000', '49000', '48500', '52000', 'FILLED', '${new Date().toISOString()}')
         ON CONFLICT (id) DO NOTHING`
      );

      // First create should succeed
      const data1 = makeCreateData(positionId, {
        predictionId,
        exitReason: 'OPEN',
        id: `trade-dedup-1-${Date.now()}`,
      });
      await tradeRepo.create(data1);

      // Second create with same predictionId + OPEN should throw
      const data2 = makeCreateData(positionId, {
        predictionId,
        exitReason: 'OPEN',
        id: `trade-dedup-2-${Date.now()}`,
      });
      await expect(tradeRepo.create(data2)).rejects.toThrow(/Double-entry blocked/);
    });

    it('should allow non-OPEN trade with same predictionId (no double-entry)', async () => {
      const positionId = await seedPosition(db, null);
      const predictionId = `pred-nonopen-${Date.now()}`;
      await db.execute(
        `INSERT INTO predictions (id, user_id, exchange, cycle_number, symbol, direction, confidence, entry_zone_high, entry_zone_low, invalidation_level, target_price, status, created_at)
         VALUES ('${predictionId}', '${TEST_USER_ID}', 'binance', 1, 'BTCUSDT', 'LONG', '0.75', '51000', '49000', '48500', '52000', 'FILLED', '${new Date().toISOString()}')
         ON CONFLICT (id) DO NOTHING`
      );

      const data1 = makeCreateData(positionId, {
        predictionId,
        exitReason: 'TAKE_PROFIT',
        id: `trade-nonopen-1-${Date.now()}`,
        closedSize: '0.01',
        exitPrice: '51000',
        pnlUsdt: '10',
        netPnlUsdt: '10',
      });
      await tradeRepo.create(data1);

      const data2 = makeCreateData(positionId, {
        predictionId,
        exitReason: 'TAKE_PROFIT',
        id: `trade-nonopen-2-${Date.now()}`,
        closedSize: '0.01',
        exitPrice: '51000',
        pnlUsdt: '10',
        netPnlUsdt: '10',
      });
      // Should not throw — double-entry guard only applies to OPEN trades
      await expect(tradeRepo.create(data2)).resolves.toBeDefined();
    });

    it('should allow OPEN trade without predictionId (no double-entry check)', async () => {
      const positionId = await seedPosition(db, null);
      const data = makeCreateData(positionId, {
        exitReason: 'OPEN',
        predictionId: undefined,
      });

      // Should not throw — no predictionId means no double-entry check
      await expect(tradeRepo.create(data)).resolves.toBeDefined();
    });
  });

  // ═════════════════════════════════════════════════════════════════════════
  // fetch methods
  // ═════════════════════════════════════════════════════════════════════════
  describe('fetch methods', () => {
    describe('findById()', () => {
      it('should return trade by ID', async () => {
        const positionId = await seedPosition(db, '8.00');
        const data = makeCreateData(positionId, { exitReason: 'OPEN' });
        await tradeRepo.create(data);

        const result = await tradeRepo.findById(data.id);
        expect(result).toBeDefined();
        expect(result!.id).toBe(data.id);
      });

      it('should return null for non-existent trade', async () => {
        const result = await tradeRepo.findById('nonexistent-id');
        expect(result).toBeNull();
      });
    });

    describe('findByPositionId()', () => {
      it('should return all trades for a position', async () => {
        const positionId = await seedPosition(db, '8.00');
        const data1 = makeCreateData(positionId, { exitReason: 'OPEN', id: `trade-a-${Date.now()}` });
        const data2 = makeCreateData(positionId, {
          exitReason: 'TAKE_PROFIT',
          id: `trade-b-${Date.now()}`,
          exitPrice: '51000',
          closedSize: '0.01',
          pnlUsdt: '10',
          netPnlUsdt: '10',
        });
        await tradeRepo.create(data1);
        await tradeRepo.create(data2);

        const results = await tradeRepo.findByPositionId(positionId);
        expect(results).toHaveLength(2);
        const ids = results.map((r: any) => r.id);
        expect(ids).toContain(data1.id);
        expect(ids).toContain(data2.id);
      });

      it('should return empty array for position with no trades', async () => {
        const results = await tradeRepo.findByPositionId('pos-nonexistent');
        expect(results).toHaveLength(0);
      });
    });

    describe('findBySymbolAndSide()', () => {
      it('should return the most recent trade for symbol+side', async () => {
        const positionId = await seedPosition(db, null);

        // Create older trade
        const olderData = makeCreateData(positionId, {
          exitReason: 'TAKE_PROFIT',
          id: `trade-older-${Date.now()}`,
          exitPrice: '51000',
          closedSize: '0.01',
          pnlUsdt: '5',
          netPnlUsdt: '5',
          closedAt: '2024-01-01T00:00:00.000Z',
        });
        await tradeRepo.create(olderData);

        // Create newer trade
        const newerData = makeCreateData(positionId, {
          exitReason: 'TAKE_PROFIT',
          id: `trade-newer-${Date.now()}`,
          exitPrice: '52000',
          closedSize: '0.01',
          pnlUsdt: '10',
          netPnlUsdt: '10',
          closedAt: new Date().toISOString(),
        });
        await tradeRepo.create(newerData);

        const result = await tradeRepo.findBySymbolAndSide('BTCUSDT', 'LONG');
        expect(result).toBeDefined();
        expect(result!.id).toBe(newerData.id);
        expect(result!.symbol).toBe('BTCUSDT');
        expect(result!.side).toBe('LONG');
      });

      it('should return null for symbol+side with no trades', async () => {
        const result = await tradeRepo.findBySymbolAndSide('NONEXISTENT', 'LONG');
        expect(result).toBeNull();
      });
    });

    describe('findOpenByPredictionId()', () => {
      it('should return OPEN trade for a predictionId', async () => {
        const positionId = await seedPosition(db, null);
        const predictionId = `pred-open-${Date.now()}`;
        await db.execute(
          `INSERT INTO predictions (id, user_id, exchange, cycle_number, symbol, direction, confidence, entry_zone_high, entry_zone_low, invalidation_level, target_price, status, created_at)
           VALUES ('${predictionId}', '${TEST_USER_ID}', 'binance', 1, 'BTCUSDT', 'LONG', '0.75', '51000', '49000', '48500', '52000', 'FILLED', '${new Date().toISOString()}')
           ON CONFLICT (id) DO NOTHING`
        );

        const data = makeCreateData(positionId, {
          predictionId,
          exitReason: 'OPEN',
        });
        await tradeRepo.create(data);

        const result = await tradeRepo.findOpenByPredictionId(predictionId);
        expect(result).toBeDefined();
        expect(result!.id).toBe(data.id);
        expect(result!.exitReason).toBe('OPEN');
      });

      it('should NOT return closed trade for a predictionId', async () => {
        const positionId = await seedPosition(db, null);
        const predictionId = `pred-closed-${Date.now()}`;
        await db.execute(
          `INSERT INTO predictions (id, user_id, exchange, cycle_number, symbol, direction, confidence, entry_zone_high, entry_zone_low, invalidation_level, target_price, status, created_at)
           VALUES ('${predictionId}', '${TEST_USER_ID}', 'binance', 1, 'BTCUSDT', 'LONG', '0.75', '51000', '49000', '48500', '52000', 'FILLED', '${new Date().toISOString()}')
           ON CONFLICT (id) DO NOTHING`
        );

        const data = makeCreateData(positionId, {
          predictionId,
          exitReason: 'TAKE_PROFIT',
          exitPrice: '51000',
          closedSize: '0.01',
          pnlUsdt: '10',
          netPnlUsdt: '10',
        });
        await tradeRepo.create(data);

        const result = await tradeRepo.findOpenByPredictionId(predictionId);
        expect(result).toBeNull();
      });

      it('should return null for empty predictionId', async () => {
        const result = await tradeRepo.findOpenByPredictionId('');
        expect(result).toBeNull();
      });

      it('should return null for null predictionId', async () => {
        const result = await tradeRepo.findOpenByPredictionId(null as any);
        expect(result).toBeNull();
      });
    });
  });

  // ═════════════════════════════════════════════════════════════════════════
  // findProximate() — dedup
  // ═════════════════════════════════════════════════════════════════════════
  describe('findProximate()', () => {
    it('should find a trade with matching symbol, side, entryPrice within ±5min', async () => {
      const positionId = await seedPosition(db, null);
      const now = new Date().toISOString();
      const data = makeCreateData(positionId, {
        exitReason: 'TAKE_PROFIT',
        exitPrice: '51000',
        closedSize: '0.01',
        pnlUsdt: '10',
        netPnlUsdt: '10',
        closedAt: now,
      });
      await tradeRepo.create(data);

      const result = await tradeRepo.findProximate(
        TEST_USER_ID, 'BTCUSDT', 'LONG', 50000, now,
      );
      expect(result).toBeDefined();
      expect(result!.id).toBe(data.id);
    });

    it('should find a trade with entryPrice within ±0.1%', async () => {
      const positionId = await seedPosition(db, null);
      const now = new Date().toISOString();
      const data = makeCreateData(positionId, {
        exitReason: 'TAKE_PROFIT',
        exitPrice: '51000',
        closedSize: '0.01',
        pnlUsdt: '10',
        netPnlUsdt: '10',
        closedAt: now,
      });
      await tradeRepo.create(data);

      // 50030 is within 0.1% of 50000 (diff = 30/50000 = 0.06%)
      const result = await tradeRepo.findProximate(
        TEST_USER_ID, 'BTCUSDT', 'LONG', 50030, now,
      );
      expect(result).toBeDefined();
      expect(result!.id).toBe(data.id);
    });

    it('should NOT find a trade with entryPrice beyond ±0.1%', async () => {
      const positionId = await seedPosition(db, null);
      const now = new Date().toISOString();
      const data = makeCreateData(positionId, {
        exitReason: 'TAKE_PROFIT',
        exitPrice: '51000',
        closedSize: '0.01',
        pnlUsdt: '10',
        netPnlUsdt: '10',
        closedAt: now,
      });
      await tradeRepo.create(data);

      // 51000 is 2% away from 50000 — beyond 0.1% threshold
      const result = await tradeRepo.findProximate(
        TEST_USER_ID, 'BTCUSDT', 'LONG', 51000, now,
      );
      expect(result).toBeNull();
    });

    it('should NOT find a trade outside ±5min window', async () => {
      const positionId = await seedPosition(db, null);
      const now = new Date().toISOString();
      const data = makeCreateData(positionId, {
        exitReason: 'TAKE_PROFIT',
        exitPrice: '51000',
        closedSize: '0.01',
        pnlUsdt: '10',
        netPnlUsdt: '10',
        closedAt: now,
      });
      await tradeRepo.create(data);

      // 10 minutes in the future — outside the ±5min window
      const futureDate = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      const result = await tradeRepo.findProximate(
        TEST_USER_ID, 'BTCUSDT', 'LONG', 50000, futureDate,
      );
      expect(result).toBeNull();
    });

    it('should NOT find a trade with different side', async () => {
      const positionId = await seedPosition(db, null);
      const now = new Date().toISOString();
      const data = makeCreateData(positionId, {
        exitReason: 'TAKE_PROFIT',
        exitPrice: '51000',
        closedSize: '0.01',
        pnlUsdt: '10',
        netPnlUsdt: '10',
        closedAt: now,
      });
      await tradeRepo.create(data);

      const result = await tradeRepo.findProximate(
        TEST_USER_ID, 'BTCUSDT', 'SHORT', 50000, now,
      );
      expect(result).toBeNull();
    });
  });

  // ═════════════════════════════════════════════════════════════════════════
  // updateExit() — Path 1: UPDATE existing OPEN trade
  // ═════════════════════════════════════════════════════════════════════════
  describe('updateExit() — UPDATE path (OPEN trade)', () => {
    it('should update exit fields on an OPEN trade', async () => {
      const positionId = await seedPosition(db, '9.00');
      const tradeId = `trade-update-${Date.now()}`;

      await tradeRepo.create(makeCreateData(positionId, {
        id: tradeId,
        exitReason: 'OPEN',
        gateScoreAtEntry: '9.00',
      }));

      const exitData = makeExitData({ exitReason: 'TAKE_PROFIT' });
      const result = await tradeRepo.updateExit(positionId, exitData);

      expect(result).toBeDefined();

      const updated = await db.select().from(trades).where(eq(trades.id, tradeId));
      expect(updated[0].exitReason).toBe('TAKE_PROFIT');
      expect(updated[0].exitPrice).toBe('51000.00000000');
      expect(updated[0].pnlUsdt).toBe('10.00');
      expect(updated[0].pnlPct).toBe('2.0000');
      expect(updated[0].closedSize).toBe('0.01000000');
      expect(updated[0].durationMinutes).toBe(30);
      expect(updated[0].exitFeeUsdt).toBe('0.2500');
    });

    it('should preserve gateScoreAtEntry on UPDATE', async () => {
      const positionId = await seedPosition(db, '9.00');
      const tradeId = `trade-preserve-${Date.now()}`;

      await tradeRepo.create(makeCreateData(positionId, {
        id: tradeId,
        exitReason: 'OPEN',
        gateScoreAtEntry: '9.00',
      }));

      const exitData = makeExitData({ exitReason: 'STOP_LOSS', pnlUsdt: '-5', netPnlUsdt: '-5.25' });
      await tradeRepo.updateExit(positionId, exitData);

      const updated = await db.select().from(trades).where(eq(trades.id, tradeId));
      // UPDATE path does NOT modify gateScoreAtEntry — it preserves whatever was there
      expect(updated[0].gateScoreAtEntry).toBe('9.00');
    });

    it('should derive netPnlUsdt when not provided in update', async () => {
      const positionId = await seedPosition(db, null);
      const tradeId = `trade-derive-${Date.now()}`;

      await tradeRepo.create(makeCreateData(positionId, {
        id: tradeId,
        exitReason: 'OPEN',
        entryFeeUsdt: '0.01',
      }));

      const exitData = makeExitData({
        exitReason: 'TAKE_PROFIT',
        pnlUsdt: '10',
        netPnlUsdt: undefined as any,
        exitFeeUsdt: '0.02',
      });
      // Delete netPnlUsdt so deriveNetPnlUsdt kicks in
      delete (exitData as any).netPnlUsdt;
      await tradeRepo.updateExit(positionId, exitData);

      const updated = await db.select().from(trades).where(eq(trades.id, tradeId));
      // netPnlUsdt = 10 - 0.02 = 9.98 (UPDATE path doesn't have existing entryFee)
      expect(parseFloat(updated[0].netPnlUsdt)).toBeCloseTo(9.98, 2);
    });
  });

  // ═════════════════════════════════════════════════════════════════════════
  // updateExit() — Path 2: exit-* path (trade already has exit data)
  // ═════════════════════════════════════════════════════════════════════════
  describe('updateExit() — exit-* path (trade already has exit data)', () => {
    it('should create a new exit-* trade when trade already has exit data', async () => {
      const positionId = await seedPosition(db, '8.00');
      const tradeId = `trade-exists-${Date.now()}`;

      // Create a trade with exit data (not OPEN)
      await tradeRepo.create(makeCreateData(positionId, {
        id: tradeId,
        exitReason: 'TAKE_PROFIT',
        exitPrice: '51000',
        closedSize: '0.01',
        pnlUsdt: '10',
        netPnlUsdt: '9.75',
        gateScoreAtEntry: '8.00',
      }));

      // Now call updateExit with a different exit reason
      const exitData = makeExitData({
        exitReason: 'DRAWDOWN_EXIT',
        pnlUsdt: '5',
        netPnlUsdt: '4.75',
        exitPrice: '50500',
      });
      await tradeRepo.updateExit(positionId, exitData);

      const allTrades = await db.select().from(trades).where(eq(trades.positionId, positionId));
      // Should have 2 trades: original + new exit-*
      expect(allTrades.length).toBeGreaterThanOrEqual(2);

      const newTrade = allTrades.find((t: any) => t.id.startsWith('exit-'));
      expect(newTrade).toBeDefined();
      expect(newTrade!.exitReason).toBe('DRAWDOWN_EXIT');
      expect(newTrade!.gateScoreAtEntry).toBe('8.00'); // propagates from lastTrade
      expect(newTrade!.symbol).toBe('BTCUSDT');
      expect(newTrade!.side).toBe('LONG');
    });

    it('should propagate gateScoreAtEntry from lastTrade to new exit-* trade', async () => {
      const positionId = await seedPosition(db, '7.50');
      const tradeId = `trade-prop-${Date.now()}`;

      await tradeRepo.create(makeCreateData(positionId, {
        id: tradeId,
        exitReason: 'EARLY_EXIT',
        exitPrice: '50200',
        closedSize: '0.01',
        pnlUsdt: '2',
        netPnlUsdt: '1.75',
        gateScoreAtEntry: '7.50',
      }));

      const exitData = makeExitData({
        exitReason: 'DRAWDOWN_EXIT',
        pnlUsdt: '0',
        netPnlUsdt: '-0.25',
        exitPrice: '50000',
      });
      await tradeRepo.updateExit(positionId, exitData);

      const allTrades = await db.select().from(trades).where(eq(trades.positionId, positionId));
      const newTrade = allTrades.find((t: any) => t.id.startsWith('exit-'));
      expect(newTrade).toBeDefined();
      expect(newTrade!.gateScoreAtEntry).toBe('7.50');
    });

    it('should handle SCALE_OUT stacking (legitimate partial close)', async () => {
      const positionId = await seedPosition(db, '6.00');
      const tradeId = `trade-scale-${Date.now()}`;

      await tradeRepo.create(makeCreateData(positionId, {
        id: tradeId,
        exitReason: 'SCALE_OUT',
        exitPrice: '50500',
        closedSize: '0.005',
        pnlUsdt: '2.5',
        netPnlUsdt: '2.25',
        gateScoreAtEntry: '6.00',
      }));

      const exitData = makeExitData({
        exitReason: 'SCALE_OUT',
        pnlUsdt: '5',
        netPnlUsdt: '4.75',
        exitPrice: '51000',
        closedSize: '0.005',
      });
      await tradeRepo.updateExit(positionId, exitData);

      const allTrades = await db.select().from(trades).where(eq(trades.positionId, positionId));
      // SCALE_OUT is explicitly allowed to stack
      expect(allTrades.length).toBeGreaterThanOrEqual(2);
    });
  });

  // ═════════════════════════════════════════════════════════════════════════
  // updateExit() — Path 3: fallback-* path (no trade exists)
  // ═════════════════════════════════════════════════════════════════════════
  describe('updateExit() — fallback-* path (no trade exists)', () => {
    it('should create a fallback trade when no trade record exists', async () => {
      const positionId = await seedPosition(db, '8.00');

      const exitData = makeExitData({ exitReason: 'TAKE_PROFIT' });
      const result = await tradeRepo.updateExit(positionId, exitData);

      expect(result).toBeDefined();

      const allTrades = await db.select().from(trades).where(eq(trades.positionId, positionId));
      const fallbackTrade = allTrades.find((t: any) => t.id.startsWith('fallback-'));
      expect(fallbackTrade).toBeDefined();
      expect(fallbackTrade!.exitReason).toBe('TAKE_PROFIT');
      expect(fallbackTrade!.symbol).toBe('BTCUSDT');
      expect(fallbackTrade!.side).toBe('LONG');
    });

    it('should propagate gateScoreAtEntry from position to fallback trade', async () => {
      const positionId = await seedPosition(db, '8.00');

      const exitData = makeExitData({ exitReason: 'TAKE_PROFIT' });
      await tradeRepo.updateExit(positionId, exitData);

      const allTrades = await db.select().from(trades).where(eq(trades.positionId, positionId));
      const fallbackTrade = allTrades.find((t: any) => t.id.startsWith('fallback-'));
      expect(fallbackTrade).toBeDefined();
      expect(fallbackTrade!.gateScoreAtEntry).toBe('8.00');
    });

    it('should handle NULL gateScoreAtEntry from position gracefully', async () => {
      const positionId = await seedPosition(db, null);

      const exitData = makeExitData({ exitReason: 'TAKE_PROFIT' });
      // Should not throw
      await expect(tradeRepo.updateExit(positionId, exitData)).resolves.toBeDefined();

      const allTrades = await db.select().from(trades).where(eq(trades.positionId, positionId));
      const fallbackTrade = allTrades.find((t: any) => t.id.startsWith('fallback-'));
      expect(fallbackTrade).toBeDefined();
      expect(fallbackTrade!.gateScoreAtEntry).toBeNull();
    });

    it('should use stop_loss from position when available', async () => {
      const positionId = await seedPosition(db, '8.00', { stopLoss: '48500' });

      const exitData = makeExitData({ exitReason: 'TAKE_PROFIT' });
      await tradeRepo.updateExit(positionId, exitData);

      const allTrades = await db.select().from(trades).where(eq(trades.positionId, positionId));
      const fallbackTrade = allTrades.find((t: any) => t.id.startsWith('fallback-'));
      expect(fallbackTrade).toBeDefined();
      // With stopLoss = 48500, slPrice should be 48500
      expect(fallbackTrade!.slPrice).toBe('48500.00000000');
    });

    it('should estimate SL at 6.5% when position has no stop_loss', async () => {
      // Create position with NULL stopLoss
      const positionId = await seedPosition(db, '8.00', { stopLoss: null as any });

      const exitData = makeExitData({ exitReason: 'TAKE_PROFIT' });
      await tradeRepo.updateExit(positionId, exitData);

      const allTrades = await db.select().from(trades).where(eq(trades.positionId, positionId));
      const fallbackTrade = allTrades.find((t: any) => t.id.startsWith('fallback-'));
      expect(fallbackTrade).toBeDefined();
      // LONG: slPrice = 50000 * 0.935 = 46750
      expect(parseFloat(fallbackTrade!.slPrice)).toBeCloseTo(46750, 0);
    });

    it('should estimate SL at 6.5% for SHORT positions', async () => {
      const positionId = await seedPosition(db, '8.00', {
        side: 'SHORT',
        entryPrice: '50000',
        stopLoss: null as any,
      });

      const exitData = makeExitData({ exitReason: 'TAKE_PROFIT' });
      await tradeRepo.updateExit(positionId, exitData);

      const allTrades = await db.select().from(trades).where(eq(trades.positionId, positionId));
      const fallbackTrade = allTrades.find((t: any) => t.id.startsWith('fallback-'));
      expect(fallbackTrade).toBeDefined();
      // SHORT: slPrice = 50000 * 1.065 = 53250
      expect(parseFloat(fallbackTrade!.slPrice)).toBeCloseTo(53250, 0);
    });

    it('should use symbol and side from position for fallback', async () => {
      const positionId = await seedPosition(db, '7.00', { symbol: 'ETHUSDT', side: 'SHORT' });

      const exitData = makeExitData({ exitReason: 'TAKE_PROFIT' });
      await tradeRepo.updateExit(positionId, exitData);

      const allTrades = await db.select().from(trades).where(eq(trades.positionId, positionId));
      const fallbackTrade = allTrades.find((t: any) => t.id.startsWith('fallback-'));
      expect(fallbackTrade).toBeDefined();
      expect(fallbackTrade!.symbol).toBe('ETHUSDT');
      expect(fallbackTrade!.side).toBe('SHORT');
    });
  });

  // ═════════════════════════════════════════════════════════════════════════
  // updateExit() — DEDUP: terminal exit blocking
  // ═════════════════════════════════════════════════════════════════════════
  describe('updateExit() — DEDUP (terminal exit blocking)', () => {
    it('should block duplicate when terminal exit exists (STOP_LOSS)', async () => {
      const positionId = await seedPosition(db, '8.00');
      const tradeId = `trade-terminal-${Date.now()}`;

      await tradeRepo.create(makeCreateData(positionId, {
        id: tradeId,
        exitReason: 'STOP_LOSS',
        exitPrice: '49000',
        closedSize: '0.01',
        pnlUsdt: '-10',
        netPnlUsdt: '-10.25',
      }));

      const exitData = makeExitData({
        exitReason: 'DRAWDOWN_EXIT',
        pnlUsdt: '-5',
        netPnlUsdt: '-5.25',
      });
      const result = await tradeRepo.updateExit(positionId, exitData);

      expect(result).toBeDefined();
      expect((result as any).rowCount).toBe(0);

      // Verify no new trade was created
      const allTrades = await db.select().from(trades).where(eq(trades.positionId, positionId));
      expect(allTrades).toHaveLength(1);
      expect(allTrades[0].exitReason).toBe('STOP_LOSS');
    });

    it('should block duplicate when terminal exit exists (MISSING_ON_EXCHANGE)', async () => {
      const positionId = await seedPosition(db, null);
      const tradeId = `trade-missing-${Date.now()}`;

      await tradeRepo.create(makeCreateData(positionId, {
        id: tradeId,
        exitReason: 'MISSING_ON_EXCHANGE',
        exitPrice: '51000',  // non-zero so hasExitData dedup check passes
        closedSize: '0.01',
        pnlUsdt: '0',
        netPnlUsdt: '0',
      }));

      const exitData = makeExitData({
        exitReason: 'TAKE_PROFIT',
        pnlUsdt: '10',
        netPnlUsdt: '9.75',
      });
      const result = await tradeRepo.updateExit(positionId, exitData);

      expect((result as any).rowCount).toBe(0);
      const allTrades = await db.select().from(trades).where(eq(trades.positionId, positionId));
      expect(allTrades).toHaveLength(1);
    });

    it('should block duplicate when Already closed on exchange pattern', async () => {
      const positionId = await seedPosition(db, null);
      const tradeId = `trade-already-${Date.now()}`;

      await tradeRepo.create(makeCreateData(positionId, {
        id: tradeId,
        exitReason: 'DRAWDOWN_EXIT: Already closed on exchange',
        exitPrice: '50500',
        closedSize: '0.01',
        pnlUsdt: '5',
        netPnlUsdt: '4.75',
      }));

      const exitData = makeExitData({
        exitReason: 'TAKE_PROFIT',
        pnlUsdt: '10',
        netPnlUsdt: '9.75',
      });
      const result = await tradeRepo.updateExit(positionId, exitData);

      expect((result as any).rowCount).toBe(0);
      const allTrades = await db.select().from(trades).where(eq(trades.positionId, positionId));
      expect(allTrades).toHaveLength(1);
    });

    it('should block duplicate for EMERGENCY_SL_GUARD', async () => {
      const positionId = await seedPosition(db, null);
      const tradeId = `trade-emergency-${Date.now()}`;

      await tradeRepo.create(makeCreateData(positionId, {
        id: tradeId,
        exitReason: 'EMERGENCY_SL_GUARD',
        exitPrice: '48900',
        closedSize: '0.01',
        pnlUsdt: '-11',
        netPnlUsdt: '-11.25',
      }));

      const exitData = makeExitData({
        exitReason: 'DRAWDOWN_EXIT',
        pnlUsdt: '-5',
        netPnlUsdt: '-5.25',
      });
      const result = await tradeRepo.updateExit(positionId, exitData);

      expect((result as any).rowCount).toBe(0);
    });
  });

  // ═════════════════════════════════════════════════════════════════════════
  // getTradeHistory()
  // ═════════════════════════════════════════════════════════════════════════
  describe('getTradeHistory()', () => {
    it('should return trades for a user ordered by closedAt DESC', async () => {
      const positionId = await seedPosition(db, null);

      const olderData = makeCreateData(positionId, {
        exitReason: 'TAKE_PROFIT',
        id: `trade-hist-older-${Date.now()}`,
        exitPrice: '51000',
        closedSize: '0.01',
        pnlUsdt: '5',
        netPnlUsdt: '5',
        closedAt: '2024-01-01T00:00:00.000Z',
      });
      const newerData = makeCreateData(positionId, {
        exitReason: 'TAKE_PROFIT',
        id: `trade-hist-newer-${Date.now()}`,
        exitPrice: '52000',
        closedSize: '0.01',
        pnlUsdt: '10',
        netPnlUsdt: '10',
        closedAt: new Date().toISOString(),
      });

      await tradeRepo.create(olderData);
      await tradeRepo.create(newerData);

      const results = await tradeRepo.getTradeHistory(TEST_USER_ID);
      expect(results).toBeDefined();
      expect(results.length).toBeGreaterThanOrEqual(2);
      // Newest first
      expect(results[0].id).toBe(newerData.id);
    });

    it('should respect limit parameter', async () => {
      const positionId = await seedPosition(db, null);

      await tradeRepo.create(makeCreateData(positionId, {
        exitReason: 'TAKE_PROFIT', id: `trade-lim-1-${Date.now()}`, exitPrice: '51000',
        closedSize: '0.01', pnlUsdt: '1', netPnlUsdt: '1', closedAt: '2024-01-01T00:00:00.000Z',
      }));
      await tradeRepo.create(makeCreateData(positionId, {
        exitReason: 'TAKE_PROFIT', id: `trade-lim-2-${Date.now()}`, exitPrice: '51000',
        closedSize: '0.01', pnlUsdt: '2', netPnlUsdt: '2', closedAt: '2024-01-02T00:00:00.000Z',
      }));
      await tradeRepo.create(makeCreateData(positionId, {
        exitReason: 'TAKE_PROFIT', id: `trade-lim-3-${Date.now()}`, exitPrice: '51000',
        closedSize: '0.01', pnlUsdt: '3', netPnlUsdt: '3', closedAt: '2024-01-03T00:00:00.000Z',
      }));

      const results = await tradeRepo.getTradeHistory(TEST_USER_ID, 2);
      expect(results).toHaveLength(2);
    });
  });

  // ═════════════════════════════════════════════════════════════════════════
  // getPnlAggregation()
  // ═════════════════════════════════════════════════════════════════════════
  describe('getPnlAggregation()', () => {
    it('should aggregate PnL for a user', async () => {
      const positionId = await seedPosition(db, null);

      await tradeRepo.create(makeCreateData(positionId, {
        exitReason: 'TAKE_PROFIT', id: `trade-pnl-1-${Date.now()}`, exitPrice: '51000',
        closedSize: '0.01', pnlUsdt: '10', netPnlUsdt: '9.75', closedAt: '2024-06-01T00:00:00.000Z',
      }));
      await tradeRepo.create(makeCreateData(positionId, {
        exitReason: 'STOP_LOSS', id: `trade-pnl-2-${Date.now()}`, exitPrice: '49000',
        closedSize: '0.01', pnlUsdt: '-10', netPnlUsdt: '-10.25', closedAt: '2024-06-15T00:00:00.000Z',
      }));

      const result = await tradeRepo.getPnlAggregation(TEST_USER_ID);
      expect(result).toBeDefined();
      expect(result.totalPnl).toBeCloseTo(-0.5, 2);
      expect(result.winCount).toBe(1);
      expect(result.tradeCount).toBe(2);
    });

    it('should filter by date range', async () => {
      const positionId = await seedPosition(db, null);

      await tradeRepo.create(makeCreateData(positionId, {
        exitReason: 'TAKE_PROFIT', id: `trade-range-1-${Date.now()}`, exitPrice: '51000',
        closedSize: '0.01', pnlUsdt: '10', netPnlUsdt: '9.75', closedAt: '2024-01-01T00:00:00.000Z',
      }));
      await tradeRepo.create(makeCreateData(positionId, {
        exitReason: 'TAKE_PROFIT', id: `trade-range-2-${Date.now()}`, exitPrice: '52000',
        closedSize: '0.01', pnlUsdt: '20', netPnlUsdt: '19.75', closedAt: '2024-12-31T00:00:00.000Z',
      }));

      // Only mid-year trades
      const result = await tradeRepo.getPnlAggregation(TEST_USER_ID, '2024-06-01', '2024-07-01');
      expect(result.tradeCount).toBe(0);
    });

    it('should return zeros for user with no trades', async () => {
      const result = await tradeRepo.getPnlAggregation('nonexistent-user');
      expect(result.totalPnl).toBe(0);
      expect(result.winCount).toBe(0);
      expect(result.tradeCount).toBe(0);
    });
  });

  // ═════════════════════════════════════════════════════════════════════════
  // getSymbolWinRate()
  // ═════════════════════════════════════════════════════════════════════════
  describe('getSymbolWinRate()', () => {
    it('should return 0.5 (default) when insufficient trades', async () => {
      const result = await tradeRepo.getSymbolWinRate('BTCUSDT');
      expect(result).toBe(0.5);
    });

    it('should calculate win rate from trades', async () => {
      const positionId = await seedPosition(db, null);

      // 3 wins, 1 loss → 75% win rate
      await tradeRepo.create(makeCreateData(positionId, {
        exitReason: 'TAKE_PROFIT', id: `trade-wr-1-${Date.now()}`, exitPrice: '51000',
        closedSize: '0.01', pnlUsdt: '10', netPnlUsdt: '10', closedAt: new Date().toISOString(),
      }));
      await tradeRepo.create(makeCreateData(positionId, {
        exitReason: 'TAKE_PROFIT', id: `trade-wr-2-${Date.now()}`, exitPrice: '51000',
        closedSize: '0.01', pnlUsdt: '10', netPnlUsdt: '10', closedAt: new Date().toISOString(),
      }));
      await tradeRepo.create(makeCreateData(positionId, {
        exitReason: 'TAKE_PROFIT', id: `trade-wr-3-${Date.now()}`, exitPrice: '51000',
        closedSize: '0.01', pnlUsdt: '10', netPnlUsdt: '10', closedAt: new Date().toISOString(),
      }));
      await tradeRepo.create(makeCreateData(positionId, {
        exitReason: 'STOP_LOSS', id: `trade-wr-4-${Date.now()}`, exitPrice: '49000',
        closedSize: '0.01', pnlUsdt: '-10', netPnlUsdt: '-10', closedAt: new Date().toISOString(),
      }));

      const result = await tradeRepo.getSymbolWinRate('BTCUSDT');
      expect(result).toBe(0.75);
    });
  });

  // ═════════════════════════════════════════════════════════════════════════
  // Edge cases & integration scenarios
  // ═════════════════════════════════════════════════════════════════════════
  describe('integration scenarios', () => {
    it('should handle full lifecycle: create OPEN → updateExit → verify', async () => {
      const positionId = await seedPosition(db, '9.50');

      // 1. Create OPEN trade
      const openTrade = makeCreateData(positionId, {
        exitReason: 'OPEN',
        gateScoreAtEntry: '9.50',
      });
      await tradeRepo.create(openTrade);

      // 2. Verify it's OPEN
      const openCheck = await tradeRepo.findById(openTrade.id);
      expect(openCheck!.exitReason).toBe('OPEN');

      // 3. Update exit
      const exitData = makeExitData({ exitReason: 'TAKE_PROFIT' });
      await tradeRepo.updateExit(positionId, exitData);

      // 4. Verify the trade is now closed
      const closedCheck = await tradeRepo.findById(openTrade.id);
      expect(closedCheck!.exitReason).toBe('TAKE_PROFIT');
      expect(closedCheck!.exitPrice).toBe('51000.00000000');
      expect(closedCheck!.gateScoreAtEntry).toBe('9.50');

      // 5. findByPositionId should return it
      const positionTrades = await tradeRepo.findByPositionId(positionId);
      expect(positionTrades).toHaveLength(1);
    });

    it('should handle multiple positions with different symbols', async () => {
      const pos1 = await seedPosition(db, '8.00', { symbol: 'BTCUSDT' });
      const pos2 = await seedPosition(db, '7.00', { symbol: 'ETHUSDT', side: 'SHORT' });

      await tradeRepo.create(makeCreateData(pos1, {
        exitReason: 'TAKE_PROFIT', id: `trade-btc-${Date.now()}`, exitPrice: '51000',
        closedSize: '0.01', pnlUsdt: '10', netPnlUsdt: '10',
      }));
      await tradeRepo.create(makeCreateData(pos2, {
        symbol: 'ETHUSDT', side: 'SHORT', entryPrice: '3000', exitPrice: '2900',
        slPrice: '3150', exitReason: 'TAKE_PROFIT', id: `trade-eth-${Date.now()}`,
        closedSize: '0.01', pnlUsdt: '10', netPnlUsdt: '10',
      }));

      const btcTrades = await tradeRepo.findByPositionId(pos1);
      const ethTrades = await tradeRepo.findByPositionId(pos2);
      expect(btcTrades).toHaveLength(1);
      expect(ethTrades).toHaveLength(1);
      expect(btcTrades[0].symbol).toBe('BTCUSDT');
      expect(ethTrades[0].symbol).toBe('ETHUSDT');
    });

    it('should handle SCALE_OUT followed by terminal exit (not blocked)', async () => {
      const positionId = await seedPosition(db, '6.00');
      const tradeId = `trade-so-${Date.now()}`;

      // SCALE_OUT is not terminal — it's a legitimate partial close
      await tradeRepo.create(makeCreateData(positionId, {
        id: tradeId,
        exitReason: 'SCALE_OUT',
        exitPrice: '50500',
        closedSize: '0.005',
        pnlUsdt: '2.5',
        netPnlUsdt: '2.25',
        gateScoreAtEntry: '6.00',
      }));

      const exitData = makeExitData({
        exitReason: 'TAKE_PROFIT',
        pnlUsdt: '5',
        netPnlUsdt: '4.75',
        exitPrice: '51000',
        closedSize: '0.005',
      });
      const result = await tradeRepo.updateExit(positionId, exitData);

      // SCALE_OUT is not terminal, so it should create a new exit-* trade
      expect(result).toBeDefined();
      const allTrades = await db.select().from(trades).where(eq(trades.positionId, positionId));
      expect(allTrades.length).toBeGreaterThanOrEqual(2);
    });
  });
});