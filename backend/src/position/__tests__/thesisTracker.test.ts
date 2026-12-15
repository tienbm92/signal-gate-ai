/**
 * ThesisTracker Unit Tests
 * Tests for saveThesis, getThesis, getAllOpenTheses, updateThesis, clearThesis
 */

import { ThesisTracker, PositionThesis, EntrySignals, InvalidationLevels } from '../thesisTracker';
import { pgAdapter } from '../../db/pgAdapter';

// Mock pgAdapter
jest.mock('../../db/pgAdapter', () => ({
  pgAdapter: {
    run: jest.fn(),
    get: jest.fn(),
    all: jest.fn(),
  },
}));

// Helper to create sample thesis
const createSampleThesis = (overrides?: Partial<PositionThesis>): PositionThesis => ({
  predictionId: 'pred-123',
  symbol: 'BTC/USDT:USDT',
  direction: 'LONG',
  entryPrice: 50000,
  entrySignals: {
    rsi: {
      value: 28,
      signal: 'oversold',
    },
    macd: {
      crossover: 'bullish',
      value: 150,
    },
    priceAction: 'bounced_at_support',
    volume: 'spike',
  },
  invalidationLevels: {
    supportBreak: 49000,
    resistanceBreak: 52000,
    rsiReversal: 50,
  },
  createdAt: '2026-04-09T10:00:00Z',
  ...overrides,
});

describe('ThesisTracker', () => {
  let tracker: ThesisTracker;

  beforeEach(() => {
    tracker = new ThesisTracker();
    jest.clearAllMocks();
    // Reset mock implementations to default
    (pgAdapter.run as jest.Mock).mockReset();
    (pgAdapter.get as jest.Mock).mockReset();
    (pgAdapter.all as jest.Mock).mockReset();
    // Set default successful responses
    (pgAdapter.run as jest.Mock).mockResolvedValue({ changes: 1 });
    (pgAdapter.get as jest.Mock).mockResolvedValue(undefined);
    (pgAdapter.all as jest.Mock).mockResolvedValue([]);
  });

  describe('saveThesis', () => {
    it('should save thesis successfully', async () => {
      // Arrange
      const thesis = createSampleThesis();

      // Act
      await tracker.saveThesis(thesis);

      // Assert
      expect(pgAdapter.run).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE positions'),
        expect.arrayContaining([expect.any(String), 'pred-123']),
      );

      // Verify thesis was stored
      const runCall = (pgAdapter.run as jest.Mock).mock.calls[0];
      const storedJson = runCall[1][0];
      const parsed = JSON.parse(storedJson);
      expect(parsed.predictionId).toBe('pred-123');
      expect(parsed.symbol).toBe('BTC/USDT:USDT');
      expect(parsed.direction).toBe('LONG');
    });

    it('should handle complex entry signals', async () => {
      // Arrange
      const thesis = createSampleThesis({
        predictionId: 'pred-456',
        symbol: 'ETH/USDT:USDT',
        direction: 'SHORT',
        entrySignals: {
          rsi: { value: 75, signal: 'overbought' },
          macd: { crossover: 'bearish', value: -200 },
          priceAction: 'rejected_at_resistance',
          volume: 'spike',
        },
      });

      // Act
      await tracker.saveThesis(thesis);

      // Assert
      const runCall = (pgAdapter.run as jest.Mock).mock.calls[0];
      const storedJson = runCall[1][0];
      const parsed = JSON.parse(storedJson);
      expect(parsed.entrySignals.rsi?.signal).toBe('overbought');
      expect(parsed.entrySignals.macd?.crossover).toBe('bearish');
      expect(parsed.entrySignals.priceAction).toBe('rejected_at_resistance');
    });

    it('should throw error when database operation fails', async () => {
      // Arrange
      const thesis = createSampleThesis();
      (pgAdapter.run as jest.Mock).mockRejectedValueOnce(new Error('Database error'));

      // Act & Assert
      await expect(tracker.saveThesis(thesis)).rejects.toThrow('Database error');
    });
  });

  describe('getThesis', () => {
    it('should return thesis when found', async () => {
      // Arrange
      const thesis = createSampleThesis();
      const thesisJson = JSON.stringify(thesis);

      // Pre-populate storage by calling saveThesis first
      await tracker.saveThesis(thesis);
      (pgAdapter.get as jest.Mock).mockResolvedValue({ thesis_json: thesisJson });

      // Act
      const result = await tracker.getThesis('pred-123');

      // Assert
      expect(result).toEqual(thesis);
      expect(pgAdapter.get).toHaveBeenCalledWith(
        expect.stringContaining('SELECT thesis_json'),
        ['pred-123'],
      );
    });

    it('should return null when thesis not found', async () => {
      // Arrange
      (pgAdapter.get as jest.Mock).mockResolvedValue(undefined);

      // Act
      const result = await tracker.getThesis('non-existent');

      // Assert
      expect(result).toBeNull();
    });

    it('should return null when thesis_json is empty', async () => {
      // Arrange
      (pgAdapter.get as jest.Mock).mockResolvedValue({ thesis_json: null });

      // Act
      const result = await tracker.getThesis('pred-empty');

      // Assert
      expect(result).toBeNull();
    });

    it('should return null and log error on database failure', async () => {
      // Arrange
      (pgAdapter.get as jest.Mock).mockRejectedValue(new Error('DB error'));

      // Act
      const result = await tracker.getThesis('pred-error');

      // Assert
      expect(result).toBeNull();
    });

    it('should handle invalid JSON gracefully', async () => {
      // Arrange
      (pgAdapter.get as jest.Mock).mockResolvedValue({ thesis_json: 'invalid-json{' });

      // Act - Should return null (error is caught and logged internally)
      const result = await tracker.getThesis('pred-bad');

      // Assert - getThesis returns null on error (see implementation line 124)
      expect(result).toBeNull();
    });
  });

  describe('getAllOpenTheses', () => {
    it('should return all open theses', async () => {
      // Arrange
      const thesis1 = createSampleThesis({ predictionId: 'pred-1', symbol: 'BTC/USDT:USDT' });
      const thesis2 = createSampleThesis({ predictionId: 'pred-2', symbol: 'ETH/USDT:USDT', direction: 'SHORT' });
      const thesis3 = createSampleThesis({ predictionId: 'pred-3', symbol: 'SOL/USDT:USDT' });

      // Pre-populate
      await tracker.saveThesis(thesis1);
      await tracker.saveThesis(thesis2);
      await tracker.saveThesis(thesis3);

      (pgAdapter.all as jest.Mock).mockResolvedValue([
        { thesis_json: JSON.stringify(thesis1) },
        { thesis_json: JSON.stringify(thesis2) },
        { thesis_json: JSON.stringify(thesis3) },
      ]);

      // Act
      const results = await tracker.getAllOpenTheses();

      // Assert
      expect(results).toHaveLength(3);
      expect(results.map(t => t.predictionId)).toEqual(
        expect.arrayContaining(['pred-1', 'pred-2', 'pred-3']),
      );
    });

    it('should filter out null thesis_json entries', async () => {
      // Arrange
      (pgAdapter.all as jest.Mock).mockResolvedValue([
        { thesis_json: JSON.stringify(createSampleThesis()) },
        { thesis_json: null },
        { thesis_json: undefined },
      ]);

      // Act
      const results = await tracker.getAllOpenTheses();

      // Assert
      expect(results).toHaveLength(1);
    });

    it('should return empty array on database error', async () => {
      // Arrange
      (pgAdapter.all as jest.Mock).mockRejectedValue(new Error('DB error'));

      // Act
      const results = await tracker.getAllOpenTheses();

      // Assert
      expect(results).toEqual([]);
    });
  });

  describe('updateThesis', () => {
    it('should update existing thesis', async () => {
      // Arrange
      const originalThesis = createSampleThesis();
      await tracker.saveThesis(originalThesis);

      // Mock getThesis to return existing thesis
      (pgAdapter.get as jest.Mock).mockResolvedValue({ thesis_json: JSON.stringify(originalThesis) });

      const updates: Partial<PositionThesis> = {
        entryPrice: 51000,
        invalidationLevels: {
          supportBreak: 49500,
        },
      };

      // Act
      await tracker.updateThesis('pred-123', updates);

      // Assert
      expect(pgAdapter.run).toHaveBeenCalled();
      const runCall = (pgAdapter.run as jest.Mock).mock.calls[1]; // Second call is the update
      const updatedJson = runCall[1][0];
      const parsed = JSON.parse(updatedJson);
      expect(parsed.entryPrice).toBe(51000);
      expect(parsed.invalidationLevels.supportBreak).toBe(49500);
      expect(parsed.updatedAt).toBeDefined();
    });

    it('should log warning and return when thesis not found', async () => {
      // Arrange
      (pgAdapter.get as jest.Mock).mockResolvedValue(undefined);

      // Act
      await tracker.updateThesis('non-existent', { entryPrice: 999 });

      // Assert
      expect(pgAdapter.run).not.toHaveBeenCalled();
    });

    it('should merge updates with existing thesis', async () => {
      // Arrange
      const originalThesis = createSampleThesis();

      // Mock get to return the original thesis (simulating DB fetch in updateThesis)
      (pgAdapter.get as jest.Mock).mockResolvedValue({ thesis_json: JSON.stringify(originalThesis) });

      // Act - Update with partial data (note: shallow merge, so entrySignals gets replaced)
      await tracker.updateThesis('pred-123', {
        entryPrice: 51000,
        updatedAt: '2026-04-09T11:00:00Z',
      });

      // Assert
      const runCall = (pgAdapter.run as jest.Mock).mock.calls[0];
      const updatedJson = runCall[1][0];
      const parsed = JSON.parse(updatedJson);
      // Updated field
      expect(parsed.entryPrice).toBe(51000);
      // Preserved top-level fields
      expect(parsed.predictionId).toBe('pred-123');
      expect(parsed.symbol).toBe('BTC/USDT:USDT');
      expect(parsed.direction).toBe('LONG');
      // Preserved nested fields (not replaced by update)
      expect(parsed.entrySignals.macd).toBeDefined();
      expect(parsed.entrySignals.macd?.crossover).toBe('bullish');
      expect(parsed.entrySignals.priceAction).toBe('bounced_at_support');
    });

    it('should throw error on update failure', async () => {
      // Arrange
      const thesis = createSampleThesis();
      await tracker.saveThesis(thesis);

      (pgAdapter.get as jest.Mock).mockResolvedValue({ thesis_json: JSON.stringify(thesis) });
      (pgAdapter.run as jest.Mock).mockRejectedValue(new Error('Update failed'));

      // Act & Assert
      await expect(tracker.updateThesis('pred-123', { entryPrice: 999 })).rejects.toThrow('Update failed');
    });
  });

  describe('clearThesis', () => {
    it('should clear thesis (set to NULL)', async () => {
      // Arrange
      const thesis = createSampleThesis();
      await tracker.saveThesis(thesis);


      // Act
      await tracker.clearThesis('pred-123');

      // Assert
      expect(pgAdapter.run).toHaveBeenCalledWith(
        expect.stringContaining('SET thesis_json = NULL'),
        ['pred-123'],
      );
    });

    it('should not throw error on clear failure (silent fail)', async () => {
      // Arrange
      (pgAdapter.run as jest.Mock).mockRejectedValue(new Error('Clear failed'));

      // Act & Assert
      await expect(tracker.clearThesis('pred-123')).resolves.toBeUndefined();
      // Should not throw, just log error
    });

    it('should clear thesis for any prediction ID', async () => {
      // Arrange

      // Act
      await tracker.clearThesis('any-id-123');

      // Assert
      expect(pgAdapter.run).toHaveBeenCalledWith(
        expect.stringContaining('SET thesis_json = NULL'),
        ['any-id-123'],
      );
    });
  });

  describe('ThesisTracker Integration', () => {
    it('should support full CRUD lifecycle', async () => {

      // Create - mock save
      const thesis = createSampleThesis();
      await tracker.saveThesis(thesis);

      // Read - mock get to return thesis
      (pgAdapter.get as jest.Mock).mockImplementation((sql: string, params: any[]) => {
        if (sql.includes('SELECT thesis_json') && params[0] === 'pred-123') {
          return Promise.resolve({ thesis_json: JSON.stringify(thesis) });
        }
        return Promise.resolve(undefined);
      });
      const retrieved = await tracker.getThesis('pred-123');
      expect(retrieved).toEqual(thesis);

      // Update - mock get to return updated thesis
      (pgAdapter.get as jest.Mock).mockImplementation((sql: string, params: any[]) => {
        if (sql.includes('SELECT thesis_json') && params[0] === 'pred-123') {
          const updatedThesis = { ...thesis, entryPrice: 51000 };
          return Promise.resolve({ thesis_json: JSON.stringify(updatedThesis) });
        }
        return Promise.resolve(undefined);
      });
      await tracker.updateThesis('pred-123', { entryPrice: 51000 });
      const updated = await tracker.getThesis('pred-123');
      expect(updated?.entryPrice).toBe(51000);

      // Clear - mock get to return null after clear
      (pgAdapter.get as jest.Mock).mockImplementation((sql: string, params: any[]) => {
        return Promise.resolve(undefined);
      });
      await tracker.clearThesis('pred-123');
      const afterClear = await tracker.getThesis('pred-123');
      expect(afterClear).toBeNull();
    });
  });
});
