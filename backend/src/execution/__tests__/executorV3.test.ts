/**
 * Unit + Integration Tests for OrderExecutorV3
 *
 * Covers:
 * 1. logTradeToDb() — gateScoreAtEntry propagation, NULL handling
 * 2. logTradeToDb() — fee calculation (entryFeeUsdt)
 * 3. logTradeToDb() — actualFillPrice vs entryPrice
 * 4. Constructor — positionSizer initialization
 * 5. Integration: real DB round-trip for logTradeToDb
 */

import { OrderExecutorV3 } from '../executorV3';
import type { ExchangeAdapter, CreateOrderRequest, CreateOrderResult, OrderInfo } from '../../adapters/types';
import type { PositionRepository } from '../../db/repositories/positionRepository';
import type { TradeRepository } from '../../db/repositories/tradeRepository';
import { getTestDb, setupTestDatabase, teardownTestDatabase, cleanDatabase } from '../../db/testConnection';
import { trades } from '../../db/schema';
import { eq } from 'drizzle-orm';
import { resetPositionSizeConfig } from '../../config/positionSizeLoader';

// Mock sleep to avoid delays in tests
jest.mock('../../utils/helpers', () => ({
  ...jest.requireActual('../../utils/helpers'),
  sleep: jest.fn().mockResolvedValue(undefined),
}));

// ─── Mock Factories ───────────────────────────────────────────────

function createMockAdapter(overrides: Partial<ExchangeAdapter> = {}): ExchangeAdapter {
  return {
    id: 'binance',
    marketType: 'crypto',
    supports: { rest: true, ws: false, fundingRate: true, marginModes: true, leverageConfig: true },
    initialize: jest.fn().mockResolvedValue(undefined),
    dispose: jest.fn(),
    toExchangeSymbol: jest.fn((sym: string) => sym),
    fromExchangeSymbol: jest.fn((sym: string) => sym),
    getAvailableSymbols: jest.fn().mockReturnValue([]),
    fetchOHLCV: jest.fn().mockResolvedValue([]),
    fetchOrderbook: jest.fn().mockResolvedValue({ bids: [], asks: [] }),
    fetchTicker: jest.fn().mockResolvedValue({ lastPrice: 100, bid: 99, ask: 101, timestamp: Date.now() }),
    fetchTickers: jest.fn().mockResolvedValue({}),
    fetchBalance: jest.fn().mockResolvedValue({ total: 1000, free: 500, used: 500, currency: 'USDT' }),
    fetchOpenPositions: jest.fn().mockResolvedValue([]),
    createOrder: jest.fn().mockResolvedValue({ orderId: 'order-1', status: 'FILLED' }),
    cancelOrder: jest.fn().mockResolvedValue(true),
    fetchOrder: jest.fn().mockResolvedValue({ orderId: 'order-1', symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', status: 'FILLED', quantity: 0.01, filledQuantity: 0.01, timestamp: Date.now() }),
    fetchOpenOrders: jest.fn().mockResolvedValue([]),
    amountToPrecision: jest.fn((sym: string, amount: number) => String(amount)),
    priceToPrecision: jest.fn((sym: string, price: number) => String(price)),
    ...overrides,
  } as unknown as ExchangeAdapter;
}

function createMockTradeRepo(overrides: Partial<TradeRepository> = {}): TradeRepository {
  return {
    create: jest.fn().mockResolvedValue(undefined),
    findById: jest.fn().mockResolvedValue(null),
    findBySymbolAndSide: jest.fn().mockResolvedValue(null),
    findByPositionId: jest.fn().mockResolvedValue([]),
    getSymbolWinRate: jest.fn().mockResolvedValue(0.5),
    updateExit: jest.fn().mockResolvedValue(undefined),
    findOpenByPredictionId: jest.fn().mockResolvedValue(null),
    getTradeHistory: jest.fn().mockResolvedValue([]),
    findProximate: jest.fn().mockResolvedValue(null),
    ...overrides,
  } as unknown as TradeRepository;
}

function createMockPositionRepo(overrides: Partial<PositionRepository> = {}): PositionRepository {
  return {
    findById: jest.fn().mockResolvedValue(null),
    findOpenByUserId: jest.fn().mockResolvedValue([]),
    update: jest.fn().mockResolvedValue(undefined),
    updateState: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as PositionRepository;
}

// ─── UNIT TESTS ───────────────────────────────────────────────────

describe('OrderExecutorV3', () => {
  // ─── Constructor ────────────────────────────────────────────────
  describe('constructor', () => {
    beforeEach(() => {
      resetPositionSizeConfig();
    });

    it('should initialize positionSizer with default config', () => {
      const adapter = createMockAdapter();
      const tradeRepo = createMockTradeRepo();
      const positionRepo = createMockPositionRepo();

      const executor = new OrderExecutorV3(
        adapter,
        { testnet: true },
        tradeRepo,
        positionRepo,
        undefined,
        'test-user',
      );

      expect(executor).toBeDefined();
      // Access positionSizer via bracket notation (private field)
      const sizer = (executor as any).positionSizer;
      expect(sizer).toBeDefined();
    });

    it('should call getPositionSizeConfig and initialize PositionSizer', () => {
      const adapter = createMockAdapter();
      const tradeRepo = createMockTradeRepo();
      const positionRepo = createMockPositionRepo();

      const executor = new OrderExecutorV3(
        adapter,
        { testnet: true },
        tradeRepo,
        positionRepo,
        undefined,
        'test-user',
      );

      const sizer = (executor as any).positionSizer;
      expect(sizer).toBeDefined();
      expect(typeof sizer.calculate).toBe('function');
    });

    it('should store all constructor params in instance fields', () => {
      const adapter = createMockAdapter();
      const tradeRepo = createMockTradeRepo();
      const positionRepo = createMockPositionRepo();

      const executor = new OrderExecutorV3(
        adapter,
        { testnet: false, apiKey: 'test-key' },
        tradeRepo,
        positionRepo,
        undefined,
        'my-user-id',
      );

      expect((executor as any).adapter).toBe(adapter);
      expect((executor as any).tradeRepo).toBe(tradeRepo);
      expect((executor as any).positionRepo).toBe(positionRepo);
      expect((executor as any).userId).toBe('my-user-id');
      expect((executor as any).opts).toEqual({ testnet: false, apiKey: 'test-key' });
    });

    it('should store capitalManager when provided', () => {
      const adapter = createMockAdapter();
      const tradeRepo = createMockTradeRepo();
      const positionRepo = createMockPositionRepo();
      const capitalManager = { evaluate: jest.fn() } as any;

      const executor = new OrderExecutorV3(
        adapter,
        { testnet: true },
        tradeRepo,
        positionRepo,
        capitalManager,
        'test-user',
      );

      expect((executor as any).capitalManager).toBe(capitalManager);
    });
  });

  // ─── logTradeToDb — gateScoreAtEntry ────────────────────────────
  describe('logTradeToDb — gateScoreAtEntry', () => {
    let adapter: ExchangeAdapter;
    let tradeRepo: ReturnType<typeof createMockTradeRepo>;
    let positionRepo: ReturnType<typeof createMockPositionRepo>;
    let executor: OrderExecutorV3;

    beforeEach(() => {
      resetPositionSizeConfig();
      adapter = createMockAdapter();
      tradeRepo = createMockTradeRepo();
      positionRepo = createMockPositionRepo();
      executor = new OrderExecutorV3(
        adapter,
        { testnet: true },
        tradeRepo,
        positionRepo,
        undefined,
        'test-user',
      );
    });

    it('should pass gateScoreAtEntry as string when gateScore is provided', async () => {
      await executor.logTradeToDb(
        'pos-001',
        'BTCUSDT',
        'LONG',
        50000,
        5,
        0.01,
        49000,
        52000,
        8.5, // gateScore
      );

      const createCall = (tradeRepo.create as jest.Mock).mock.calls[0][0];
      expect(createCall.gateScoreAtEntry).toBe('8.5');
    });

    it('should pass gateScoreAtEntry as undefined when gateScore is 0', async () => {
      await executor.logTradeToDb(
        'pos-002',
        'BTCUSDT',
        'SHORT',
        50000,
        5,
        0.01,
        51000,
        49000,
        0, // gateScore = 0, which is != null, so it should be '0'
      );

      const createCall = (tradeRepo.create as jest.Mock).mock.calls[0][0];
      expect(createCall.gateScoreAtEntry).toBe('0');
    });

    it('should pass gateScoreAtEntry as undefined when gateScore is not provided', async () => {
      await executor.logTradeToDb(
        'pos-003',
        'BTCUSDT',
        'LONG',
        50000,
        5,
        0.01,
        49000,
        52000,
        // no gateScore
      );

      const createCall = (tradeRepo.create as jest.Mock).mock.calls[0][0];
      expect(createCall.gateScoreAtEntry).toBeUndefined();
    });

    it('should pass gateScoreAtEntry as undefined when gateScore is undefined', async () => {
      await executor.logTradeToDb(
        'pos-004',
        'BTCUSDT',
        'LONG',
        50000,
        5,
        0.01,
        49000,
        52000,
        undefined, // explicit undefined
      );

      const createCall = (tradeRepo.create as jest.Mock).mock.calls[0][0];
      expect(createCall.gateScoreAtEntry).toBeUndefined();
    });

    it('should pass gateScoreAtEntry as undefined when gateScore is null', async () => {
      await executor.logTradeToDb(
        'pos-005',
        'BTCUSDT',
        'LONG',
        50000,
        5,
        0.01,
        49000,
        52000,
        null as any, // null gateScore
      );

      const createCall = (tradeRepo.create as jest.Mock).mock.calls[0][0];
      expect(createCall.gateScoreAtEntry).toBeUndefined();
    });

    it('should pass gateScoreAtEntry with decimal gateScore', async () => {
      await executor.logTradeToDb(
        'pos-006',
        'ETHUSDT',
        'LONG',
        3000,
        3,
        0.1,
        2900,
        3200,
        7.25, // decimal gateScore
      );

      const createCall = (tradeRepo.create as jest.Mock).mock.calls[0][0];
      expect(createCall.gateScoreAtEntry).toBe('7.25');
    });

    it('should pass gateScoreAtEntry with integer gateScore', async () => {
      await executor.logTradeToDb(
        'pos-007',
        'SOLUSDT',
        'LONG',
        100,
        2,
        1,
        95,
        110,
        9, // integer gateScore
      );

      const createCall = (tradeRepo.create as jest.Mock).mock.calls[0][0];
      expect(createCall.gateScoreAtEntry).toBe('9');
    });
  });

  // ─── logTradeToDb — fee calculation ─────────────────────────────
  describe('logTradeToDb — fee calculation', () => {
    let adapter: ExchangeAdapter;
    let tradeRepo: ReturnType<typeof createMockTradeRepo>;
    let positionRepo: ReturnType<typeof createMockPositionRepo>;
    let executor: OrderExecutorV3;

    beforeEach(() => {
      resetPositionSizeConfig();
      adapter = createMockAdapter();
      tradeRepo = createMockTradeRepo();
      positionRepo = createMockPositionRepo();
      executor = new OrderExecutorV3(
        adapter,
        { testnet: true },
        tradeRepo,
        positionRepo,
        undefined,
        'test-user',
      );
    });

    it('should set entryFeeUsdt to fee string when fee > 0', async () => {
      await executor.logTradeToDb(
        'pos-001', 'BTCUSDT', 'LONG', 50000, 5, 0.01, 49000, 52000,
        8.5, undefined, undefined, undefined, undefined, undefined,
        0.25, // entryFeeUsdt
      );

      const createCall = (tradeRepo.create as jest.Mock).mock.calls[0][0];
      expect(createCall.entryFeeUsdt).toBe('0.25');
      expect(createCall.totalFeesUsdt).toBe('0.25');
    });

    it('should set entryFeeUsdt to "0" when fee is 0', async () => {
      await executor.logTradeToDb(
        'pos-002', 'BTCUSDT', 'LONG', 50000, 5, 0.01, 49000, 52000,
        8.5, undefined, undefined, undefined, undefined, undefined,
        0, // entryFeeUsdt = 0
      );

      const createCall = (tradeRepo.create as jest.Mock).mock.calls[0][0];
      expect(createCall.entryFeeUsdt).toBe('0');
    });

    it('should set entryFeeUsdt to "0" when fee is not provided', async () => {
      await executor.logTradeToDb(
        'pos-003', 'BTCUSDT', 'LONG', 50000, 5, 0.01, 49000, 52000,
        8.5,
        // no actualFillPrice, no entryFeeUsdt
      );

      const createCall = (tradeRepo.create as jest.Mock).mock.calls[0][0];
      expect(createCall.entryFeeUsdt).toBe('0');
    });

    it('should set entryFeeUsdt to "0" when fee is undefined', async () => {
      await executor.logTradeToDb(
        'pos-004', 'BTCUSDT', 'LONG', 50000, 5, 0.01, 49000, 52000,
        8.5, undefined, undefined, undefined, undefined, undefined,
        undefined, // undefined entryFeeUsdt
      );

      const createCall = (tradeRepo.create as jest.Mock).mock.calls[0][0];
      expect(createCall.entryFeeUsdt).toBe('0');
    });

    it('should set entryFeeUsdt to "0" when fee is null', async () => {
      await executor.logTradeToDb(
        'pos-005', 'BTCUSDT', 'LONG', 50000, 5, 0.01, 49000, 52000,
        8.5, undefined, undefined, undefined, undefined, undefined,
        null as any, // null entryFeeUsdt
      );

      const createCall = (tradeRepo.create as jest.Mock).mock.calls[0][0];
      expect(createCall.entryFeeUsdt).toBe('0');
    });

    it('should set entryFeeUsdt to string for large fee values', async () => {
      await executor.logTradeToDb(
        'pos-006', 'BTCUSDT', 'LONG', 50000, 5, 0.01, 49000, 52000,
        8.5, undefined, undefined, undefined, undefined, undefined,
        1.23456789, // precise fee
      );

      const createCall = (tradeRepo.create as jest.Mock).mock.calls[0][0];
      expect(createCall.entryFeeUsdt).toBe('1.23456789');
    });

    it('should set entryFeeUsdt to "0" for negative fee values', async () => {
      await executor.logTradeToDb(
        'pos-007', 'BTCUSDT', 'LONG', 50000, 5, 0.01, 49000, 52000,
        8.5, undefined, undefined, undefined, undefined, undefined,
        -0.1, // negative fee
      );

      const createCall = (tradeRepo.create as jest.Mock).mock.calls[0][0];
      // Negative fee is not > 0, so falls to '0'
      expect(createCall.entryFeeUsdt).toBe('0');
    });
  });

  // ─── logTradeToDb — actualFillPrice vs entryPrice ───────────────
  describe('logTradeToDb — actualFillPrice vs entryPrice', () => {
    let adapter: ExchangeAdapter;
    let tradeRepo: ReturnType<typeof createMockTradeRepo>;
    let positionRepo: ReturnType<typeof createMockPositionRepo>;
    let executor: OrderExecutorV3;

    beforeEach(() => {
      resetPositionSizeConfig();
      adapter = createMockAdapter();
      tradeRepo = createMockTradeRepo();
      positionRepo = createMockPositionRepo();
      executor = new OrderExecutorV3(
        adapter,
        { testnet: true },
        tradeRepo,
        positionRepo,
        undefined,
        'test-user',
      );
    });

    it('should use actualFillPrice as entryPrice when provided', async () => {
      await executor.logTradeToDb(
        'pos-001', 'BTCUSDT', 'LONG', 50000, 5, 0.01, 49000, 52000,
        8.5, undefined, undefined, undefined, undefined,
        50025, // actualFillPrice (slippage: 25 USD higher)
        0.25,
      );

      const createCall = (tradeRepo.create as jest.Mock).mock.calls[0][0];
      expect(createCall.entryPrice).toBe('50025');
      expect(createCall.expectedEntryPrice).toBe('50000');
      expect(createCall.exitPrice).toBe('50025'); // placeholder = actualEntry
    });

    it('should use original entryPrice when actualFillPrice is not provided', async () => {
      await executor.logTradeToDb(
        'pos-002', 'BTCUSDT', 'LONG', 50000, 5, 0.01, 49000, 52000,
        8.5,
      );

      const createCall = (tradeRepo.create as jest.Mock).mock.calls[0][0];
      expect(createCall.entryPrice).toBe('50000');
      expect(createCall.expectedEntryPrice).toBe('50000');
    });

    it('should use original entryPrice when actualFillPrice is undefined', async () => {
      await executor.logTradeToDb(
        'pos-003', 'BTCUSDT', 'LONG', 50000, 5, 0.01, 49000, 52000,
        8.5, undefined, undefined, undefined, undefined,
        undefined, // no actualFillPrice
      );

      const createCall = (tradeRepo.create as jest.Mock).mock.calls[0][0];
      expect(createCall.entryPrice).toBe('50000');
    });

    it('should use actualFillPrice when it is 0 (same as entryPrice)', async () => {
      await executor.logTradeToDb(
        'pos-004', 'BTCUSDT', 'LONG', 50000, 5, 0.01, 49000, 52000,
        8.5, undefined, undefined, undefined, undefined,
        0, // actualFillPrice = 0 (edge case)
      );

      const createCall = (tradeRepo.create as jest.Mock).mock.calls[0][0];
      // actualFillPrice=0 is not null/undefined, so it's used
      expect(createCall.entryPrice).toBe('0');
    });

    it('should use actualFillPrice with lower fill (positive slippage for SHORT)', async () => {
      await executor.logTradeToDb(
        'pos-005', 'ETHUSDT', 'SHORT', 3000, 3, 0.1, 3100, 2800,
        7.5, undefined, undefined, undefined, undefined,
        2995, // filled 5 USD lower = better for SHORT
        0.15,
      );

      const createCall = (tradeRepo.create as jest.Mock).mock.calls[0][0];
      expect(createCall.entryPrice).toBe('2995');
      expect(createCall.expectedEntryPrice).toBe('3000');
    });
  });

  // ─── logTradeToDb — all fields populated ────────────────────────
  describe('logTradeToDb — full record creation', () => {
    let adapter: ExchangeAdapter;
    let tradeRepo: ReturnType<typeof createMockTradeRepo>;
    let positionRepo: ReturnType<typeof createMockPositionRepo>;
    let executor: OrderExecutorV3;

    beforeEach(() => {
      resetPositionSizeConfig();
      adapter = createMockAdapter();
      tradeRepo = createMockTradeRepo();
      positionRepo = createMockPositionRepo();
      executor = new OrderExecutorV3(
        adapter,
        { testnet: true },
        tradeRepo,
        positionRepo,
        undefined,
        'test-user',
      );
    });

    it('should create a trade record with all required fields', async () => {
      const beforeTime = Date.now();

      await executor.logTradeToDb(
        'pos-001',
        'BTCUSDT',
        'LONG',
        50000,
        5,
        0.01,
        49000,
        52000,
        8.5, // gateScore
        'signal-to-execute', // gatePath
        75, // consensusPct
        'momentum', // entryContext
        'pred-123', // predictionId
        50025, // actualFillPrice
        0.25, // entryFeeUsdt
      );

      const afterTime = Date.now();

      expect(tradeRepo.create).toHaveBeenCalledTimes(1);
      const createCall = (tradeRepo.create as jest.Mock).mock.calls[0][0];

      // Verify all fields
      expect(createCall.positionId).toBe('pos-001');
      expect(createCall.symbol).toBe('BTCUSDT');
      expect(createCall.side).toBe('LONG');
      expect(createCall.entryPrice).toBe('50025');
      expect(createCall.expectedEntryPrice).toBe('50000');
      expect(createCall.exitPrice).toBe('50025'); // placeholder
      expect(createCall.slPrice).toBe('49000');
      expect(createCall.size).toBe('0.01');
      expect(createCall.leverage).toBe('5');
      expect(createCall.exitReason).toBe('OPEN');
      expect(createCall.takeProfit).toBe('52000');
      expect(createCall.finalSlPrice).toBe('49000');
      expect(createCall.entryFeeUsdt).toBe('0.25');
      expect(createCall.exitFeeUsdt).toBe('0');
      expect(createCall.totalFundingUsdt).toBe('0');
      expect(createCall.totalFeesUsdt).toBe('0.25');
      expect(createCall.gateScoreAtEntry).toBe('8.5');
      expect(createCall.marketDirectionAtEntry).toBe('momentum');
      expect(createCall.predictionId).toBe('pred-123');
      expect(createCall.isPartial).toBe(false);
      expect(createCall.scaleOutCount).toBe(0);
      expect(createCall.userId).toBe('test-user');
      expect(createCall.exchange).toBe('binance');
      expect(createCall.pnlUsdt).toBe('0');
      expect(createCall.netPnlUsdt).toBe('0');
      expect(createCall.closedSize).toBe('0');
      expect(createCall.durationMinutes).toBe(0);
      expect(createCall.peakPnlPct).toBe('0');
      expect(createCall.maxDrawdownPct).toBe('0');

      // Verify trade ID format
      expect(createCall.id).toMatch(/^trade-BTCUSDT-\d+$/);
      const tradeIdTimestamp = parseInt(createCall.id.split('-').pop()!, 10);
      expect(tradeIdTimestamp).toBeGreaterThanOrEqual(beforeTime);
      expect(tradeIdTimestamp).toBeLessThanOrEqual(afterTime + 1000);

      // Verify closedAt is a valid ISO string
      expect(() => new Date(createCall.closedAt)).not.toThrow();
    });

    it('should create trade record with minimal parameters', async () => {
      await executor.logTradeToDb(
        'pos-minimal',
        'ETHUSDT',
        'SHORT',
        3000,
        3,
        0.05,
        3100,
        2800,
      );

      const createCall = (tradeRepo.create as jest.Mock).mock.calls[0][0];

      expect(createCall.positionId).toBe('pos-minimal');
      expect(createCall.symbol).toBe('ETHUSDT');
      expect(createCall.side).toBe('SHORT');
      expect(createCall.entryPrice).toBe('3000');
      expect(createCall.gateScoreAtEntry).toBeUndefined();
      expect(createCall.marketDirectionAtEntry).toBeUndefined();
      expect(createCall.predictionId).toBeUndefined();
      expect(createCall.entryFeeUsdt).toBe('0');
      expect(createCall.totalFeesUsdt).toBe('0');
    });
  });

  // ─── logTradeToDb — error handling ──────────────────────────────
  describe('logTradeToDb — error handling', () => {
    let adapter: ExchangeAdapter;
    let tradeRepo: ReturnType<typeof createMockTradeRepo>;
    let positionRepo: ReturnType<typeof createMockPositionRepo>;
    let executor: OrderExecutorV3;

    beforeEach(() => {
      resetPositionSizeConfig();
      adapter = createMockAdapter();
      positionRepo = createMockPositionRepo();
    });

    it('should not throw when tradeRepo.create throws', async () => {
      tradeRepo = createMockTradeRepo({
        create: jest.fn().mockRejectedValue(new Error('DB connection error')),
      });
      executor = new OrderExecutorV3(
        adapter, { testnet: true }, tradeRepo, positionRepo, undefined, 'test-user',
      );

      // Should not throw — logTradeToDb catches errors internally
      await expect(
        executor.logTradeToDb('pos-001', 'BTCUSDT', 'LONG', 50000, 5, 0.01, 49000, 52000, 8.5),
      ).resolves.toBeUndefined();
    });
  });
});

// ─── INTEGRATION TESTS (Real DB) ─────────────────────────────────

describe('OrderExecutorV3 logTradeToDb — Integration', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanDatabase();
    resetPositionSizeConfig();
  });

  /**
   * Seed a position so trades FK constraint is satisfied.
   * logTradeToDb inserts into trades which references positions.id.
   */
  async function seedPosition(db: any, positionId: string, overrides: Partial<{
    symbol: string; side: string; entryPrice: string; predictionId: string;
  }> = {}) {
    const { positions } = await import('../../db/schema');
    const predictionId = overrides.predictionId ?? `pred-${positionId}`;
    const now = new Date().toISOString();
    // Insert prediction first (FK: trades.prediction_id → predictions.id)
    const { predictions } = await import('../../db/schema');
    await db.insert(predictions).values({
      id: predictionId,
      userId: 'test-user',
      exchange: 'binance',
      cycleNumber: 1,
      symbol: overrides.symbol ?? 'BTCUSDT',
      direction: overrides.side ?? 'LONG',
      confidence: '0.75',
      entryZoneHigh: '51000',
      entryZoneLow: '49000',
      invalidationLevel: '48500',
      targetPrice: '52000',
      status: 'FILLED',
      reasoning: 'Test prediction',
      createdAt: now,
    });
    await db.insert(positions).values({
      id: positionId,
      userId: 'test-user',
      exchange: 'binance',
      predictionId,
      symbol: overrides.symbol ?? 'BTCUSDT',
      side: overrides.side ?? 'LONG',
      size: '0.01',
      entryPrice: overrides.entryPrice ?? '50000',
      leverage: '5',
      stopLoss: '49000',
      takeProfit: '52000',
      state: 'HOLD',
      createdAt: now,
      updatedAt: now,
    });
  }

  it('should persist gateScoreAtEntry to the database', async () => {
    const adapter = createMockAdapter();
    const db = getTestDb();

    await seedPosition(db, 'pos-int-001');

    // Use real TradeRepository
    const { TradeRepository } = await import('../../db/repositories/tradeRepository');
    const tradeRepo = new TradeRepository(db);
    const positionRepo = createMockPositionRepo();

    const executor = new OrderExecutorV3(
      adapter, { testnet: true }, tradeRepo, positionRepo, undefined, 'test-user',
    );

    await executor.logTradeToDb(
      'pos-int-001',
      'BTCUSDT',
      'LONG',
      50000,
      5,
      0.01,
      49000,
      52000,
      8.5,
    );

    // Verify DB record
    const result = await db.select().from(trades).where(eq(trades.positionId, 'pos-int-001'));
    expect(result).toHaveLength(1);
    expect(result[0].gateScoreAtEntry).toBe('8.50');
    expect(result[0].symbol).toBe('BTCUSDT');
    expect(result[0].side).toBe('LONG');
    expect(result[0].entryPrice).toBe('50000.00000000');
    expect(result[0].exitReason).toBe('OPEN');
  });

  it('should persist NULL gateScoreAtEntry when not provided', async () => {
    const adapter = createMockAdapter();
    const db = getTestDb();

    await seedPosition(db, 'pos-int-002', { symbol: 'ETHUSDT', side: 'SHORT', entryPrice: '3000' });

    const { TradeRepository } = await import('../../db/repositories/tradeRepository');
    const tradeRepo = new TradeRepository(db);
    const positionRepo = createMockPositionRepo();

    const executor = new OrderExecutorV3(
      adapter, { testnet: true }, tradeRepo, positionRepo, undefined, 'test-user',
    );

    await executor.logTradeToDb(
      'pos-int-002',
      'ETHUSDT',
      'SHORT',
      3000,
      3,
      0.05,
      3100,
      2800,
      // no gateScore
    );

    const result = await db.select().from(trades).where(eq(trades.positionId, 'pos-int-002'));
    expect(result).toHaveLength(1);
    expect(result[0].gateScoreAtEntry).toBeNull();
  });

  it('should persist entryFeeUsdt to the database', async () => {
      const adapter = createMockAdapter();
      const db = getTestDb();

      await seedPosition(db, 'pos-int-003');

      const { TradeRepository } = await import('../../db/repositories/tradeRepository');
      const tradeRepo = new TradeRepository(db);
      const positionRepo = createMockPositionRepo();

      const executor = new OrderExecutorV3(
        adapter, { testnet: true }, tradeRepo, positionRepo, undefined, 'test-user',
      );

      await executor.logTradeToDb(
        'pos-int-003',
        'BTCUSDT',
        'LONG',
        50000,
        5,
        0.01,
        49000,
        52000,
        8.5,
        undefined,
        undefined,
        undefined,
        undefined,
        50025, // actualFillPrice
        0.25, // entryFeeUsdt
      );

      const result = await db.select().from(trades).where(eq(trades.positionId, 'pos-int-003'));
      expect(result).toHaveLength(1);
      expect(result[0].entryFeeUsdt).toBe('0.2500');
      expect(result[0].totalFeesUsdt).toBe('0.2500');
      expect(result[0].entryPrice).toBe('50025.00000000'); // actualFillPrice used
      expect(result[0].expectedEntryPrice).toBe('50000.00000000');
    });

  it('should persist actualFillPrice as entryPrice', async () => {
    const adapter = createMockAdapter();
    const db = getTestDb();

    await seedPosition(db, 'pos-int-004', { symbol: 'SOLUSDT', side: 'LONG' });

    const { TradeRepository } = await import('../../db/repositories/tradeRepository');
    const tradeRepo = new TradeRepository(db);
    const positionRepo = createMockPositionRepo();

    const executor = new OrderExecutorV3(
      adapter, { testnet: true }, tradeRepo, positionRepo, undefined, 'test-user',
    );

    await executor.logTradeToDb(
      'pos-int-004',
      'SOLUSDT',
      'LONG',
      100,
      2,
      1,
      95,
      110,
      7,
      undefined,
      undefined,
      undefined,
      undefined,
      101.5, // actualFillPrice
    );

    const result = await db.select().from(trades).where(eq(trades.positionId, 'pos-int-004'));
    expect(result).toHaveLength(1);
    expect(result[0].entryPrice).toBe('101.50000000');
    expect(result[0].expectedEntryPrice).toBe('100.00000000');
  });

  it('should persist entryPrice as-is when no actualFillPrice', async () => {
    const adapter = createMockAdapter();
    const db = getTestDb();

    await seedPosition(db, 'pos-int-005', { symbol: 'SOLUSDT', side: 'SHORT' });

    const { TradeRepository } = await import('../../db/repositories/tradeRepository');
    const tradeRepo = new TradeRepository(db);
    const positionRepo = createMockPositionRepo();

    const executor = new OrderExecutorV3(
      adapter, { testnet: true }, tradeRepo, positionRepo, undefined, 'test-user',
    );

    await executor.logTradeToDb(
      'pos-int-005',
      'SOLUSDT',
      'SHORT',
      100,
      2,
      1,
      105,
      90,
      6,
      // no actualFillPrice
    );

    const result = await db.select().from(trades).where(eq(trades.positionId, 'pos-int-005'));
    expect(result).toHaveLength(1);
    expect(result[0].entryPrice).toBe('100.00000000');
    expect(result[0].expectedEntryPrice).toBe('100.00000000');
  });

  it('should persist all required fields correctly', async () => {
    const adapter = createMockAdapter();
    const db = getTestDb();

    await seedPosition(db, 'pos-int-006', { predictionId: 'pred-full-001' });

    const { TradeRepository } = await import('../../db/repositories/tradeRepository');
    const tradeRepo = new TradeRepository(db);
    const positionRepo = createMockPositionRepo();

    const executor = new OrderExecutorV3(
      adapter, { testnet: true }, tradeRepo, positionRepo, undefined, 'test-user',
    );

    await executor.logTradeToDb(
      'pos-int-006',
      'BTCUSDT',
      'LONG',
      50000,
      5,
      0.01,
      49000,
      52000,
      9.0,
      'signal-analyze-execute',
      80,
      'trend+volume',
      'pred-full-001',
      50010,
      0.2,
    );

    const result = await db.select().from(trades).where(eq(trades.positionId, 'pos-int-006'));
    expect(result).toHaveLength(1);

    const trade = result[0];
    expect(trade.symbol).toBe('BTCUSDT');
    expect(trade.side).toBe('LONG');
    expect(trade.entryPrice).toBe('50010.00000000');
    expect(trade.expectedEntryPrice).toBe('50000.00000000');
    expect(trade.slPrice).toBe('49000.00000000');
    expect(trade.takeProfit).toBe('52000.00000000');
    expect(trade.leverage).toBe('5.00');
    expect(trade.size).toBe('0.01000000');
    expect(trade.exitReason).toBe('OPEN');
    expect(trade.gateScoreAtEntry).toBe('9.00');
    expect(trade.marketDirectionAtEntry).toBe('trend+volume');
    expect(trade.predictionId).toBe('pred-full-001');
    expect(trade.entryFeeUsdt).toBe('0.2000');
    expect(trade.totalFeesUsdt).toBe('0.2000');
    expect(trade.userId).toBe('test-user');
    expect(trade.exchange).toBe('binance');
    expect(trade.pnlUsdt).toBe('0.00');
    expect(trade.netPnlUsdt).toBe('0.00');
    expect(trade.closedSize).toBe('0.00000000');
    expect(trade.durationMinutes).toBe(0);
    expect(trade.isPartial).toBe(false);
    expect(trade.scaleOutCount).toBe(0);
  });
});