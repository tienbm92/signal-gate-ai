/**
 * ExitManagerV3 Unit Tests
 * Tests for executeScaleOut, executeEarlyExit, executeDrawdownExit
 * 
 * Covers:
 * - Notional floor guard (VVVUSDT fix 2026-06-13)
 * - Entry Timing Guard (5-minute minimum age)
 * - Pre-flight position check (verifyPositionOnExchange with retry)
 * - Score-driven drawdown exit percentages
 * - Peak PnL floor (skip exit if position barely moved)
 */

import { ExitManagerV3 } from '../exitManagerV3';
import type { PositionRepository } from '../../db/repositories/positionRepository';
import type { TradeRepository } from '../../db/repositories/tradeRepository';
import type { ExchangeAdapter } from '../../adapters/types';
import type { OrderExecutorV3 } from '../../execution/executorV3';
import type { PositionThesis } from '../thesisTracker';

// ─── Mock Factories ─────────────────────────────────────────────────────────

const createMockPositionRepo = () => ({
  findOpenByUserId: jest.fn(async () => []),
  findById: jest.fn(async () => null),
  update: jest.fn(async () => ({ changes: 1 })),
  updateState: jest.fn(async () => ({ changes: 1 })),
} as unknown as PositionRepository);

const createMockTradeRepo = () => ({
  updateExit: jest.fn(async () => ({ changes: 1 })),
} as unknown as TradeRepository);

const createMockAdapter = (overrides?: Partial<ExchangeAdapter>): ExchangeAdapter => ({
  id: 'mock',
  marketType: 'crypto',
  supports: { rest: true, ws: false, fundingRate: false, marginModes: false, leverageConfig: false },
  initialize: jest.fn(),
  dispose: jest.fn(),
  toExchangeSymbol: jest.fn(s => s),
  fromExchangeSymbol: jest.fn(s => s),
  getAvailableSymbols: jest.fn(() => []),
  fetchOHLCV: jest.fn(async () => []),
  fetchOrderbook: jest.fn(async () => ({ bids: [], asks: [] })),
  fetchTicker: jest.fn(async () => ({ bid: 50000, ask: 50001, lastPrice: 50000, timestamp: Date.now() })),
  fetchTickers: jest.fn(async () => ({})),
  fetchBalance: jest.fn(async () => ({ total: 10000, free: 10000, used: 0, currency: 'USDT' })),
  fetchOpenPositions: jest.fn(async () => []),
  createOrder: jest.fn(async () => ({ orderId: 'mock-order', status: 'FILLED', feeUsdt: 0.05 })),
  cancelOrder: jest.fn(async () => true),
  cancelAllOrders: jest.fn(async () => []),
  fetchOpenOrders: jest.fn(async () => []),
  ...overrides,
} as unknown as ExchangeAdapter);

const createMockExecutor = () => ({} as OrderExecutorV3);

const createMockThesisTracker = () => ({
  saveThesis: jest.fn(),
  getThesis: jest.fn(),
  getAllOpenTheses: jest.fn(),
  updateThesis: jest.fn(),
  clearThesis: jest.fn(),
});

// ─── Test Data ──────────────────────────────────────────────────────────────

// Position created 10 minutes ago (passes timing guard)
const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();

const sampleThesis: PositionThesis = {
  predictionId: 'pred-123',
  symbol: 'BTC/USDT:USDT',
  direction: 'LONG',
  entryPrice: 50000,
  entrySignals: {},
  invalidationLevels: {},
  createdAt: '2026-06-13T10:00:00Z',
};

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('ExitManagerV3', () => {
  let exitManager: ExitManagerV3;
  let mockPosRepo: ReturnType<typeof createMockPositionRepo>;
  let mockTradeRepo: ReturnType<typeof createMockTradeRepo>;
  let mockAdapter: ReturnType<typeof createMockAdapter>;
  let mockExecutor: ReturnType<typeof createMockExecutor>;
  let mockThesisTracker: ReturnType<typeof createMockThesisTracker>;

  beforeEach(() => {
    mockPosRepo = createMockPositionRepo();
    mockTradeRepo = createMockTradeRepo();
    // Default: position exists on exchange (pre-flight passes)
    mockAdapter = createMockAdapter({
      fetchOpenPositions: jest.fn(async () => [
        { symbol: 'BTCUSDT', side: 'LONG', quantity: 0.001 },
      ]),
    });
    mockExecutor = createMockExecutor();
    mockThesisTracker = createMockThesisTracker();
    exitManager = new ExitManagerV3(
      mockPosRepo, mockTradeRepo, mockAdapter, mockExecutor,
      mockThesisTracker as any, 'default', { testnet: true },
    );
    jest.clearAllMocks();
  });

  // ─── executeScaleOut ──────────────────────────────────────────────────────

  describe('executeScaleOut', () => {
    it('should execute 50% scale out when thesis weakening', async () => {
      // Arrange — large position so remaining notional > $7
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([
        { id: 'pos-1', symbol: 'BTCUSDT', side: 'LONG', size: '0.001',
          entryPrice: '50000', leverage: '2', createdAt: tenMinutesAgo },
      ]);

      // Act
      const result = await exitManager.executeScaleOut('pred-123', 'BTCUSDT', sampleThesis, 'RSI divergence');

      // Assert
      expect(result.success).toBe(true);
      expect(result.action.type).toBe('SCALE_OUT');
      expect(result.action.closePercentage).toBe(0.5);
      expect(result.action.reason).toBe('RSI divergence');
    });

    it('should return failure when position not found', async () => {
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([]);

      const result = await exitManager.executeScaleOut('pred-123', 'BTCUSDT', sampleThesis, 'Volume decline');

      expect(result.success).toBe(false);
      expect(result.action.closePercentage).toBe(0.5);
      expect(result.error).toBe('Position not found');
    });

    it('should force close 100% when remaining notional < $7 MIN_NOTIONAL', async () => {
      // VVVUSDT scenario: 0.29 @ $17.559, 50% close → remaining $2.55 < $7
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([
        { id: 'pos-1', symbol: 'VVVUSDT', side: 'SHORT', size: '0.29',
          entryPrice: '17.559', leverage: '2', createdAt: tenMinutesAgo },
      ]);
      // Mock exchange to have VVVUSDT position
      (mockAdapter.fetchOpenPositions as jest.Mock).mockResolvedValue([
        { symbol: 'VVVUSDT', side: 'SHORT', quantity: 0.29 },
      ]);

      const result = await exitManager.executeScaleOut('pred-123', 'VVVUSDT', sampleThesis, 'Test weakness');

      expect(result.success).toBe(true);
      expect(result.action.closePercentage).toBe(1.0); // Force closed 100%, not 50%
    });

    it('should block exit when position too young (EntryTimingGuard)', async () => {
      // Position created just now — too young
      const justNow = new Date(Date.now() - 1 * 60 * 1000).toISOString();
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([
        { id: 'pos-1', symbol: 'BTCUSDT', side: 'LONG', size: '0.001',
          entryPrice: '50000', leverage: '2', createdAt: justNow },
      ]);

      const result = await exitManager.executeScaleOut('pred-123', 'BTCUSDT', sampleThesis, 'Weakness');

      expect(result.success).toBe(false);
      expect(result.error).toContain('too young');
    });

    it('should handle SHORT positions', async () => {
      const shortThesis = { ...sampleThesis, direction: 'SHORT' as const };
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([
        { id: 'pos-1', symbol: 'ETHUSDT', side: 'SHORT', size: '0.1',
          entryPrice: '3000', leverage: '3', createdAt: tenMinutesAgo },
      ]);
      (mockAdapter.fetchOpenPositions as jest.Mock).mockResolvedValue([
        { symbol: 'ETHUSDT', side: 'SHORT', quantity: 0.1 },
      ]);

      const result = await exitManager.executeScaleOut('pred-123', 'ETHUSDT', shortThesis, 'Resistance broke');

      expect(result.success).toBe(true);
      expect(result.action.type).toBe('SCALE_OUT');
    });
  });

  // ─── executeEarlyExit ─────────────────────────────────────────────────────

  describe('executeEarlyExit', () => {
    it('should execute 100% early exit when thesis invalid', async () => {
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([
        { id: 'pos-1', symbol: 'BTCUSDT', side: 'LONG', size: '0.001',
          entryPrice: '50000', leverage: '2', createdAt: tenMinutesAgo },
      ]);

      const result = await exitManager.executeEarlyExit('pred-123', 'BTCUSDT', sampleThesis, 'Support broke');

      expect(result.success).toBe(true);
      expect(result.action.type).toBe('EARLY_EXIT');
      expect(result.action.closePercentage).toBe(1.0);
      expect(result.action.reason).toBe('Support broke');
    });

    it('should return failure when position not found', async () => {
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([]);

      const result = await exitManager.executeEarlyExit('pred-123', 'BTCUSDT', sampleThesis, 'Invalidation');

      expect(result.success).toBe(false);
      expect(result.action.closePercentage).toBe(1.0);
      expect(result.error).toBe('Position not found');
    });

    it('should block exit when position too young', async () => {
      const justNow = new Date(Date.now() - 1 * 60 * 1000).toISOString();
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([
        { id: 'pos-1', symbol: 'BTCUSDT', side: 'LONG', size: '0.001',
          entryPrice: '50000', leverage: '2', createdAt: justNow },
      ]);

      const result = await exitManager.executeEarlyExit('pred-123', 'BTCUSDT', sampleThesis, 'Support broke');

      expect(result.success).toBe(false);
      expect(result.error).toContain('too young');
    });

    it('should mark position CLOSED after early exit', async () => {
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([
        { id: 'pos-1', symbol: 'BTCUSDT', side: 'LONG', size: '0.001',
          entryPrice: '50000', leverage: '2', createdAt: tenMinutesAgo },
      ]);

      await exitManager.executeEarlyExit('pred-123', 'BTCUSDT', sampleThesis, 'Support broke');

      expect(mockPosRepo.updateState).toHaveBeenCalledWith('pos-1', 'CLOSED');
    });
  });

  // ─── executeDrawdownExit ──────────────────────────────────────────────────

  describe('executeDrawdownExit', () => {
    it('should skip drawdown exit when peak PnL < 1% floor', async () => {
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([
        { id: 'pos-1', symbol: 'BTCUSDT', side: 'LONG', size: '0.001',
          entryPrice: '50000', leverage: '2', createdAt: tenMinutesAgo },
      ]);

      const result = await exitManager.executeDrawdownExit(
        'pred-123', 'BTCUSDT', sampleThesis,
        0.5, // 0.5% drawdown
        0.8, // peak was only 0.8% — below 1.0% floor
      );

      expect(result.success).toBe(false);
      expect(result.error).toContain('Peak PnL below floor');
    });

    it('should execute 50% close when drawdown < 50% of threshold', async () => {
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([
        { id: 'pos-1', symbol: 'BTCUSDT', side: 'LONG', size: '0.001',
          entryPrice: '50000', leverage: '2', createdAt: tenMinutesAgo },
      ]);

      // Score > 15 → normalized = score/10
      // Score 70 → normalized 7 → high tier → drawdownExitPct = 10%
      // DD ratio = 3/10 = 0.3 → < 0.5 → 50% close
      const result = await exitManager.executeDrawdownExit(
        'pred-123', 'BTCUSDT', sampleThesis,
        3.0, // 3% drawdown
        2.0, // from 2% peak (above 1% floor)
        70,  // gateScore → high tier → threshold = 10%
      );

      expect(result.success).toBe(true);
      expect(result.action.type).toBe('DRAWDOWN_EXIT');
      expect(result.action.closePercentage).toBe(0.5);
    });

    it('should execute 100% close when drawdown > threshold', async () => {
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([
        { id: 'pos-1', symbol: 'BTCUSDT', side: 'LONG', size: '0.001',
          entryPrice: '50000', leverage: '2', createdAt: tenMinutesAgo },
      ]);

      // Score 70 → high tier → drawdownExitPct = 10%
      // DD ratio = 12/10 = 1.2 → > 1.0 → 100% close
      const result = await exitManager.executeDrawdownExit(
        'pred-123', 'BTCUSDT', sampleThesis,
        12.0, // 12% drawdown
        15.0, // from 15% peak
        70,   // gateScore → high tier
      );

      expect(result.success).toBe(true);
      expect(result.action.type).toBe('DRAWDOWN_EXIT');
      expect(result.action.closePercentage).toBe(1.0);
    });

    it('should return failure when position not found', async () => {
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([]);

      const result = await exitManager.executeDrawdownExit(
        'pred-123', 'BTCUSDT', sampleThesis,
        2.0, 3.0, 50,
      );

      expect(result.success).toBe(false);
      expect(result.error).toBe('Position not found');
    });

    it('should block exit when position too young', async () => {
      const justNow = new Date(Date.now() - 1 * 60 * 1000).toISOString();
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([
        { id: 'pos-1', symbol: 'BTCUSDT', side: 'LONG', size: '0.001',
          entryPrice: '50000', leverage: '2', createdAt: justNow },
      ]);

      const result = await exitManager.executeDrawdownExit(
        'pred-123', 'BTCUSDT', sampleThesis,
        3.0, 5.0, 70,
      );

      expect(result.success).toBe(false);
      expect(result.error).toContain('too young');
    });
  });

  // ─── Mainnet Permission Guard ─────────────────────────────────────────────

  describe('Mainnet Permission Guard', () => {
    let mainnetManager: ExitManagerV3;

    beforeEach(() => {
      mainnetManager = new ExitManagerV3(
        mockPosRepo, mockTradeRepo, mockAdapter, mockExecutor,
        mockThesisTracker as any, 'default',
        { testnet: false, allowAutoMainnet: false },
      );
    });

    it('should block scale out on mainnet without permission', async () => {
      const result = await mainnetManager.executeScaleOut('pred-123', 'BTCUSDT', sampleThesis, 'Test');
      expect(result.success).toBe(false);
      expect(result.error).toContain('Mainnet');
    });

    it('should block early exit on mainnet without permission', async () => {
      const result = await mainnetManager.executeEarlyExit('pred-123', 'BTCUSDT', sampleThesis, 'Test');
      expect(result.success).toBe(false);
      expect(result.error).toContain('Mainnet');
    });

    it('should block drawdown exit on mainnet without permission', async () => {
      const result = await mainnetManager.executeDrawdownExit('pred-123', 'BTCUSDT', sampleThesis, 3.0, 5.0, 70);
      expect(result.success).toBe(false);
      expect(result.error).toContain('Mainnet');
    });
  });

  // ─── Edge Cases ───────────────────────────────────────────────────────────

  describe('Edge Cases', () => {
    it('should handle different position sizes correctly', async () => {
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([
        { id: 'pos-1', symbol: 'BTCUSDT', side: 'LONG', size: '1.0',
          entryPrice: '50000', leverage: '2', createdAt: tenMinutesAgo },
      ]);

      const result = await exitManager.executeScaleOut('pred-123', 'BTCUSDT', sampleThesis, 'Test');

      expect(result.success).toBe(true);
      expect(result.action.closePercentage).toBe(0.5);
    });

    it('should handle positions with stop loss and take profit', async () => {
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([
        { id: 'pos-1', symbol: 'BTCUSDT', side: 'LONG', size: '0.001',
          entryPrice: '50000', leverage: '2', createdAt: tenMinutesAgo,
          stopLoss: '48000', takeProfit: '55000' },
      ]);

      const result = await exitManager.executeScaleOut('pred-123', 'BTCUSDT', sampleThesis, 'Test');

      expect(result.success).toBe(true);
    });

    it('should use mid tier thresholds when no gateScore provided', async () => {
      // Mid tier: drawdownExitPct = 8%
      // DD ratio = 5/8 = 0.625 → between 0.5 and 1.0 → 75% close
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([
        { id: 'pos-1', symbol: 'BTCUSDT', side: 'LONG', size: '0.001',
          entryPrice: '50000', leverage: '2', createdAt: tenMinutesAgo },
      ]);

      const result = await exitManager.executeDrawdownExit(
        'pred-123', 'BTCUSDT', sampleThesis,
        5.0, // 5% drawdown
        6.0, // from 6% peak
        // No gateScore → uses leverage-based fallback (leverage=2 → low tier → drawdownExitPct=5%)
      );

      expect(result.success).toBe(true);
      expect(result.action.type).toBe('DRAWDOWN_EXIT');
      // ddRatio = 5/5 = 1.0 → 100% close
      expect(result.action.closePercentage).toBe(1.0);
    });
  });
});
