/**
 * Unit tests for Daily Circuit Breaker
 *
 * Covers:
 * - Normal day (loss < 3%) → OK
 * - Warning level (loss >= 3%) → pause 1h
 * - Critical level (loss >= 5%) → pause 4h + alert
 * - Pause duration tracking
 * - Cache behavior (TTL)
 * - DB query error handling
 * - Missing snapshot/balance data
 */

// Mock dependencies
jest.mock('../../db/connection', () => ({
  getPool: jest.fn(() => ({
    query: jest.fn(),
  })),
}));

jest.mock('../../observation/logger', () => ({
  logInfo: jest.fn(),
  logWarn: jest.fn(),
}));

// Import after mocks — static import so mock reference is shared
import { getPool } from '../../db/connection';
import { checkDailyCircuitBreaker, resetCircuitBreaker } from '../dailyCircuitBreaker';

describe('DailyCircuitBreaker', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetCircuitBreaker();
  });

  describe('checkDailyCircuitBreaker', () => {
    it('should return OK when daily loss < 3%', async () => {
      const mockQuery = jest.fn()
        .mockResolvedValueOnce({ rows: [{ total_balance_usdt: '100' }] }) // opening
        .mockResolvedValueOnce({ rows: [{ total: '98' }] }); // current (2% loss)
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      const result = await checkDailyCircuitBreaker();

      expect(result.state).toBe('OK');
      expect(result.dailyLossPct).toBeCloseTo(2.0, 1);
      expect(result.pauseRemainingMin).toBe(0);
      expect(result.shouldAlert).toBe(false);
    });

    it('should return OK when daily has profit', async () => {
      const mockQuery = jest.fn()
        .mockResolvedValueOnce({ rows: [{ total_balance_usdt: '100' }] }) // opening
        .mockResolvedValueOnce({ rows: [{ total: '105' }] }); // current (+5%)
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      const result = await checkDailyCircuitBreaker();

      expect(result.state).toBe('OK');
      expect(result.dailyLossPct).toBe(0); // loss should be 0 (profit)
    });

    it('should return WARNING when daily loss >= 3%', async () => {
      const mockQuery = jest.fn()
        .mockResolvedValueOnce({ rows: [{ total_balance_usdt: '100' }] }) // opening
        .mockResolvedValueOnce({ rows: [{ total: '96' }] }); // current (4% loss)
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      const result = await checkDailyCircuitBreaker();

      expect(result.state).toBe('WARNING');
      expect(result.dailyLossPct).toBeCloseTo(4.0, 1);
      expect(result.pauseRemainingMin).toBe(60);
      expect(result.shouldAlert).toBe(false);
    });

    it('should return CRITICAL when daily loss >= 5%', async () => {
      const mockQuery = jest.fn()
        .mockResolvedValueOnce({ rows: [{ total_balance_usdt: '100' }] }) // opening
        .mockResolvedValueOnce({ rows: [{ total: '94' }] }); // current (6% loss)
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      const result = await checkDailyCircuitBreaker();

      expect(result.state).toBe('CRITICAL');
      expect(result.dailyLossPct).toBeCloseTo(6.0, 1);
      expect(result.pauseRemainingMin).toBe(240);
      expect(result.shouldAlert).toBe(true);
    });

    it('should handle boundary: exactly 3% loss → WARNING', async () => {
      const mockQuery = jest.fn()
        .mockResolvedValueOnce({ rows: [{ total_balance_usdt: '100' }] }) // opening
        .mockResolvedValueOnce({ rows: [{ total: '97' }] }); // current (3% loss)
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      const result = await checkDailyCircuitBreaker();

      expect(result.state).toBe('WARNING');
      expect(result.dailyLossPct).toBeCloseTo(3.0, 1);
    });

    it('should handle boundary: exactly 5% loss → CRITICAL', async () => {
      const mockQuery = jest.fn()
        .mockResolvedValueOnce({ rows: [{ total_balance_usdt: '100' }] }) // opening
        .mockResolvedValueOnce({ rows: [{ total: '95' }] }); // current (5% loss)
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      const result = await checkDailyCircuitBreaker();

      expect(result.state).toBe('CRITICAL');
      expect(result.dailyLossPct).toBeCloseTo(5.0, 1);
    });

    it('should return OK when no daily snapshot exists', async () => {
      const mockQuery = jest.fn()
        .mockResolvedValueOnce({ rows: [] }) // no snapshot
        .mockResolvedValueOnce({ rows: [{ total: '100' }] });
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      const result = await checkDailyCircuitBreaker();

      expect(result.state).toBe('OK');
      expect(result.reason).toBe('insufficient_data');
    });

    it('should return OK when no balance exists', async () => {
      const mockQuery = jest.fn()
        .mockResolvedValueOnce({ rows: [{ total_balance_usdt: '100' }] })
        .mockResolvedValueOnce({ rows: [] }); // no balance
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      const result = await checkDailyCircuitBreaker();

      expect(result.state).toBe('OK');
      expect(result.reason).toBe('insufficient_data');
    });

    it('should return OK on DB query error', async () => {
      const mockQuery = jest.fn().mockRejectedValue(new Error('DB connection failed'));
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      const result = await checkDailyCircuitBreaker();

      expect(result.state).toBe('OK');
      expect(result.reason).toBe('error_fallback');
    });
  });

  describe('result structure', () => {
    it('should return all required fields', async () => {
      const mockQuery = jest.fn()
        .mockResolvedValueOnce({ rows: [{ total_balance_usdt: '100' }] })
        .mockResolvedValueOnce({ rows: [{ total: '98' }] });
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      const result = await checkDailyCircuitBreaker();

      expect(result).toHaveProperty('state');
      expect(result).toHaveProperty('openingBalance');
      expect(result).toHaveProperty('currentBalance');
      expect(result).toHaveProperty('dailyLossPct');
      expect(result).toHaveProperty('pauseRemainingMin');
      expect(result).toHaveProperty('shouldAlert');
      expect(result).toHaveProperty('reason');

      expect(typeof result.state).toBe('string');
      expect(typeof result.openingBalance).toBe('number');
      expect(typeof result.currentBalance).toBe('number');
      expect(typeof result.dailyLossPct).toBe('number');
      expect(typeof result.pauseRemainingMin).toBe('number');
      expect(typeof result.shouldAlert).toBe('boolean');
    });
  });

  describe('cache behavior', () => {
    it('should use cached result within TTL', async () => {
      const mockQuery = jest.fn()
        .mockResolvedValueOnce({ rows: [{ total_balance_usdt: '100' }] })
        .mockResolvedValueOnce({ rows: [{ total: '98' }] });
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      // First call
      await checkDailyCircuitBreaker();
      expect(mockQuery).toHaveBeenCalledTimes(2);

      // Second call within TTL - should use cache
      await checkDailyCircuitBreaker();
      expect(mockQuery).toHaveBeenCalledTimes(2); // No additional queries
    });

    it('should reset with resetCircuitBreaker()', async () => {
      const mockQuery = jest.fn()
        .mockResolvedValueOnce({ rows: [{ total_balance_usdt: '100' }] })
        .mockResolvedValueOnce({ rows: [{ total: '98' }] })
        .mockResolvedValueOnce({ rows: [{ total_balance_usdt: '100' }] })
        .mockResolvedValueOnce({ rows: [{ total: '97' }] });
      jest.mocked(getPool).mockReturnValue({ query: mockQuery } as any);

      // First call
      await checkDailyCircuitBreaker();
      expect(mockQuery).toHaveBeenCalledTimes(2);

      // Reset
      resetCircuitBreaker();

      // Second call - should query again
      await checkDailyCircuitBreaker();
      expect(mockQuery).toHaveBeenCalledTimes(4);
    });
  });
});
