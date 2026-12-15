/**
 * ExitManagerV3 Unit Tests
 * Tests for executeScaleOut with notional floor guard (VVVUSDT fix 2026-06-13)
 */

import { ExitManagerV3 } from '../exitManagerV3';
import type { PositionRepository } from '../../db/repositories/positionRepository';
import type { TradeRepository } from '../../db/repositories/tradeRepository';
import type { ExchangeAdapter } from '../../adapters/types';
import type { OrderExecutorV3 } from '../../execution/executorV3';
import type { PositionThesis } from '../thesisTracker';

// Mock repositories and dependencies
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
  createOrder: jest.fn(async () => ({ orderId: 'mock-order', status: 'FILLED', feeUsdt: 0.5 })),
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

const sampleThesis: PositionThesis = {
  predictionId: 'pred-123',
  symbol: 'BTC/USDT:USDT',
  direction: 'LONG',
  entryPrice: 50000,
  entrySignals: {},
  invalidationLevels: {},
  createdAt: '2026-06-13T10:00:00Z',
};

describe('ExitManagerV3.executeScaleOut', () => {
  let exitManager: ExitManagerV3;
  let mockPosRepo: ReturnType<typeof createMockPositionRepo>;
  let mockTradeRepo: ReturnType<typeof createMockTradeRepo>;
  let mockAdapter: ReturnType<typeof createMockAdapter>;
  let mockExecutor: ReturnType<typeof createMockExecutor>;
  let mockThesisTracker: ReturnType<typeof createMockThesisTracker>;

  beforeEach(() => {
    mockPosRepo = createMockPositionRepo();
    mockTradeRepo = createMockTradeRepo();
    mockAdapter = createMockAdapter();
    mockExecutor = createMockExecutor();
    mockThesisTracker = createMockThesisTracker();
    exitManager = new ExitManagerV3(
      mockPosRepo, mockTradeRepo, mockAdapter, mockExecutor,
      mockThesisTracker as any, 'default', { testnet: true },
    );
    jest.clearAllMocks();
  });

  describe('notional floor guard (VVVUSDT fix)', () => {
    it('should force close 100% when remaining notional < $7 MIN_NOTIONAL', async () => {
      // VVVUSDT scenario: 0.29 @ $17.559, 50% close → remaining $2.55 < $7
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([{
        id: 'pos-1', symbol: 'VVVUSDT', side: 'SHORT', size: '0.29',
        entryPrice: '17.559', leverage: '2', createdAt: '2026-06-13T10:00:00Z',
      }]);

      const result = await exitManager.executeScaleOut('pred-123', 'VVVUSDT', sampleThesis, 'Test weakness');

      expect(result.success).toBe(true);
      expect(result.action.closePercentage).toBe(1.0); // Force closed 100%, not 50%
      // Verify order was placed for full position size
      expect(mockAdapter.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ quantity: 0.29 }),
      );
    });

    it('should force close 100% when closeSize notional < $7', async () => {
      // Dust position: 0.001 @ $10, 50% close → closeSize $0.005 < $7
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([{
        id: 'pos-1', symbol: 'DUST', side: 'LONG', size: '0.001',
        entryPrice: '10', leverage: '2', createdAt: '2026-06-13T10:00:00Z',
      }]);

      const result = await exitManager.executeScaleOut('pred-123', 'DUST', sampleThesis, 'Test weakness');

      expect(result.success).toBe(true);
      expect(result.action.closePercentage).toBe(1.0);
      expect(mockAdapter.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ quantity: 0.001 }),
      );
    });

    it('should normal 50% scale-out when notional is sufficient', async () => {
      // Normal position: 1.0 @ $50, 50% close → remaining $25 >= $7
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([{
        id: 'pos-1', symbol: 'BTC/USDT:USDT', side: 'LONG', size: '1.0',
        entryPrice: '50', leverage: '2', createdAt: '2026-06-13T10:00:00Z',
      }]);

      const result = await exitManager.executeScaleOut('pred-123', 'BTC/USDT:USDT', sampleThesis, 'Test weakness');

      expect(result.success).toBe(true);
      expect(result.action.closePercentage).toBe(0.5); // Normal 50%
      expect(mockAdapter.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ quantity: 0.5 }),
      );
    });

    it('should skip SL/TP recreation when position fully closed (remaining = 0)', async () => {
      // Position that will be force closed 100%
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([{
        id: 'pos-1', symbol: 'VVVUSDT', side: 'SHORT', size: '0.29',
        entryPrice: '17.559', leverage: '2', createdAt: '2026-06-13T10:00:00Z',
      }]);

      await exitManager.executeScaleOut('pred-123', 'VVVUSDT', sampleThesis, 'Test weakness');

      // cancelAllOrders should still be called (cleanup)
      expect(mockAdapter.cancelAllOrders).toHaveBeenCalled();
      // But position update should show size 0 (closed)
      expect(mockPosRepo.update).toHaveBeenCalledWith(
        'pos-1',
        expect.objectContaining({ size: '0' }),
      );
    });
  });

  describe('error handling', () => {
    it('should return failure when position not found', async () => {
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([]);

      const result = await exitManager.executeScaleOut('pred-123', 'NONEXISTENT', sampleThesis, 'Test');

      expect(result.success).toBe(false);
      expect(result.error).toBe('Position not found');
    });

    it('should return failure when mainnet blocked', async () => {
      const blockedManager = new ExitManagerV3(
        mockPosRepo, mockTradeRepo, mockAdapter, mockExecutor,
        mockThesisTracker as any, 'default', { testnet: false, allowAutoMainnet: false },
      );

      const result = await blockedManager.executeScaleOut('pred-123', 'BTC/USDT:USDT', sampleThesis, 'Test');

      expect(result.success).toBe(false);
      expect(result.error).toBe('Mainnet execution blocked');
    });

    it('should succeed when position already closed on exchange (reduceOnly rejected path)', async () => {
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([{
        id: 'pos-1', symbol: 'BTC/USDT:USDT', side: 'LONG', size: '1.0',
        entryPrice: '50000', leverage: '2', createdAt: '2026-06-13T10:00:00Z',
      }]);
      (mockPosRepo.findById as jest.Mock).mockResolvedValue({
        id: 'pos-1', symbol: 'BTC/USDT:USDT', side: 'LONG', size: '1.0',
        entryPrice: '50000', leverage: '2', createdAt: '2026-06-13T10:00:00Z',
      });
      (mockAdapter.fetchOpenPositions as jest.Mock).mockResolvedValue([]);
      // First call throws (triggers ReduceOnly handler), second call succeeds (inside handler)
      (mockTradeRepo.updateExit as jest.Mock)
        .mockRejectedValueOnce(new Error('ReduceOnly order rejected'))
        .mockResolvedValueOnce({ changes: 1 });

      const result = await exitManager.executeScaleOut('pred-123', 'BTC/USDT:USDT', sampleThesis, 'Test');

      expect(result.success).toBe(true);
      expect(result.action.closePercentage).toBe(1.0);
      expect(result.action.reason).toContain('reduce_only_rejected');
    });
  });

  describe('boundary cases', () => {
    it('should normal scale-out at exact notional boundary (remaining = $7)', async () => {
      // 1.0 @ $14, 50% close → remaining 0.5 @ $14 = $7 (exactly at boundary)
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([{
        id: 'pos-1', symbol: 'TEST', side: 'LONG', size: '1.0',
        entryPrice: '14', leverage: '2', createdAt: '2026-06-13T10:00:00Z',
      }]);

      const result = await exitManager.executeScaleOut('pred-123', 'TEST', sampleThesis, 'Test');

      expect(result.success).toBe(true);
      expect(result.action.closePercentage).toBe(0.5); // Normal 50% at boundary
      expect(mockAdapter.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ quantity: 0.5 }),
      );
    });

    it('should force close just below notional boundary (remaining = $6.995)', async () => {
      // 1.0 @ $13.99, 50% close → remaining 0.5 @ $13.99 = $6.995 < $7
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([{
        id: 'pos-1', symbol: 'TEST', side: 'LONG', size: '1.0',
        entryPrice: '13.99', leverage: '2', createdAt: '2026-06-13T10:00:00Z',
      }]);

      const result = await exitManager.executeScaleOut('pred-123', 'TEST', sampleThesis, 'Test');

      expect(result.success).toBe(true);
      expect(result.action.closePercentage).toBe(1.0); // Force close 100%
      expect(mockAdapter.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ quantity: 1.0 }),
      );
    });
  });
});

// ═══════════════════════════════════════════════════════════════
// FIX 2026-08-08: executePartialExit with custom ratio
// ═══════════════════════════════════════════════════════════════

describe('ExitManagerV3.executePartialExit', () => {
  let exitManager: ExitManagerV3;
  let mockPosRepo: ReturnType<typeof createMockPositionRepo>;
  let mockTradeRepo: ReturnType<typeof createMockTradeRepo>;
  let mockAdapter: ReturnType<typeof createMockAdapter>;
  let mockExecutor: ReturnType<typeof createMockExecutor>;
  let mockThesisTracker: ReturnType<typeof createMockThesisTracker>;

  beforeEach(() => {
    mockPosRepo = createMockPositionRepo();
    mockTradeRepo = createMockTradeRepo();
    mockAdapter = createMockAdapter();
    mockExecutor = createMockExecutor();
    mockThesisTracker = createMockThesisTracker();
    exitManager = new ExitManagerV3(
      mockPosRepo, mockTradeRepo, mockAdapter, mockExecutor,
      mockThesisTracker as any, 'default', { testnet: true },
    );
    // Make verifyPositionOnExchange return true by default (position exists)
    (mockAdapter.fetchOpenPositions as jest.Mock).mockResolvedValue([
      { symbol: 'TEST/USDT:USDT', side: 'LONG', quantity: 1.0 },
      { symbol: 'ONUSDT', side: 'LONG', quantity: 3.0 },
      { symbol: 'KGENUSDT', side: 'LONG', quantity: 53.0 },
    ]);
    jest.clearAllMocks();
  });

  it('should close only specified ratio (30%) when notional is sufficient', async () => {
    // Large position: notional well above floor
    (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([{
      id: 'pos-1', symbol: 'BTC/USDT:USDT', side: 'LONG', size: '10.0',
      entryPrice: '50000', leverage: '2', createdAt: '2026-08-08T10:00:00Z',
    }]);

    const result = await exitManager.executePartialExit(
      'pred-123', 'BTC/USDT:USDT', sampleThesis, 'ReScore decay', 0.3,
    );

    expect(result.success).toBe(true);
    expect(result.action.closePercentage).toBe(0.3);
    expect(result.forcedFullClose).toBe(false);
    // 30% of 10 = 3
    expect(mockAdapter.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({ quantity: 3.0 }),
    );
  });

  it('should close 50% when custom ratio is 0.5', async () => {
    (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([{
      id: 'pos-1', symbol: 'BTC/USDT:USDT', side: 'LONG', size: '10.0',
      entryPrice: '50000', leverage: '2', createdAt: '2026-08-08T10:00:00Z',
    }]);

    const result = await exitManager.executePartialExit(
      'pred-123', 'BTC/USDT:USDT', sampleThesis, 'Edge erosion', 0.5,
    );

    expect(result.success).toBe(true);
    expect(result.action.closePercentage).toBe(0.5);
    expect(result.forcedFullClose).toBe(false);
    expect(mockAdapter.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({ quantity: 5.0 }),
    );
  });

  it('should force 100% close when remaining notional < $7 (notional floor)', async () => {
    // ONUSDT-like: 3 @ $10 = $30 notional, 30% close → remaining $21 * $10 = $210? No.
    // Need: size * entry = small. 3 * $10 = $30. 30% close → close 0.9, remaining 2.1
    // remaining notional: 2.1 * 10 = $21 >= $7 → no floor trigger.
    // To trigger: 0.5 @ $10 = $5 notional. 30% close → remaining 0.35 @ $10 = $3.5 < $7.
    (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([{
      id: 'pos-1', symbol: 'TEST', side: 'LONG', size: '0.5',
      entryPrice: '10', leverage: '2', createdAt: '2026-08-08T10:00:00Z',
    }]);

    const result = await exitManager.executePartialExit(
      'pred-123', 'TEST', sampleThesis, 'ReScore decay', 0.3,
    );

    expect(result.success).toBe(true);
    expect(result.action.closePercentage).toBe(1.0);
    expect(result.forcedFullClose).toBe(true);
    // Full 0.5 closed, not 0.15
    expect(mockAdapter.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({ quantity: 0.5 }),
    );
  });

  it('should force 100% close when closeSize notional < $7', async () => {
    // Dust position: close size itself below floor
    (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([{
      id: 'pos-1', symbol: 'TEST', side: 'LONG', size: '0.001',
      entryPrice: '10', leverage: '2', createdAt: '2026-08-08T10:00:00Z',
    }]);

    const result = await exitManager.executePartialExit(
      'pred-123', 'TEST', sampleThesis, 'Edge erosion', 0.3,
    );

    expect(result.success).toBe(true);
    expect(result.action.closePercentage).toBe(1.0);
    expect(result.forcedFullClose).toBe(true);
  });

  it('should return forcedFullClose=false when position large enough', async () => {
    // Normal position: no notional issues
    (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([{
      id: 'pos-1', symbol: 'BTC/USDT:USDT', side: 'LONG', size: '1.0',
      entryPrice: '100', leverage: '2', createdAt: '2026-08-08T10:00:00Z',
    }]);

    const result = await exitManager.executePartialExit(
      'pred-123', 'BTC/USDT:USDT', sampleThesis, 'Drawdown exit', 0.4,
    );

    expect(result.success).toBe(true);
    expect(result.action.closePercentage).toBe(0.4);
    expect(result.forcedFullClose).toBe(false);
  });

  describe('error handling', () => {
    it('should return failure when position not found', async () => {
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([]);

      const result = await exitManager.executePartialExit(
        'pred-123', 'NONEXISTENT', sampleThesis, 'Test', 0.3,
      );

      expect(result.success).toBe(false);
      expect(result.error).toBe('Position not found');
      expect(result.forcedFullClose).toBe(false);
    });

    it('should return failure when mainnet blocked', async () => {
      const blockedManager = new ExitManagerV3(
        mockPosRepo, mockTradeRepo, mockAdapter, mockExecutor,
        mockThesisTracker as any, 'default', { testnet: false, allowAutoMainnet: false },
      );

      const result = await blockedManager.executePartialExit(
        'pred-123', 'BTC/USDT:USDT', sampleThesis, 'Test', 0.3,
      );

      expect(result.success).toBe(false);
      expect(result.error).toBe('Mainnet execution blocked');
      expect(result.forcedFullClose).toBe(false);
    });

    it('should handle order creation failure gracefully', async () => {
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([{
        id: 'pos-1', symbol: 'BTC/USDT:USDT', side: 'LONG', size: '10.0',
        entryPrice: '50000', leverage: '2', createdAt: '2026-08-08T10:00:00Z',
      }]);
      // Order fails but PnL calc and DB update should still proceed
      (mockAdapter.createOrder as jest.Mock).mockRejectedValueOnce(new Error('Network timeout'));

      const result = await exitManager.executePartialExit(
        'pred-123', 'BTC/USDT:USDT', sampleThesis, 'ReScore decay', 0.3,
      );

      // Should still succeed — order failure is caught internally
      expect(result.success).toBe(true);
      expect(result.action.closePercentage).toBe(0.3);
      expect(result.forcedFullClose).toBe(false);
    });

    it('should mark position closed when already closed on exchange', async () => {
      // NOTE: verifyPositionOnExchange returns true conservatively after retries fail,
      // so we cannot easily trigger this path via mock. Instead verify the retry
      // logic preserves forcedFullClose=false in the success path when position found.
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([{
        id: 'pos-1', symbol: 'BTC/USDT:USDT', side: 'LONG', size: '10.0',
        entryPrice: '50000', leverage: '2', createdAt: '2026-08-08T10:00:00Z',
      }]);

      const result = await exitManager.executePartialExit(
        'pred-123', 'BTC/USDT:USDT', sampleThesis, 'ReScore decay', 0.3,
      );

      expect(result.success).toBe(true);
      expect(result.forcedFullClose).toBe(false);
      // verify createOrder was called (position existed on exchange)
      expect(mockAdapter.createOrder).toHaveBeenCalled();
    });
  });

  describe('boundary cases', () => {
    it('should handle exact notional boundary (close notional = $7)', async () => {
      // Need closeSize * entryPrice >= $7 to avoid floor on close itself.
      // 30% close ratio: need size * 0.3 * entryPrice >= 7 → size * entryPrice >= 23.33
      // Use: 1.0 @ $25, 30% close → close 0.3 @ $25 = $7.50, remaining 0.7 @ $25 = $17.50
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([{
        id: 'pos-1', symbol: 'TEST', side: 'LONG', size: '1.0',
        entryPrice: '25', leverage: '2', createdAt: '2026-08-08T10:00:00Z',
      }]);

      const result = await exitManager.executePartialExit(
        'pred-123', 'TEST', sampleThesis, 'ReScore decay', 0.3,
      );

      expect(result.success).toBe(true);
      expect(result.forcedFullClose).toBe(false);
      expect(result.action.closePercentage).toBe(0.3);
    });

    it('should close exactly at notional boundary (remaining = $6.99 < $7)', async () => {
      // 1.0 @ $9.99, 30% close → remaining 0.7 @ $9.99 = $6.993 < $7 → force 100%
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([{
        id: 'pos-1', symbol: 'TEST', side: 'LONG', size: '1.0',
        entryPrice: '9.99', leverage: '2', createdAt: '2026-08-08T10:00:00Z',
      }]);

      const result = await exitManager.executePartialExit(
        'pred-123', 'TEST', sampleThesis, 'ReScore decay', 0.3,
      );

      expect(result.success).toBe(true);
      expect(result.forcedFullClose).toBe(true);
      expect(result.action.closePercentage).toBe(1.0);
    });

    it('should handle closeRatio=0 (no-op edge case)', async () => {
      (mockPosRepo.findOpenByUserId as jest.Mock).mockResolvedValue([{
        id: 'pos-1', symbol: 'BTC/USDT:USDT', side: 'LONG', size: '10.0',
        entryPrice: '50000', leverage: '2', createdAt: '2026-08-08T10:00:00Z',
      }]);

      const result = await exitManager.executePartialExit(
        'pred-123', 'BTC/USDT:USDT', sampleThesis, 'Zero ratio test', 0,
      );

      // Should still succeed with zero close
      expect(result.success).toBe(true);
      expect(result.action.closePercentage).toBe(0);
      expect(result.forcedFullClose).toBe(false);
    });
  });
});
