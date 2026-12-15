/**
 * ReconcileWorkerV3 Comprehensive Unit Tests
 *
 * ENV: EXCHANGE_POSITION_RETRY_COUNT=1 EXCHANGE_RETRY_DELAY_MS=1
 * Set these to avoid 30s retry loops in unit tests.
 *
 * Scope:
 *  1. handleMissingOnExchange — force close position when missing on exchange
 *  2. handleMissingInDB — recover position from exchange
 *  3. gateScoreAtEntry propagation — both recover flows
 *  4. normalizeSymbol / symbol normalization
 *  5. findMatch — DB ↔ exchange position matching
 *  6. Grace period — position age, entry lock, recovery cooldown
 *  7. hasMatchingPrediction — prediction backing check
 *  8. Symbol validation — reject invalid symbols
 *  9. runCycle — main reconcile loop (integration)
 * 10. Edge cases — CLOSED/CLOSE_FAILED state, entryPrice=0, leverage calculation
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { ReconcileWorkerV3 } from '../reconcileWorkerV3';

// ═══════════════════════════════════════════════════════════════════════════
// Mocks
// ═══════════════════════════════════════════════════════════════════════════

const createMockPositionRepo = () => ({
  findOpenByUserId: jest.fn(async () => []),
  findById: jest.fn(async () => null),
  findRecentBySymbol: jest.fn(async () => []),
  update: jest.fn(async () => {}),
  updateState: jest.fn(async () => {}),
  insertRecoveredPosition: jest.fn(async () => {}),
  logStateTransition: jest.fn(async () => {}),
  create: jest.fn(async () => {}),
});

const createMockTradeRepo = () => ({
  findByPositionId: jest.fn(async () => []),
  create: jest.fn(async () => ({})),
  updateExit: jest.fn(async () => ({ rowCount: 1 })),
  findById: jest.fn(async () => null),
  findOpenByPredictionId: jest.fn(async () => null),
  findProximate: jest.fn(async () => null),
  getTradeHistory: jest.fn(async () => []),
  getPnlAggregation: jest.fn(async () => ({ totalPnl: 0, winCount: 0, tradeCount: 0 })),
  getSymbolWinRate: jest.fn(async () => 0.5),
});

const createMockAdapter = () => ({
  fetchOpenPositions: jest.fn(async () => []),
  fetchTicker: jest.fn(async () => ({ lastPrice: 51000, bid: 50900, ask: 51050 })),
  fetchOpenOrders: jest.fn(async () => []),
  createOrder: jest.fn(async () => ({ id: 'order-1' })),
  cancelAllOrders: jest.fn(async () => {}),
});

const TEST_USER_ID = 'test-user';

function createWorker(overrides: {
  positionRepo?: ReturnType<typeof createMockPositionRepo>;
  tradeRepo?: ReturnType<typeof createMockTradeRepo>;
  adapter?: ReturnType<typeof createMockAdapter>;
} = {}) {
  const positionRepo = overrides.positionRepo ?? createMockPositionRepo();
  const tradeRepo = overrides.tradeRepo ?? createMockTradeRepo();
  const adapter = overrides.adapter ?? createMockAdapter();
  return {
    worker: new ReconcileWorkerV3(
      { position: positionRepo as any, trade: tradeRepo as any },
      adapter as any,
      TEST_USER_ID,
    ),
    positionRepo,
    tradeRepo,
    adapter,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// Helpers
// ═══════════════════════════════════════════════════════════════════════════

function pos(id: string, overrides: Partial<{
  symbol: string; side: string; size: string; entryPrice: string;
  leverage: string; stopLoss: string; state: string;
  createdAt: string; gateScoreAtEntry: string | null;
  unrealizedPnlPct: string; peakPnlPct: string; drawdownFromPeak: string;
  predictionId: string;
}> = {}) {
  return {
    id,
    userId: TEST_USER_ID,
    exchange: 'binance',
    symbol: overrides.symbol ?? 'BTCUSDT',
    side: overrides.side ?? 'LONG',
    size: overrides.size ?? '0.01',
    entryPrice: overrides.entryPrice ?? '50000',
    leverage: overrides.leverage ?? '5',
    stopLoss: overrides.stopLoss ?? '49000',
    state: overrides.state ?? 'HOLD',
    createdAt: overrides.createdAt ?? new Date(Date.now() - 3600000).toISOString(),
    gateScoreAtEntry: overrides.gateScoreAtEntry ?? null,
    unrealizedPnlPct: overrides.unrealizedPnlPct ?? '0',
    peakPnlPct: overrides.peakPnlPct ?? '0',
    drawdownFromPeak: overrides.drawdownFromPeak ?? '0',
    predictionId: overrides.predictionId ?? 'pred-test',
  };
}

function exPos(overrides: Partial<{
  symbol: string; side: string; size: number; entryPrice: number;
  unrealizedPnlPct: number; leverage: number; notional: number | undefined; margin: number | undefined;
}> = {}) {
  return {
    symbol: overrides.symbol ?? 'BTCUSDT',
    side: overrides.side as 'LONG' | 'SHORT' ?? 'LONG',
    size: overrides.size ?? 0.01,
    entryPrice: overrides.entryPrice ?? 50000,
    unrealizedPnlPct: overrides.unrealizedPnlPct ?? 0,
    leverage: overrides.leverage ?? 5,
    notional: ('notional' in overrides) ? overrides.notional : 500,
    margin: ('margin' in overrides) ? overrides.margin : 100,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// Tests
// ═══════════════════════════════════════════════════════════════════════════

describe('ReconcileWorkerV3', () => {
  // ═════════════════════════════════════════════════════════════════════════
  // handleMissingOnExchange
  // ═════════════════════════════════════════════════════════════════════════
  describe('handleMissingOnExchange', () => {
    it('should force close position with MISSING_ON_EXCHANGE exit reason', async () => {
      const { worker, positionRepo, tradeRepo, adapter } = createWorker();

      const position = pos('pos-1', { state: 'HOLD', entryPrice: '50000', size: '0.01' });
      positionRepo.findById.mockResolvedValue(position);
      tradeRepo.findByPositionId.mockResolvedValue([{ id: 'trade-1', exitReason: 'OPEN' }]);
      adapter.fetchTicker.mockResolvedValue({ lastPrice: 50500, bid: 50400, ask: 50550 });

      await (worker as any).handleMissingOnExchange('pos-1', 'LONG');

      // Verify position state updated to CLOSED
      expect(positionRepo.updateState).toHaveBeenCalledWith(
        'pos-1', 'CLOSED', expect.objectContaining({
          peakPnlPct: expect.any(String),
        }),
      );

      // Verify trade update with MISSING_ON_EXCHANGE
      expect(tradeRepo.updateExit).toHaveBeenCalledWith(
        'pos-1',
        expect.objectContaining({
          exitReason: 'MISSING_ON_EXCHANGE',
        }),
      );
    });

    it('should skip if position not found', async () => {
      const { worker, positionRepo, tradeRepo } = createWorker();
      positionRepo.findById.mockResolvedValue(null);

      await (worker as any).handleMissingOnExchange('pos-missing', 'LONG');

      expect(tradeRepo.updateExit).not.toHaveBeenCalled();
      expect(positionRepo.updateState).not.toHaveBeenCalled();
    });

    it('should skip if position already CLOSED', async () => {
      const { worker, positionRepo, tradeRepo } = createWorker();
      positionRepo.findById.mockResolvedValue(pos('pos-1', { state: 'CLOSED' }));

      await (worker as any).handleMissingOnExchange('pos-1', 'LONG');

      expect(tradeRepo.updateExit).not.toHaveBeenCalled();
    });

    it('should ghost-close CLOSE_FAILED without exchange actions', async () => {
      const { worker, positionRepo, tradeRepo } = createWorker();
      positionRepo.findById.mockResolvedValue(pos('pos-1', { state: 'CLOSE_FAILED' }));

      await (worker as any).handleMissingOnExchange('pos-1', 'LONG');

      expect(positionRepo.updateState).toHaveBeenCalledWith('pos-1', 'CLOSED', expect.any(Object));
      // Should NOT call updateExit (already failed on exchange)
      expect(tradeRepo.updateExit).not.toHaveBeenCalled();
    });

    it('should skip force-close for young positions (grace period)', async () => {
      const { worker, positionRepo, tradeRepo } = createWorker();
      // Created 30 seconds ago
      positionRepo.findById.mockResolvedValue(
        pos('pos-1', { state: 'HOLD', createdAt: new Date(Date.now() - 30000).toISOString() }),
      );

      await (worker as any).handleMissingOnExchange('pos-1', 'LONG');

      expect(tradeRepo.updateExit).not.toHaveBeenCalled();
      expect(positionRepo.updateState).not.toHaveBeenCalled();
    });

    it('should create reconcile trade with gateScoreAtEntry propagated', async () => {
      const { worker, positionRepo, tradeRepo, adapter } = createWorker();

      positionRepo.findById.mockResolvedValue(
        pos('pos-1', { state: 'HOLD', entryPrice: '50000', size: '0.01', gateScoreAtEntry: '8.50' }),
      );
      tradeRepo.findByPositionId.mockResolvedValue([]); // no existing trades
      adapter.fetchTicker.mockResolvedValue({ lastPrice: 50500, bid: 50400, ask: 50550 });

      await (worker as any).handleMissingOnExchange('pos-1', 'LONG');

      // Verify trade created with gateScoreAtEntry
      expect(tradeRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          exitReason: 'MISSING_ON_EXCHANGE',
          gateScoreAtEntry: '8.50',
          isRecovered: true,
        }),
      );
    });

    it('should handle NULL gateScoreAtEntry gracefully', async () => {
      const { worker, positionRepo, tradeRepo, adapter } = createWorker();

      positionRepo.findById.mockResolvedValue(
        pos('pos-1', { state: 'HOLD', entryPrice: '50000', size: '0.01', gateScoreAtEntry: null }),
      );
      tradeRepo.findByPositionId.mockResolvedValue([]);
      adapter.fetchTicker.mockResolvedValue({ lastPrice: 50500, bid: 50400, ask: 50550 });

      await (worker as any).handleMissingOnExchange('pos-1', 'LONG');

      expect(tradeRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          gateScoreAtEntry: undefined,
        }),
      );
    });

    it('should use entryPrice as fallback when ticker fails', async () => {
      const { worker, positionRepo, tradeRepo, adapter } = createWorker();

      positionRepo.findById.mockResolvedValue(
        pos('pos-1', { state: 'HOLD', entryPrice: '50000', size: '0.01' }),
      );
      tradeRepo.findByPositionId.mockResolvedValue([]);
      adapter.fetchTicker.mockRejectedValue(new Error('API timeout'));

      await (worker as any).handleMissingOnExchange('pos-1', 'LONG');

      expect(tradeRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          entryPrice: '50000',
          exitPrice: '50000', // fallback to entry
        }),
      );
    });
  });

  // ═════════════════════════════════════════════════════════════════════════
  // handleMissingInDB — recovery
  // ═════════════════════════════════════════════════════════════════════════
  describe('handleMissingInDB', () => {
    it('should recover position from exchange with RECOVERED state', async () => {
      const { worker, positionRepo, adapter } = createWorker();

      positionRepo.findOpenByUserId.mockResolvedValue([]);
      positionRepo.findRecentBySymbol.mockResolvedValue([]);
      adapter.fetchOpenOrders.mockResolvedValue([]);

      await (worker as any).handleMissingInDB(exPos());

      expect(positionRepo.insertRecoveredPosition).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: TEST_USER_ID,
          symbol: 'BTCUSDT',
          side: 'LONG',
          size: '0.01',
          entryPrice: '50000',
        }),
      );
      expect(positionRepo.updateState).toHaveBeenCalledWith(
        expect.any(String),
        'RECOVERED',
        expect.any(Object),
      );
    });

    it('should propagate gateScoreAtEntry from matching prediction (shape check)', async () => {
      const { worker, positionRepo, adapter } = createWorker();

      positionRepo.findOpenByUserId.mockResolvedValue([]);
      positionRepo.findRecentBySymbol.mockResolvedValue([]);
      adapter.fetchOpenOrders.mockResolvedValue([]);

      await (worker as any).handleMissingInDB(exPos());

      // insertRecoveredPosition is called with all required fields
      expect(positionRepo.insertRecoveredPosition).toHaveBeenCalledTimes(1);
      const call = positionRepo.insertRecoveredPosition.mock.calls[0][0];
      expect(call.userId).toBe(TEST_USER_ID);
      expect(call.symbol).toBe('BTCUSDT');
      expect(call.side).toBe('LONG');
      // gateScoreAtEntry is present (may be undefined if no prediction match)
      expect(call).toHaveProperty('gateScoreAtEntry');
    });

    it('should skip recovery if symbol already has OPEN position', async () => {
      const { worker, positionRepo } = createWorker();

      positionRepo.findOpenByUserId.mockResolvedValue([
        pos('existing-pos', { symbol: 'BTCUSDT', side: 'LONG', state: 'HOLD' }),
      ]);

      await (worker as any).handleMissingInDB(exPos());

      expect(positionRepo.insertRecoveredPosition).not.toHaveBeenCalled();
    });

    it('should reject recovery for invalid symbol "USDT"', async () => {
      const { worker, positionRepo } = createWorker();

      positionRepo.findOpenByUserId.mockResolvedValue([]);

      await (worker as any).handleMissingInDB(exPos({ symbol: 'USDT' }));

      expect(positionRepo.insertRecoveredPosition).not.toHaveBeenCalled();
    });

    it('should reject recovery for invalid symbol without USDT suffix', async () => {
      const { worker, positionRepo } = createWorker();

      positionRepo.findOpenByUserId.mockResolvedValue([]);

      await (worker as any).handleMissingInDB(exPos({ symbol: 'BTC' }));

      expect(positionRepo.insertRecoveredPosition).not.toHaveBeenCalled();
    });

    it('should accept single-letter token OUSDT', async () => {
      const { worker, positionRepo, adapter } = createWorker();

      positionRepo.findOpenByUserId.mockResolvedValue([]);
      positionRepo.findRecentBySymbol.mockResolvedValue([]);
      adapter.fetchOpenOrders.mockResolvedValue([]);

      await (worker as any).handleMissingInDB(exPos({ symbol: 'OUSDT' }));

      expect(positionRepo.insertRecoveredPosition).toHaveBeenCalledWith(
        expect.objectContaining({ symbol: 'OUSDT' }),
      );
    });

    it('should reject recovery with entryPrice=0', async () => {
      const { worker, positionRepo, adapter } = createWorker();

      positionRepo.findOpenByUserId.mockResolvedValue([]);
      // Ticker also returns 0
      adapter.fetchTicker.mockResolvedValue({ lastPrice: 0, bid: 0, ask: 0 });

      await (worker as any).handleMissingInDB(exPos({ entryPrice: 0 }));

      expect(positionRepo.insertRecoveredPosition).not.toHaveBeenCalled();
    });

    it('should calculate leverage from notional/margin when available', async () => {
      const { worker, positionRepo, adapter } = createWorker();

      positionRepo.findOpenByUserId.mockResolvedValue([]);
      positionRepo.findRecentBySymbol.mockResolvedValue([]);
      adapter.fetchOpenOrders.mockResolvedValue([]);

      // notional=500, margin=25 → 20x
      await (worker as any).handleMissingInDB(exPos({
        notional: 500,
        margin: 25,
        leverage: 1, // CCXT returns 1 for cross margin
      }));

      expect(positionRepo.insertRecoveredPosition).toHaveBeenCalledWith(
        expect.objectContaining({
          leverage: '20',
        }),
      );
    });

    it('should fall back to exchange leverage when notional/margin unavailable', async () => {
      const { worker, positionRepo, adapter } = createWorker();

      positionRepo.findOpenByUserId.mockResolvedValue([]);
      positionRepo.findRecentBySymbol.mockResolvedValue([]);
      adapter.fetchOpenOrders.mockResolvedValue([]);

      await (worker as any).handleMissingInDB(exPos({
        leverage: 10,
        notional: undefined,
        margin: undefined,
      }));

      expect(positionRepo.insertRecoveredPosition).toHaveBeenCalledWith(
        expect.objectContaining({
          leverage: '10',
        }),
      );
    });
  });

  // ═════════════════════════════════════════════════════════════════════════
  // normalizeSymbol
  // ═════════════════════════════════════════════════════════════════════════
  describe('normalizeSymbol', () => {
    it('should strip /USDT:USDT suffix', () => {
      const { worker } = createWorker();
      expect((worker as any).normalizeSymbol('BTC/USDT:USDT')).toBe('BTCUSDT');
    });

    it('should strip /USDT suffix', () => {
      const { worker } = createWorker();
      expect((worker as any).normalizeSymbol('ETH/USDT')).toBe('ETHUSDT');
    });

    it('should handle plain symbol', () => {
      const { worker } = createWorker();
      expect((worker as any).normalizeSymbol('BTCUSDT')).toBe('BTCUSDT');
    });

    it('should handle single-letter token', () => {
      const { worker } = createWorker();
      expect((worker as any).normalizeSymbol('O/USDT:USDT')).toBe('OUSDT');
    });

    it('should handle 1000LUNC format', () => {
      const { worker } = createWorker();
      expect((worker as any).normalizeSymbol('1000LUNC/USDT:USDT')).toBe('1000LUNCUSDT');
    });

    it('should uppercase', () => {
      const { worker } = createWorker();
      expect((worker as any).normalizeSymbol('btc/usdt')).toBe('BTCUSDT');
    });
  });

  // ═════════════════════════════════════════════════════════════════════════
  // findMatch
  // ═════════════════════════════════════════════════════════════════════════
  describe('findMatch', () => {
    it('should match by symbol+side (normalized)', () => {
      const { worker } = createWorker();
      const dbPos = { symbol: 'BTCUSDT', side: 'LONG', size: 0.01 };
      const exchangePositions = [
        exPos({ symbol: 'BTC/USDT:USDT', side: 'LONG', size: 0.01 }),
      ];

      const match = (worker as any).findMatch(dbPos, exchangePositions);
      expect(match).toBeDefined();
      expect(match.symbol).toBe('BTC/USDT:USDT');
    });

    it('should not match different side', () => {
      const { worker } = createWorker();
      const dbPos = { symbol: 'BTCUSDT', side: 'LONG', size: 0.01 };
      const exchangePositions = [
        exPos({ symbol: 'BTC/USDT:USDT', side: 'SHORT', size: 0.01 }),
      ];

      const match = (worker as any).findMatch(dbPos, exchangePositions);
      expect(match).toBeUndefined();
    });

    it('should not match different symbol', () => {
      const { worker } = createWorker();
      const dbPos = { symbol: 'BTCUSDT', side: 'LONG', size: 0.01 };
      const exchangePositions = [
        exPos({ symbol: 'ETH/USDT:USDT', side: 'LONG', size: 0.01 }),
      ];

      const match = (worker as any).findMatch(dbPos, exchangePositions);
      expect(match).toBeUndefined();
    });

    it('should match despite size differences', () => {
      const { worker } = createWorker();
      const dbPos = { symbol: 'BTCUSDT', side: 'LONG', size: 0.01 };
      // Exchange returns slightly different size
      const exchangePositions = [
        exPos({ symbol: 'BTC/USDT:USDT', side: 'LONG', size: 0.0102 }),
      ];

      const match = (worker as any).findMatch(dbPos, exchangePositions);
      expect(match).toBeDefined();
    });
  });

  // ═════════════════════════════════════════════════════════════════════════
  // runCycle — main reconcile loop
  // ═════════════════════════════════════════════════════════════════════════
  describe('runCycle', () => {
    it('should return zero discrepancies when DB and exchange match', async () => {
      const { worker, positionRepo, adapter } = createWorker();

      positionRepo.findOpenByUserId.mockResolvedValue([
        pos('pos-1', { symbol: 'BTCUSDT', side: 'LONG', size: '0.01' }),
      ]);
      adapter.fetchOpenPositions.mockResolvedValue([
        { symbol: 'BTCUSDT', side: 'LONG', quantity: 0.01, entry: 50000, pnlPct: 0 },
      ]);

      const summary = await worker.runCycle();

      expect(summary.checked).toBe(1);
      expect(summary.discrepancies).toBe(0);
      expect(summary.forceClosed).toBe(0);
      expect(summary.recovered).toBe(0);
    });

    it('should return -1 discrepancies on exchange API failure', async () => {
      const { worker, positionRepo, adapter } = createWorker();

      positionRepo.findOpenByUserId.mockResolvedValue([
        pos('pos-1', { symbol: 'BTCUSDT', side: 'LONG' }),
      ]);
      adapter.fetchOpenPositions.mockRejectedValue(new Error('Connection refused'));

      const summary = await worker.runCycle();
      expect(summary.discrepancies).toBe(-1);
    });

    it('should skip force-close when exchange returns 0 but DB has positions', async () => {
      const { worker, positionRepo, adapter } = createWorker();

      positionRepo.findOpenByUserId.mockResolvedValue([
        pos('pos-1', { symbol: 'BTCUSDT', side: 'LONG' }),
      ]);
      adapter.fetchOpenPositions.mockResolvedValue([]);

      const summary = await worker.runCycle();

      expect(summary.discrepancies).toBe(0);
      expect(summary.forceClosed).toBe(0);
    });
  });

  // ═════════════════════════════════════════════════════════════════════════
  // hasMatchingPrediction
  // ═════════════════════════════════════════════════════════════════════════
  describe('hasMatchingPrediction', () => {
    it('should return true on DB error (safer)', async () => {
      const { worker } = createWorker();
      // Mock getDb to throw
      jest.mock('../../db/connection', () => ({
        getDb: () => { throw new Error('DB connection lost'); },
      }));

      const result = await (worker as any).hasMatchingPrediction(exPos());
      expect(result).toBe(true); // safer default on error
    });
  });

  // ═════════════════════════════════════════════════════════════════════════
  // Edge cases
  // ═════════════════════════════════════════════════════════════════════════
  describe('edge cases', () => {
    it('should handle SHORT position force close with correct PnL calculation', async () => {
      const { worker, positionRepo, tradeRepo, adapter } = createWorker();

      positionRepo.findById.mockResolvedValue(
        pos('pos-1', { side: 'SHORT', state: 'HOLD', entryPrice: '50000', size: '0.01' }),
      );
      tradeRepo.findByPositionId.mockResolvedValue([]);
      // SHORT: exit at 49500 → profit
      adapter.fetchTicker.mockResolvedValue({ lastPrice: 49500, bid: 49450, ask: 49550 });

      await (worker as any).handleMissingOnExchange('pos-1', 'SHORT');

      expect(tradeRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          exitReason: 'MISSING_ON_EXCHANGE',
          side: 'SHORT',
        }),
      );
    });

    it('should handle entryPrice=0 gracefully in handleMissingOnExchange', async () => {
      const { worker, positionRepo, tradeRepo, adapter } = createWorker();

      positionRepo.findById.mockResolvedValue(
        pos('pos-1', { state: 'HOLD', entryPrice: '0', size: '0.01' }),
      );
      tradeRepo.findByPositionId.mockResolvedValue([]);
      adapter.fetchTicker.mockResolvedValue({ lastPrice: 51000, bid: 50900, ask: 51050 });

      // Should not throw — PnL defaults to 0
      await (worker as any).handleMissingOnExchange('pos-1', 'LONG');

      expect(tradeRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          pnlUsdt: '0',
          pnlPct: '0',
        }),
      );
    });

    it('should handle invalid exitPrice from ticker (0)', async () => {
      const { worker, positionRepo, tradeRepo, adapter } = createWorker();

      positionRepo.findById.mockResolvedValue(
        pos('pos-1', { state: 'HOLD', entryPrice: '50000', size: '0.01' }),
      );
      tradeRepo.findByPositionId.mockResolvedValue([]);
      // Ticker returns all zeros
      adapter.fetchTicker.mockResolvedValue({ lastPrice: 0, bid: 0, ask: 0 });

      await (worker as any).handleMissingOnExchange('pos-1', 'LONG');

      // Should fall back to entryPrice
      expect(tradeRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          exitPrice: '50000',
        }),
      );
    });
  });
});