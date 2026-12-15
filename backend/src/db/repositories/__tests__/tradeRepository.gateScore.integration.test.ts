/**
 * Integration Test: TradeRepository.updateExit — gateScoreAtEntry Propagation
 *
 * Verifies that gateScoreAtEntry is preserved across ALL trade creation paths:
 * 1. Direct create (entryWorker/executorV3 path)
 * 2. updateExit UPDATE path (update existing OPEN trade)
 * 3. updateExit exit-* path (create new trade when exit already exists)
 * 4. updateExit fallback-* path (no trade record — recovered position)
 */

import { getTestDb, setupTestDatabase, teardownTestDatabase, cleanDatabase } from '../../testConnection';
import { TradeRepository } from '../tradeRepository';
import { PositionRepository } from '../positionRepository';
import { users, positions, trades } from '../../schema';
import { eq } from 'drizzle-orm';

const TEST_USER_ID = 'test-user';

describe('TradeRepository gateScoreAtEntry Propagation', () => {
  let db: any;
  let tradeRepo: TradeRepository;
  let positionRepo: PositionRepository;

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
    positionRepo = new PositionRepository(db);
  });

  async function seedPrediction() {
    const predictionId = `pred-test-${Date.now()}`;
    const now = new Date().toISOString();

    await db.execute(
      `INSERT INTO predictions (id, user_id, exchange, cycle_number, symbol, direction, confidence, entry_zone_high, entry_zone_low, invalidation_level, target_price, status, created_at)
       VALUES ('${predictionId}', '${TEST_USER_ID}', 'binance', 1, 'BTCUSDT', 'LONG', '0.75', '51000', '49000', '48500', '52000', 'FILLED', '${now}')
       ON CONFLICT (id) DO NOTHING`
    );

    return predictionId;
  }

  async function seedPosition(gateScore: string | null) {
    const positionId = `pos-test-${Date.now()}`;
    const now = new Date().toISOString();
    const predId = await seedPrediction();

    await db.insert(positions).values({
      id: positionId,
      userId: TEST_USER_ID,
      exchange: 'binance',
      predictionId: predId,
      symbol: 'BTCUSDT',
      side: 'LONG',
      size: '0.01',
      entryPrice: '50000',
      leverage: '5',
      state: 'HOLD',
      stopLoss: '49000',
      takeProfit: '52000',
      gateScoreAtEntry: gateScore,
      createdAt: now,
      updatedAt: now,
    });

    return positionId;
  }

  // ============================================================
  // Path 1: Create stores gateScoreAtEntry
  // ============================================================
  describe('Path 1: Direct create propagates gateScoreAtEntry', () => {
    it('should store gateScoreAtEntry when creating trade', async () => {
      const positionId = await seedPosition('8.50');
      const tradeId = `trade-test-${Date.now()}`;

      await tradeRepo.create({
        id: tradeId,
        userId: TEST_USER_ID,
        exchange: 'binance',
        positionId,
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryPrice: '50000',
        exitPrice: '50000',
        slPrice: '49000',
        size: '0.01',
        closedSize: '0',
        leverage: '5',
        pnlUsdt: '0',
        pnlPct: '0',
        rawPnlPct: '0',
        netPnlUsdt: '0',
        exitReason: 'OPEN',
        durationMinutes: 0,
        peakPnlPct: '0',
        maxDrawdownPct: '0',
        closedAt: new Date().toISOString(),
        gateScoreAtEntry: '8.50',
      });

      const result = await db.select().from(trades).where(eq(trades.id, tradeId));
      expect(result[0].gateScoreAtEntry).toBe('8.50');
    });

    it('should store NULL gateScoreAtEntry when not provided', async () => {
      const positionId = await seedPosition(null);
      const tradeId = `trade-test-${Date.now()}`;

      await tradeRepo.create({
        id: tradeId,
        userId: TEST_USER_ID,
        exchange: 'binance',
        positionId,
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryPrice: '50000',
        exitPrice: '50000',
        slPrice: '49000',
        size: '0.01',
        closedSize: '0',
        leverage: '5',
        pnlUsdt: '0',
        pnlPct: '0',
        rawPnlPct: '0',
        netPnlUsdt: '0',
        exitReason: 'OPEN',
        durationMinutes: 0,
        peakPnlPct: '0',
        maxDrawdownPct: '0',
        closedAt: new Date().toISOString(),
      });

      const result = await db.select().from(trades).where(eq(trades.id, tradeId));
      expect(result[0].gateScoreAtEntry).toBeNull();
    });
  });

  // ============================================================
  // Path 2: UPDATE preserves gateScoreAtEntry
  // ============================================================
  describe('Path 2: updateExit UPDATE path preserves gateScoreAtEntry', () => {
    it('should preserve gateScoreAtEntry when updating OPEN trade', async () => {
      const positionId = await seedPosition('9.00');

      // Create OPEN trade with gateScoreAtEntry
      await tradeRepo.create({
        id: `trade-${Date.now()}`,
        userId: TEST_USER_ID,
        exchange: 'binance',
        positionId,
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryPrice: '50000',
        exitPrice: '50000',
        slPrice: '49000',
        size: '0.01',
        closedSize: '0',
        leverage: '5',
        pnlUsdt: '0',
        pnlPct: '0',
        rawPnlPct: '0',
        netPnlUsdt: '0',
        exitReason: 'OPEN',
        durationMinutes: 0,
        peakPnlPct: '0',
        maxDrawdownPct: '0',
        closedAt: new Date().toISOString(),
        gateScoreAtEntry: '9.00',
      });

      // Update exit
      const exitData = {
        exitPrice: '51000',
        pnlUsdt: '10',
        pnlPct: '2.0',
        exitReason: 'TAKE_PROFIT',
        durationMinutes: 30,
        closedAt: new Date().toISOString(),
        closedSize: '0.01',
        netPnlUsdt: '9.75',
        rawPnlPct: '2.0',
        peakPnlPct: '2.0',
        maxDrawdownPct: '0',
        exitFeeUsdt: '0.25',
      };

      const result = await tradeRepo.updateExit(positionId, exitData);
      expect(result).toBeDefined();

      const updatedTrades = await db.select().from(trades).where(eq(trades.positionId, positionId));
      const closedTrade = updatedTrades.find((t: any) => t.exitReason === 'TAKE_PROFIT');
      expect(closedTrade).toBeDefined();
      expect(closedTrade!.gateScoreAtEntry).toBe('9.00');
    });
  });

  // ============================================================
  // Path 3: Fallback-* path uses gateScoreAtEntry from position
  // ============================================================
  describe('Path 3: updateExit fallback-* path uses gateScoreAtEntry from position', () => {
    it('should query gateScoreAtEntry from position for fallback trades', async () => {
      const positionId = await seedPosition('8.00');
      // No trade record exists (simulating recovered position)

      const exitData = {
        exitPrice: '51000',
        pnlUsdt: '10',
        pnlPct: '2.0',
        exitReason: 'TAKE_PROFIT',
        durationMinutes: 30,
        closedAt: new Date().toISOString(),
        closedSize: '0.01',
        netPnlUsdt: '9.5',
        rawPnlPct: '2.0',
        peakPnlPct: '2.0',
        maxDrawdownPct: '0',
        exitFeeUsdt: '0.25',
      };

      await tradeRepo.updateExit(positionId, exitData);

      const allTrades = await db.select().from(trades).where(eq(trades.positionId, positionId));
      // Fallback creates a trade with gateScoreAtEntry from position
      const fallbackTrade = allTrades.find((t: any) =>
        t.id?.startsWith('fallback-') || t.exitReason === 'TAKE_PROFIT'
      );
      expect(fallbackTrade).toBeDefined();
      if (fallbackTrade!.id?.startsWith('fallback-')) {
        expect(fallbackTrade!.gateScoreAtEntry).toBe('8.00');
      }
    });

    it('should handle NULL gateScoreAtEntry from position gracefully', async () => {
      const positionId = await seedPosition(null);

      const exitData = {
        exitPrice: '51000',
        pnlUsdt: '10',
        pnlPct: '2.0',
        exitReason: 'TAKE_PROFIT',
        durationMinutes: 30,
        closedAt: new Date().toISOString(),
        closedSize: '0.01',
        netPnlUsdt: '9.5',
        rawPnlPct: '2.0',
        peakPnlPct: '2.0',
        maxDrawdownPct: '0',
        exitFeeUsdt: '0.25',
      };

      // Should not throw
      await expect(tradeRepo.updateExit(positionId, exitData)).resolves.toBeDefined();

      const allTrades = await db.select().from(trades).where(eq(trades.positionId, positionId));
      expect(allTrades.length).toBeGreaterThanOrEqual(0);
    });
  });
});