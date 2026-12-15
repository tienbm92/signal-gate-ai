import { getTestDb, setupTestDatabase, teardownTestDatabase, cleanDatabase } from '../../testConnection';
import { PositionRepository } from '../positionRepository';
import { predictions } from '../../schema';
import { eq } from 'drizzle-orm';

const TEST_USER_ID = 'test-user';

async function seedPrediction(db: any, predictionId?: string) {
  const id = predictionId || `pred-test-${Date.now()}`;
  const now = new Date().toISOString();
  await db.insert(predictions).values({
    id,
    userId: TEST_USER_ID,
    exchange: 'binance',
    cycleNumber: 1,
    symbol: 'BTCUSDT',
    direction: 'LONG',
    confidence: '0.75',
    entryZoneHigh: '51000',
    entryZoneLow: '49000',
    invalidationLevel: '48500',
    targetPrice: '52000',
    status: 'FILLED',
    reasoning: 'Test prediction',
    createdAt: now,
  });
  return id;
}

describe('PositionRepository Integration Tests', () => {
  let db: any;
  let repo: PositionRepository;

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanDatabase();
    db = getTestDb();
    repo = new PositionRepository(db);
  });

  // ============================================================
  // create()
  // ============================================================
  describe('create', () => {
    it('should store position with all fields including gateScoreAtEntry', async () => {
      const predictionId = await seedPrediction(db);
      const positionId = `pos-${Date.now()}`;

      const result = await repo.create({
        id: positionId,
        userId: TEST_USER_ID,
        exchange: 'binance',
        predictionId,
        symbol: 'BTCUSDT',
        side: 'LONG',
        size: '0.01',
        entryPrice: '50000',
        leverage: '5',
        stopLoss: '49000',
        takeProfit: '52000',
        exchangePositionId: 'ex-123',
        thesisJson: JSON.stringify({ signal: 'test' }),
        gateScoreAtEntry: 8.5,
      });

      expect(result).toBeDefined();
      expect(result.id).toBe(positionId);
      expect(result.state).toBe('NEW');
      expect(result.gateScoreAtEntry).toBe('8.50');
      expect(result.symbol).toBe('BTCUSDT');
      expect(result.side).toBe('LONG');
      expect(result.entryPrice).toBe('50000.00000000');
      expect(result.stopLoss).toBe('49000.00000000');
      expect(result.takeProfit).toBe('52000.00000000');
      expect(result.exchangePositionId).toBe('ex-123');
      expect(result.thesisJson).toBe(JSON.stringify({ signal: 'test' }));
    });

    it('should store NULL gateScoreAtEntry when not provided', async () => {
      const predictionId = await seedPrediction(db);
      const positionId = `pos-${Date.now()}`;

      const result = await repo.create({
        id: positionId,
        userId: TEST_USER_ID,
        exchange: 'binance',
        predictionId,
        symbol: 'BTCUSDT',
        side: 'LONG',
        size: '0.01',
        entryPrice: '50000',
        leverage: '5',
      });

      expect(result.gateScoreAtEntry).toBeNull();
    });
  });

  // ============================================================
  // findById()
  // ============================================================
  describe('findById', () => {
    it('should return correct position by id', async () => {
      const predictionId = await seedPrediction(db);
      const positionId = `pos-${Date.now()}`;

      await repo.create({
        id: positionId,
        userId: TEST_USER_ID,
        exchange: 'binance',
        predictionId,
        symbol: 'ETHUSDT',
        side: 'SHORT',
        size: '0.1',
        entryPrice: '3000',
        leverage: '10',
        gateScoreAtEntry: 7.0,
      });

      const result = await repo.findById(positionId);
      expect(result).not.toBeNull();
      expect(result!.id).toBe(positionId);
      expect(result!.symbol).toBe('ETHUSDT');
      expect(result!.side).toBe('SHORT');
      expect(result!.gateScoreAtEntry).toBe('7.00');
    });

    it('should return null for non-existent position', async () => {
      const result = await repo.findById('nonexistent-id');
      expect(result).toBeNull();
    });
  });

  // ============================================================
  // updateState()
  // ============================================================
  describe('updateState', () => {
    it('should update position state with all optional fields', async () => {
      const predictionId = await seedPrediction(db);
      const positionId = `pos-${Date.now()}`;

      await repo.create({
        id: positionId,
        userId: TEST_USER_ID,
        exchange: 'binance',
        predictionId,
        symbol: 'BTCUSDT',
        side: 'LONG',
        size: '0.01',
        entryPrice: '50000',
        leverage: '5',
      });

      const result = await repo.updateState(positionId, 'MONITORING', {
        stopLoss: '49500',
        takeProfit: '51500',
        peakPrice: '51000',
        unrealizedPnlPct: '2.5',
        peakPnlPct: '3.0',
        drawdownFromPeak: '0.5',
        breakevenSet: true,
        timeInPositionMin: 30,
      });

      expect(result).toBeDefined();
      expect(result.state).toBe('MONITORING');
      expect(result.stopLoss).toBe('49500.00000000');
      expect(result.takeProfit).toBe('51500.00000000');
      expect(result.peakPrice).toBe('51000.00000000');
      expect(result.unrealizedPnlPct).toBe('2.5000');
      expect(result.peakPnlPct).toBe('3.0000');
      expect(result.drawdownFromPeak).toBe('0.5000');
      expect(result.breakevenSet).toBe(true);
      expect(result.timeInPositionMin).toBe(30);
      expect(result.updatedAt).toBeDefined();
    });

    it('should update state without optional fields', async () => {
      const predictionId = await seedPrediction(db);
      const positionId = `pos-${Date.now()}`;

      await repo.create({
        id: positionId,
        userId: TEST_USER_ID,
        exchange: 'binance',
        predictionId,
        symbol: 'BTCUSDT',
        side: 'LONG',
        size: '0.01',
        entryPrice: '50000',
        leverage: '5',
      });

      const result = await repo.updateState(positionId, 'CLOSED');
      expect(result).toBeDefined();
      expect(result.state).toBe('CLOSED');
    });

    it('should persist state change to database', async () => {
      const predictionId = await seedPrediction(db);
      const positionId = `pos-${Date.now()}`;

      await repo.create({
        id: positionId,
        userId: TEST_USER_ID,
        exchange: 'binance',
        predictionId,
        symbol: 'BTCUSDT',
        side: 'LONG',
        size: '0.01',
        entryPrice: '50000',
        leverage: '5',
      });

      await repo.updateState(positionId, 'PROFIT_ZONE');

      // Verify persistence via findById
      const found = await repo.findById(positionId);
      expect(found).not.toBeNull();
      expect(found!.state).toBe('PROFIT_ZONE');
    });
  });

  // ============================================================
  // insertRecoveredPosition()
  // ============================================================
  describe('insertRecoveredPosition', () => {
    it('should store gateScoreAtEntry for recovered positions', async () => {
      const positionId = `recovered-pos-${Date.now()}`;

      const result = await repo.insertRecoveredPosition({
        id: positionId,
        userId: TEST_USER_ID,
        exchange: 'binance',
        symbol: 'BTCUSDT',
        side: 'LONG',
        size: '0.01',
        entryPrice: '50000',
        leverage: '5',
        exchangePositionId: 'ex-recovered-123',
        gateScoreAtEntry: 9.0,
      });

      expect(result).toBeDefined();
      expect(result.id).toBe(positionId);
      expect(result.state).toBe('RECOVERED');
      expect(result.gateScoreAtEntry).toBe('9.00');
      expect(result.peakPrice).toBe('50000.00000000');
      expect(result.exchangePositionId).toBe('ex-recovered-123');

      // Verify prediction was created
      const predictionId = `__recovered-${positionId}`;
      const predResult = await db.select().from(predictions).where(eq(predictions.id, predictionId));
      expect(predResult).toHaveLength(1);
      expect(predResult[0].status).toBe('RECOVERED');
    });

    it('should store NULL gateScoreAtEntry when not provided for recovered positions', async () => {
      const positionId = `recovered-pos-${Date.now()}`;

      const result = await repo.insertRecoveredPosition({
        id: positionId,
        userId: TEST_USER_ID,
        exchange: 'binance',
        symbol: 'ETHUSDT',
        side: 'SHORT',
        size: '0.1',
        entryPrice: '3000',
        leverage: '10',
      });

      expect(result.gateScoreAtEntry).toBeNull();
    });

    it('should create a dummy prediction to satisfy FK constraint', async () => {
      const positionId = `recovered-pos-${Date.now()}`;

      await repo.insertRecoveredPosition({
        id: positionId,
        userId: TEST_USER_ID,
        exchange: 'binance',
        symbol: 'BTCUSDT',
        side: 'LONG',
        size: '0.01',
        entryPrice: '50000',
        leverage: '5',
      });

      // Verify the position can be found
      const found = await repo.findById(positionId);
      expect(found).not.toBeNull();
      expect(found!.state).toBe('RECOVERED');

      // Verify the prediction exists and is linked
      const predictionId = `__recovered-${positionId}`;
      const predResult = await db.select().from(predictions).where(eq(predictions.id, predictionId));
      expect(predResult).toHaveLength(1);
      expect(predResult[0].reasoning).toBe('Recovered from exchange by ReconcileWorker');
    });
  });

  // ============================================================
  // findOpenByUserId() — returns only open (non-CLOSED) positions
  // ============================================================
  describe('findOpenByUserId', () => {
    it('should return only open positions and exclude CLOSED', async () => {
      const predId1 = await seedPrediction(db, 'pred-open-1');
      const predId2 = await seedPrediction(db, 'pred-open-2');
      const predId3 = await seedPrediction(db, 'pred-closed-1');

      // Create open positions
      await repo.create({
        id: 'open-pos-1',
        userId: TEST_USER_ID,
        exchange: 'binance',
        predictionId: predId1,
        symbol: 'BTCUSDT',
        side: 'LONG',
        size: '0.01',
        entryPrice: '50000',
        leverage: '5',
      });

      await repo.create({
        id: 'open-pos-2',
        userId: TEST_USER_ID,
        exchange: 'binance',
        predictionId: predId2,
        symbol: 'ETHUSDT',
        side: 'SHORT',
        size: '0.1',
        entryPrice: '3000',
        leverage: '10',
      });
      await repo.updateState('open-pos-2', 'HOLD');

      // Create a closed position
      await repo.create({
        id: 'closed-pos-1',
        userId: TEST_USER_ID,
        exchange: 'binance',
        predictionId: predId3,
        symbol: 'SOLUSDT',
        side: 'LONG',
        size: '1',
        entryPrice: '100',
        leverage: '3',
      });
      await repo.updateState('closed-pos-1', 'CLOSED');

      const openPositions = await repo.findOpenByUserId(TEST_USER_ID);

      expect(openPositions).toHaveLength(2);
      const ids = openPositions.map((p: any) => p.id);
      expect(ids).toContain('open-pos-1');
      expect(ids).toContain('open-pos-2');
      expect(ids).not.toContain('closed-pos-1');
    });

    it('should return RECOVERED positions as open', async () => {
      const positionId = `recovered-pos-${Date.now()}`;
      await repo.insertRecoveredPosition({
        id: positionId,
        userId: TEST_USER_ID,
        exchange: 'binance',
        symbol: 'BTCUSDT',
        side: 'LONG',
        size: '0.01',
        entryPrice: '50000',
        leverage: '5',
      });

      const openPositions = await repo.findOpenByUserId(TEST_USER_ID);
      expect(openPositions).toHaveLength(1);
      expect(openPositions[0].id).toBe(positionId);
      expect(openPositions[0].state).toBe('RECOVERED');
    });

    it('should return empty array when only CLOSED positions exist', async () => {
      const predId = await seedPrediction(db, 'pred-closed-only');
      await repo.create({
        id: 'closed-only',
        userId: TEST_USER_ID,
        exchange: 'binance',
        predictionId: predId,
        symbol: 'BTCUSDT',
        side: 'LONG',
        size: '0.01',
        entryPrice: '50000',
        leverage: '5',
      });
      await repo.updateState('closed-only', 'CLOSED');

      const openPositions = await repo.findOpenByUserId(TEST_USER_ID);
      expect(openPositions).toHaveLength(0);
    });

    it('should return positions in EMERGENCY_CLOSE and LOCK_BE states as open', async () => {
      const predId1 = await seedPrediction(db, 'pred-emergency');
      const predId2 = await seedPrediction(db, 'pred-lockbe');

      await repo.create({
        id: 'emergency-pos',
        userId: TEST_USER_ID,
        exchange: 'binance',
        predictionId: predId1,
        symbol: 'BTCUSDT',
        side: 'LONG',
        size: '0.01',
        entryPrice: '50000',
        leverage: '5',
      });
      await repo.updateState('emergency-pos', 'EMERGENCY_CLOSE');

      await repo.create({
        id: 'lockbe-pos',
        userId: TEST_USER_ID,
        exchange: 'binance',
        predictionId: predId2,
        symbol: 'ETHUSDT',
        side: 'SHORT',
        size: '0.1',
        entryPrice: '3000',
        leverage: '10',
      });
      await repo.updateState('lockbe-pos', 'LOCK_BE');

      const openPositions = await repo.findOpenByUserId(TEST_USER_ID);
      expect(openPositions).toHaveLength(2);
      const states = openPositions.map((p: any) => p.state);
      expect(states).toContain('EMERGENCY_CLOSE');
      expect(states).toContain('LOCK_BE');
    });
  });
});