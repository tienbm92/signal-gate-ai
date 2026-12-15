/**
 * Unit tests for Trade Frequency Adjuster
 */

jest.mock('../../db/connection', () => ({
  getPool: jest.fn(() => ({
    query: jest.fn(),
  })),
}));

jest.mock('../../observation/logger', () => ({
  logInfo: jest.fn(),
  logWarn: jest.fn(),
}));

import { getPool } from '../../db/connection';
import { getTradeFrequencyMultiplier, reloadTradeFrequency } from '../tradeFrequencyAdjuster';

describe('TradeFrequencyAdjuster', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    reloadTradeFrequency();
  });

  describe('getTradeFrequencyMultiplier', () => {
    it('should return multiplier=1.0 when activity is normal', async () => {
      const mockQuery = jest.fn()
        .mockResolvedValueOnce({ rows: [{ total_trades: '5', loss_trades: '1' }] })
        .mockResolvedValueOnce({ rows: [{ total_trades: '10' }] });
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      const result = await getTradeFrequencyMultiplier();

      expect(result.multiplier).toBe(1.0);
      expect(result.reason).toBe('normal');
    });

    it('should return multiplier=0.5 when trades_last_4h > 10 (overtrading)', async () => {
      const mockQuery = jest.fn()
        .mockResolvedValueOnce({ rows: [{ total_trades: '15', loss_trades: '3' }] })
        .mockResolvedValueOnce({ rows: [{ total_trades: '20' }] });
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      const result = await getTradeFrequencyMultiplier();

      expect(result.multiplier).toBe(0.5);
      expect(result.reason).toContain('overtrading');
    });

    it('should return multiplier=0.5 when losses_last_4h > 3 (heavy losses)', async () => {
      const mockQuery = jest.fn()
        .mockResolvedValueOnce({ rows: [{ total_trades: '8', loss_trades: '5' }] })
        .mockResolvedValueOnce({ rows: [{ total_trades: '15' }] });
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      const result = await getTradeFrequencyMultiplier();

      expect(result.multiplier).toBe(0.5);
      expect(result.reason).toContain('heavy_losses');
    });

    it('should return multiplier=0.7 when trades_last_24h > 20 (high activity)', async () => {
      const mockQuery = jest.fn()
        .mockResolvedValueOnce({ rows: [{ total_trades: '8', loss_trades: '2' }] })
        .mockResolvedValueOnce({ rows: [{ total_trades: '25' }] });
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      const result = await getTradeFrequencyMultiplier();

      expect(result.multiplier).toBe(0.7);
      expect(result.reason).toContain('high_activity');
    });

    it('should prioritize 4h check over 24h check', async () => {
      const mockQuery = jest.fn()
        .mockResolvedValueOnce({ rows: [{ total_trades: '12', loss_trades: '2' }] })
        .mockResolvedValueOnce({ rows: [{ total_trades: '30' }] });
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      const result = await getTradeFrequencyMultiplier();

      expect(result.multiplier).toBe(0.5);
      expect(result.reason).toContain('overtrading');
    });

    it('should handle boundary values correctly (exactly 10 trades, 3 losses)', async () => {
      const mockQuery = jest.fn()
        .mockResolvedValueOnce({ rows: [{ total_trades: '10', loss_trades: '3' }] })
        .mockResolvedValueOnce({ rows: [{ total_trades: '15' }] });
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      const result = await getTradeFrequencyMultiplier();

      expect(result.multiplier).toBe(1.0);
      expect(result.reason).toBe('normal');
    });

    it('should return multiplier=1.0 on DB query error', async () => {
      const mockQuery = jest.fn().mockRejectedValue(new Error('DB connection failed'));
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      const result = await getTradeFrequencyMultiplier();

      expect(result.multiplier).toBe(1.0);
      expect(result.reason).toBe('error_fallback');
    });

    it('should handle empty results gracefully', async () => {
      const mockQuery = jest.fn()
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] });
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      const result = await getTradeFrequencyMultiplier();

      expect(result.multiplier).toBe(1.0);
    });
  });

  describe('cache behavior', () => {
    it('should use cached result within TTL', async () => {
      const mockQuery = jest.fn()
        .mockResolvedValueOnce({ rows: [{ total_trades: '5', loss_trades: '1' }] })
        .mockResolvedValueOnce({ rows: [{ total_trades: '10' }] });
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      await getTradeFrequencyMultiplier();
      expect(mockQuery).toHaveBeenCalledTimes(2);

      await getTradeFrequencyMultiplier();
      expect(mockQuery).toHaveBeenCalledTimes(2);
    });

    it('should reload after reloadTradeFrequency()', async () => {
      const mockQuery = jest.fn()
        .mockResolvedValueOnce({ rows: [{ total_trades: '5', loss_trades: '1' }] })
        .mockResolvedValueOnce({ rows: [{ total_trades: '10' }] })
        .mockResolvedValueOnce({ rows: [{ total_trades: '7', loss_trades: '2' }] })
        .mockResolvedValueOnce({ rows: [{ total_trades: '15' }] });
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      await getTradeFrequencyMultiplier();
      expect(mockQuery).toHaveBeenCalledTimes(2);

      reloadTradeFrequency();

      await getTradeFrequencyMultiplier();
      expect(mockQuery).toHaveBeenCalledTimes(4);
    });
  });

  describe('result structure', () => {
    it('should return all required fields', async () => {
      const mockQuery = jest.fn()
        .mockResolvedValueOnce({ rows: [{ total_trades: '7', loss_trades: '2' }] })
        .mockResolvedValueOnce({ rows: [{ total_trades: '15' }] });
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      const result = await getTradeFrequencyMultiplier();

      expect(result).toHaveProperty('multiplier');
      expect(result).toHaveProperty('tradesLast4h');
      expect(result).toHaveProperty('lossesLast4h');
      expect(result).toHaveProperty('tradesLast24h');
      expect(result).toHaveProperty('reason');
    });
  });
});
