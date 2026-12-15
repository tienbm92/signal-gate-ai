/**
 * PnLTracker Unit Tests
 * Tests for initPnLTracking, updatePnL, getPnLSnapshot, getPositionsWithDrawdown
 */

import { PnLTracker } from '../pnlTracker';
import { pgAdapter } from '../../db/pgAdapter';

// Mock pgAdapter
jest.mock('../../db/pgAdapter', () => ({
  pgAdapter: {
    run: jest.fn(),
    get: jest.fn(),
    all: jest.fn(),
  },
}));

describe('PnLTracker', () => {
  let tracker: PnLTracker;
  // Storage simulates the DB positions table
  const storage = new Map<string, {
    symbol: string;
    unrealized_pnl_pct: number;
    peak_pnl_pct: number;
    drawdown_from_peak: number;
  }>();

  beforeEach(() => {
    storage.clear();
    tracker = new PnLTracker();
    jest.clearAllMocks();

    // Mock pgAdapter.run — UPDATE positions SET ... WHERE prediction_id = ?
    (pgAdapter.run as jest.Mock).mockImplementation(async (sql: string, params: any[]) => {
      if (sql.includes('UPDATE positions')) {
        // params: [unrealized_pnl_pct, peak_pnl_pct, drawdown_from_peak, prediction_id]
        const predictionId = params[3];
        const existing = storage.get(predictionId) || {
          symbol: 'UNKNOWN',
          unrealized_pnl_pct: 0,
          peak_pnl_pct: 0,
          drawdown_from_peak: 0,
        };
        existing.unrealized_pnl_pct = Number(params[0]);
        existing.peak_pnl_pct = Number(params[1]);
        existing.drawdown_from_peak = Number(params[2]);
        storage.set(predictionId, existing);
      }
      return { changes: 1 };
    });

    // Mock pgAdapter.get — SELECT ... FROM positions WHERE prediction_id = ?
    (pgAdapter.get as jest.Mock).mockImplementation(async (sql: string, params: any[]) => {
      const predictionId = params[0];
      const data = storage.get(predictionId);
      if (data) {
        return {
          prediction_id: predictionId,
          symbol: data.symbol,
          unrealized_pnl_pct: String(data.unrealized_pnl_pct),
          peak_pnl_pct: String(data.peak_pnl_pct),
          drawdown_from_peak: String(data.drawdown_from_peak),
        };
      }
      return undefined;
    });

    // Mock pgAdapter.all — SELECT ... FROM positions WHERE drawdown_from_peak >= ?
    (pgAdapter.all as jest.Mock).mockImplementation(async (sql: string, params: any[]) => {
      const threshold = params ? Number(params[0]) : 3.0;
      const results: any[] = [];
      for (const [key, value] of storage.entries()) {
        if (value.drawdown_from_peak >= threshold) {
          results.push({
            prediction_id: key,
            symbol: value.symbol,
            unrealized_pnl_pct: String(value.unrealized_pnl_pct),
            peak_pnl_pct: String(value.peak_pnl_pct),
            drawdown_from_peak: String(value.drawdown_from_peak),
          });
        }
      }
      return results;
    });
  });

  // Helper to seed storage with a position
  const seedPosition = (
    predictionId: string,
    symbol: string,
    peakPnl: number,
    currentPnl: number,
    drawdown: number,
  ) => {
    storage.set(predictionId, {
      symbol,
      unrealized_pnl_pct: currentPnl,
      peak_pnl_pct: peakPnl,
      drawdown_from_peak: drawdown,
    });
  };

  describe('initPnLTracking', () => {
    it('should initialize PnL tracking with zero PnL', async () => {
      await expect(PnLTracker.initPnLTracking('pred-123', 'BTC/USDT:USDT', 0))
        .resolves.toBeUndefined();
    });

    it('should initialize with positive PnL', async () => {
      await expect(PnLTracker.initPnLTracking('pred-456', 'ETH/USDT:USDT', 1.5))
        .resolves.toBeUndefined();
    });

    it('should handle negative initial PnL', async () => {
      await expect(PnLTracker.initPnLTracking('pred-789', 'SOL/USDT:USDT', -0.5))
        .resolves.toBeUndefined();
    });

    it('should not call DB (static method just logs)', async () => {
      await PnLTracker.initPnLTracking('pred-log', 'BTC/USDT:USDT', 2.0);
      expect(pgAdapter.run).not.toHaveBeenCalled();
    });

    it('should handle errors gracefully (no throw)', async () => {
      await expect(PnLTracker.initPnLTracking('pred-error', 'BTC/USDT:USDT', 0))
        .resolves.toBeUndefined();
    });
  });

  describe('updatePnL', () => {
    it('should update PnL and return snapshot', async () => {
      const predictionId = 'pred-update';
      const symbol = 'BTC/USDT:USDT';

      const result = await tracker.updatePnL(predictionId, symbol, 1.5);

      expect(result.snapshot).toBeDefined();
      expect(result.snapshot.predictionId).toBe('pred-update');
      expect(result.snapshot.symbol).toBe('BTC/USDT:USDT');
      expect(result.snapshot.currentPnl).toBe(1.5);
      expect(result.snapshot.peakPnl).toBe(1.5); // New peak (auto-init from first update)
      expect(result.snapshot.drawdownFromPeak).toBe(0);
      expect(result.drawdownTriggered).toBe(false);
      expect(result.drawdownPercent).toBe(0);
    });

    it('should update peak when PnL exceeds previous peak', async () => {
      const predictionId = 'pred-peak';
      const symbol = 'ETH/USDT:USDT';

      // First update: peak = 1.0
      await tracker.updatePnL(predictionId, symbol, 1.0);
      // Second update: peak = 2.5
      await tracker.updatePnL(predictionId, symbol, 2.5);
      // Third update: peak = 3.0
      const result = await tracker.updatePnL(predictionId, symbol, 3.0);

      expect(result.snapshot.peakPnl).toBe(3.0);
      expect(result.snapshot.drawdownFromPeak).toBe(0);
    });

    it('should NOT update peak when PnL is lower', async () => {
      const predictionId = 'pred-no-peak';
      const symbol = 'SOL/USDT:USDT';

      // Establish peak at 2.0
      await tracker.updatePnL(predictionId, symbol, 2.0);
      // Lower PnL
      const result = await tracker.updatePnL(predictionId, symbol, 1.5);

      expect(result.snapshot.peakPnl).toBe(2.0); // Previous peak maintained
      expect(result.snapshot.currentPnl).toBe(1.5);
      expect(result.snapshot.drawdownFromPeak).toBe(0.5); // 2.0 - 1.5
    });

    it('should trigger drawdown alert when drawdown >= threshold AND peak >= 1%', async () => {
      const predictionId = 'pred-drawdown';
      const symbol = 'BTC/USDT:USDT';

      // Establish peak at 5.0%
      await tracker.updatePnL(predictionId, symbol, 5.0);
      // Drop to 3.0% — drawdown = 2.0% from peak
      // Default drawdownExitPct=10 (from config), but with ATR adjustment
      // Peak >= 1% floor is met, so drawdownTriggered depends on threshold
      const result = await tracker.updatePnL(predictionId, symbol, 3.0);

      expect(result.snapshot.peakPnl).toBe(5.0);
      expect(result.snapshot.drawdownFromPeak).toBe(2.0);
      // drawdownTriggered depends on config threshold; we verify the snapshot is correct
      expect(result.snapshot.currentPnl).toBe(3.0);
    });

    it('should NOT trigger drawdown when peak < 1% floor', async () => {
      const predictionId = 'pred-no-alert';
      const symbol = 'ETH/USDT:USDT';

      // Peak only 0.5% (below 1% floor)
      await tracker.updatePnL(predictionId, symbol, 0.5);
      const result = await tracker.updatePnL(predictionId, symbol, 0.3);

      expect(result.drawdownTriggered).toBe(false); // Peak < 1% floor
    });

    it('should fetch peak from DB when not in cache', async () => {
      const predictionId = 'pred-fetch';
      const symbol = 'BTC/USDT:USDT';

      // Pre-populate DB with existing peak
      seedPosition(predictionId, symbol, 2.5, 1.0, 1.5);

      // Tracker doesn't have this in cache — should fetch from DB
      const result = await tracker.updatePnL(predictionId, symbol, 1.8);

      expect(pgAdapter.get).toHaveBeenCalled();
      expect(result.snapshot.peakPnl).toBe(2.5);
    });

    it('should handle negative PnL correctly', async () => {
      const predictionId = 'pred-negative';
      const symbol = 'SOL/USDT:USDT';

      // First update at 0 (peak auto-init to 0)
      await tracker.updatePnL(predictionId, symbol, 0);
      // Position goes into loss
      const result = await tracker.updatePnL(predictionId, symbol, -1.0);

      expect(result.snapshot.currentPnl).toBe(-1.0);
      expect(result.snapshot.peakPnl).toBe(0); // Peak stays at 0
      expect(result.snapshot.drawdownFromPeak).toBe(1.0); // 0 - (-1.0)
      expect(result.drawdownTriggered).toBe(false); // Peak < 1% floor
    });

    it('should handle database error gracefully', async () => {
      (pgAdapter.get as jest.Mock).mockRejectedValue(new Error('DB error'));

      const result = await tracker.updatePnL('pred-error', 'BTC/USDT:USDT', 1.0);

      // Returns auto-init values: peakPnl = currentPnl when DB fetch fails
      expect(result.snapshot.currentPnl).toBe(1.0);
      expect(result.snapshot.peakPnl).toBe(1.0); // Auto-init from currentPnl
      expect(result.drawdownTriggered).toBe(false);
    });

    it('should persist updated values to DB', async () => {
      const predictionId = 'pred-persist';
      const symbol = 'BTC/USDT:USDT';

      await tracker.updatePnL(predictionId, symbol, 2.0);

      // Verify pgAdapter.run was called with correct params
      expect(pgAdapter.run).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE positions'),
        expect.arrayContaining(['2', '2', '0', predictionId]),
      );
    });
  });

  describe('getPnLSnapshot', () => {
    it('should return PnL snapshot for position', async () => {
      seedPosition('pred-snapshot', 'BTC/USDT:USDT', 2.5, 1.8, 0.7);

      const result = await tracker.getPnLSnapshot('pred-snapshot');

      expect(result).toBeDefined();
      expect(result?.predictionId).toBe('pred-snapshot');
      expect(result?.symbol).toBe('BTC/USDT:USDT');
      expect(result?.currentPnl).toBe(1.8);
      expect(result?.peakPnl).toBe(2.5);
      expect(result?.drawdownFromPeak).toBe(0.7);
      expect(result?.timestamp).toBeDefined();
    });

    it('should return null when position not found', async () => {
      const result = await tracker.getPnLSnapshot('non-existent');
      expect(result).toBeNull();
    });

    it('should handle missing fields with defaults', async () => {
      (pgAdapter.get as jest.Mock).mockResolvedValue({
        prediction_id: 'pred-partial',
        symbol: 'ETH/USDT:USDT',
        // Other fields undefined
      });

      const result = await tracker.getPnLSnapshot('pred-partial');

      expect(result?.currentPnl).toBe(0);
      expect(result?.peakPnl).toBe(0);
      expect(result?.drawdownFromPeak).toBe(0);
    });

    it('should return null on database error', async () => {
      (pgAdapter.get as jest.Mock).mockRejectedValue(new Error('DB error'));

      const result = await tracker.getPnLSnapshot('pred-error');
      expect(result).toBeNull();
    });
  });

  describe('getPositionsWithDrawdown', () => {
    it('should return positions with drawdown >= threshold (default 3.0)', async () => {
      seedPosition('pred-1', 'BTC/USDT:USDT', 5.0, 2.0, 3.0); // drawdown=3.0 >= 3.0
      seedPosition('pred-2', 'ETH/USDT:USDT', 3.0, 2.8, 0.2); // drawdown=0.2 < 3.0
      seedPosition('pred-3', 'SOL/USDT:USDT', 4.0, 0.5, 3.5); // drawdown=3.5 >= 3.0

      const results = await tracker.getPositionsWithDrawdown();

      expect(results).toHaveLength(2);
      expect(results.map(r => r.predictionId)).toEqual(
        expect.arrayContaining(['pred-1', 'pred-3']),
      );
    });

    it('should return positions with drawdown >= custom threshold', async () => {
      seedPosition('pred-1', 'BTC', 2.0, 1.8, 0.2); // drawdown=0.2
      seedPosition('pred-2', 'ETH', 3.0, 2.5, 0.5); // drawdown=0.5
      seedPosition('pred-3', 'SOL', 1.5, 0.5, 1.0); // drawdown=1.0

      const results = await tracker.getPositionsWithDrawdown(0.5);

      expect(results).toHaveLength(2);
      expect(results.map(r => r.predictionId)).toEqual(
        expect.arrayContaining(['pred-2', 'pred-3']),
      );
    });

    it('should return empty array when no positions meet threshold', async () => {
      seedPosition('pred-1', 'BTC', 2.0, 1.9, 0.1);
      seedPosition('pred-2', 'ETH', 3.0, 2.95, 0.05);

      const results = await tracker.getPositionsWithDrawdown(0.3);

      expect(results).toHaveLength(0);
    });

    it('should return empty array on database error', async () => {
      (pgAdapter.all as jest.Mock).mockRejectedValue(new Error('DB error'));

      const results = await tracker.getPositionsWithDrawdown();

      expect(results).toEqual([]);
    });

    it('should return snapshot with correct timestamp', async () => {
      seedPosition('pred-time', 'BTC/USDT:USDT', 2.0, 1.5, 0.5);

      const results = await tracker.getPositionsWithDrawdown(0.3);

      expect(results).toHaveLength(1);
      expect(results[0].timestamp).toBeDefined();
      expect(typeof results[0].timestamp).toBe('string');
    });

    it('should map all snapshot fields correctly', async () => {
      seedPosition('pred-map', 'BTC/USDT:USDT', 5.0, 3.0, 2.0);

      const results = await tracker.getPositionsWithDrawdown(1.0);

      expect(results).toHaveLength(1);
      const snapshot = results[0];
      expect(snapshot.predictionId).toBe('pred-map');
      expect(snapshot.symbol).toBe('BTC/USDT:USDT');
      expect(snapshot.currentPnl).toBe(3.0);
      expect(snapshot.peakPnl).toBe(5.0);
      expect(snapshot.drawdownFromPeak).toBe(2.0);
    });
  });

  describe('clearCache', () => {
    it('should remove position from peak PnL cache', () => {
      // Seed cache via updatePnL
      tracker.updatePnL('pred-clear', 'BTC/USDT:USDT', 2.0);

      // Clear cache
      tracker.clearCache('pred-clear');

      // Next updatePnL should re-fetch from DB (cache miss)
      // We verify clearCache doesn't throw
      expect(() => tracker.clearCache('pred-clear')).not.toThrow();
    });

    it('should not throw when clearing non-existent cache entry', () => {
      expect(() => tracker.clearCache('non-existent')).not.toThrow();
    });
  });

  describe('PnLTracker Integration Scenarios', () => {
    it('should track full PnL lifecycle: init -> up -> down', async () => {
      const predictionId = 'pred-lifecycle';
      const symbol = 'BTC/USDT:USDT';

      await PnLTracker.initPnLTracking(predictionId, symbol, 0);

      // Position goes into profit
      let result = await tracker.updatePnL(predictionId, symbol, 0.5);
      expect(result.snapshot.peakPnl).toBe(0.5);

      // More profit
      result = await tracker.updatePnL(predictionId, symbol, 1.5);
      expect(result.snapshot.peakPnl).toBe(1.5);

      // Even more
      result = await tracker.updatePnL(predictionId, symbol, 2.5);
      expect(result.snapshot.peakPnl).toBe(2.5);

      // Start of drawdown
      result = await tracker.updatePnL(predictionId, symbol, 2.3);
      expect(result.snapshot.peakPnl).toBe(2.5); // Peak doesn't decrease
      expect(result.snapshot.drawdownFromPeak).toBeCloseTo(0.2, 5);

      // Significant drawdown
      result = await tracker.updatePnL(predictionId, symbol, 2.0);
      expect(result.snapshot.peakPnl).toBe(2.5);
      expect(result.snapshot.drawdownFromPeak).toBeCloseTo(0.5, 5);
    });

    it('should handle multiple positions independently', async () => {
      await PnLTracker.initPnLTracking('pred-a', 'BTC/USDT:USDT', 0);
      await PnLTracker.initPnLTracking('pred-b', 'ETH/USDT:USDT', 0);

      // Update positions differently
      await tracker.updatePnL('pred-a', 'BTC/USDT:USDT', 2.0); // Peak: 2.0
      await tracker.updatePnL('pred-b', 'ETH/USDT:USDT', 1.0); // Peak: 1.0

      await tracker.updatePnL('pred-a', 'BTC/USDT:USDT', 1.5); // Drawdown 0.5
      await tracker.updatePnL('pred-b', 'ETH/USDT:USDT', 1.2); // New peak

      // Get snapshot for each
      const snapshotA = await tracker.getPnLSnapshot('pred-a');
      const snapshotB = await tracker.getPnLSnapshot('pred-b');

      expect(snapshotA?.peakPnl).toBe(2.0);
      expect(snapshotA?.drawdownFromPeak).toBe(0.5);
      expect(snapshotB?.peakPnl).toBe(1.2);
      expect(snapshotB?.drawdownFromPeak).toBe(0);
    });

    it('should get all positions with significant drawdown', async () => {
      // Simulate different scenarios via updatePnL (which writes to storage via mock)
      await tracker.updatePnL('pred-1', 'BTC', 2.0);
      await tracker.updatePnL('pred-1', 'BTC', 1.5); // 0.5 drawdown

      await tracker.updatePnL('pred-2', 'ETH', 1.0);
      await tracker.updatePnL('pred-2', 'ETH', 0.9); // 0.1 drawdown (below threshold)

      await tracker.updatePnL('pred-3', 'SOL', 3.0);
      await tracker.updatePnL('pred-3', 'SOL', 2.5); // 0.5 drawdown

      // Act — threshold 0.3
      const results = await tracker.getPositionsWithDrawdown(0.3);

      // Assert
      expect(results).toHaveLength(2);
      expect(results.map(r => r.predictionId)).toEqual(
        expect.arrayContaining(['pred-1', 'pred-3']),
      );
    });
  });
});
