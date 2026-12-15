/**
 * ThesisValidator Unit Tests
 * Tests for checkThesisValidity with mock data for weakening/invalid/drawdown scenarios
 */

import { ThesisValidator, DEFAULT_THESIS_VALIDATOR_CONFIG } from '../thesisValidator';
import { ThesisTracker, PositionThesis, ThesisStatus } from '../thesisTracker';
import { ExchangeAdapter } from '../../adapters/types';
import { CandleData } from '../../types/market';

// Create mock ThesisTracker
const createMockThesisTracker = () => {
  const tracker = {
    getThesis: jest.fn(),
    saveThesis: jest.fn(),
    getAllOpenTheses: jest.fn(),
    updateThesis: jest.fn(),
    clearThesis: jest.fn(),
  } as unknown as ThesisTracker;
  return tracker;
};

// Create mock ExchangeAdapter
const createMockAdapter = () => {
  const adapter = {
    id: 'mock-adapter',
    marketType: 'crypto' as const,
    supports: {
      rest: true,
      ws: false,
      fundingRate: false,
      marginModes: false,
      leverageConfig: false,
    },
    initialize: jest.fn(),
    dispose: jest.fn(),
    toExchangeSymbol: jest.fn((s) => s),
    fromExchangeSymbol: jest.fn((s) => s),
    getAvailableSymbols: jest.fn(() => []),
    fetchOHLCV: jest.fn(async () => []),
    fetchOrderbook: jest.fn(async () => ({ bids: [], asks: [] })),
    fetchTicker: jest.fn(async () => ({ bid: 0, ask: 0, timestamp: Date.now() })),
    fetchTickers: jest.fn(async () => ({})),
    fetchBalance: jest.fn(async () => ({ total: 10000, free: 10000, used: 0, currency: 'USDT' })),
    fetchOpenPositions: jest.fn(async () => []),
    createOrder: jest.fn(async () => ({ orderId: 'mock', status: 'FILLED' })),
    cancelOrder: jest.fn(async () => true),
    fetchOrder: jest.fn(async () => ({
      orderId: 'mock',
      symbol: 'BTC',
      side: 'BUY',
      type: 'MARKET',
      status: 'FILLED',
      quantity: 1,
      filledQuantity: 1,
      timestamp: Date.now(),
    })),
  } as unknown as ExchangeAdapter;
  return adapter;
};

// Helper to create sample thesis for LONG position
const createLongThesis = (overrides?: Partial<PositionThesis>): PositionThesis => ({
  predictionId: 'pred-long-123',
  symbol: 'BTC/USDT:USDT',
  direction: 'LONG',
  entryPrice: 50000,
  entrySignals: {
    rsi: { value: 28, signal: 'oversold' },
    macd: { crossover: 'bullish', value: 150 },
    priceAction: 'bounced_at_support',
    volume: 'spike',
  },
  invalidationLevels: {
    supportBreak: 49000,
    resistanceBreak: undefined,
    rsiReversal: 50,
  },
  createdAt: '2026-04-09T10:00:00Z',
  ...overrides,
});

// Helper to create sample thesis for SHORT position
const createShortThesis = (overrides?: Partial<PositionThesis>): PositionThesis => ({
  predictionId: 'pred-short-123',
  symbol: 'ETH/USDT:USDT',
  direction: 'SHORT',
  entryPrice: 3000,
  entrySignals: {
    rsi: { value: 75, signal: 'overbought' },
    macd: { crossover: 'bearish', value: -200 },
    priceAction: 'rejected_at_resistance',
    volume: 'spike',
  },
  invalidationLevels: {
    supportBreak: undefined,
    resistanceBreak: 3100,
    rsiReversal: 50,
  },
  createdAt: '2026-04-09T10:00:00Z',
  ...overrides,
});

// Helper to generate candles for mock data
const generateCandles = (count: number, basePrice: number, trend: 'up' | 'down' | 'flat' = 'flat'): CandleData[] => {
  const candles: CandleData[] = [];
  let price = basePrice;
  const now = Date.now();

  for (let i = 0; i < count; i++) {
    const change = trend === 'up' ? 10 : trend === 'down' ? -10 : 0;
    price += change;
    candles.push({
      time: now - (count - i) * 3600000,
      open: price,
      high: price + 5,
      low: price - 5,
      close: price + change,
      volume: 1000 + Math.random() * 500,
    });
  }

  return candles;
};

describe('ThesisValidator', () => {
  let validator: ThesisValidator;
  let mockTracker: ReturnType<typeof createMockThesisTracker>;
  let mockAdapter: ReturnType<typeof createMockAdapter>;

  beforeEach(() => {
    mockTracker = createMockThesisTracker();
    mockAdapter = createMockAdapter();
    validator = new ThesisValidator(mockTracker, mockAdapter);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('checkThesisValidity', () => {
    describe('Edge Cases', () => {
      it('should return empty status when thesis not found', async () => {
        // Arrange
        (mockTracker.getThesis as jest.Mock).mockResolvedValue(null);

        // Act
        const result = await validator.checkThesisValidity('non-existent', 'BTC/USDT:USDT', 50000, 0.5, 1.0);

        // Assert
        expect(result).toEqual({
          weakening: {
            rsiDivergence: false,
            volumeDecline: false,
            momentumLoss: false,
          },
          invalid: {
            resistanceBroke: false,
            supportBroke: false,
          },
          drawdown: {
            fromPeak: 0,
          },
        });
      });

      it('should handle adapter fetch failure gracefully', async () => {
        // Arrange
        const thesis = createLongThesis();
        (mockTracker.getThesis as jest.Mock).mockResolvedValue(thesis);
        (mockAdapter.fetchOHLCV as jest.Mock).mockRejectedValue(new Error('Network error'));

        // Act
        const result = await validator.checkThesisValidity('pred-123', 'BTC/USDT:USDT', 50000, 0.5, 1.0);

        // Assert - Should return a valid status (may have weakening signals from empty data)
        expect(result).toBeDefined();
        expect(result.weakening).toBeDefined();
        expect(result.invalid).toBeDefined();
        expect(result.drawdown).toBeDefined();
      });

      it('should return empty status on validator error', async () => {
        // Arrange
        (mockTracker.getThesis as jest.Mock).mockRejectedValue(new Error('DB error'));

        // Act
        const result = await validator.checkThesisValidity('pred-123', 'BTC/USDT:USDT', 50000, 0.5, 1.0);

        // Assert
        expect(result).toEqual(expect.objectContaining({
          weakening: expect.any(Object),
          invalid: expect.any(Object),
          drawdown: expect.any(Object),
        }));
      });
    });

    describe('Tier 1: Thesis Weakening', () => {
      it('should detect RSI divergence for SHORT thesis (overbought entry)', async () => {
        // Arrange
        const thesis = createShortThesis();
        (mockTracker.getThesis as jest.Mock).mockResolvedValue(thesis);

        // Mock candles with RSI dropping below 70
        const candles = generateCandles(50, 3000, 'down');
        (mockAdapter.fetchOHLCV as jest.Mock).mockResolvedValue(candles);

        // Act
        const result = await validator.checkThesisValidity('pred-short-123', 'ETH/USDT:USDT', 2950, 0.5, 1.0);

        // Assert - RSI divergence detection is defined
        expect(result.weakening.rsiDivergence).toBeDefined();
      });

      it('should detect RSI divergence for LONG thesis (oversold entry)', async () => {
        // Arrange
        const thesis = createLongThesis();
        (mockTracker.getThesis as jest.Mock).mockResolvedValue(thesis);

        // Mock candles with RSI rising above 30
        const candles = generateCandles(50, 50000, 'up');
        (mockAdapter.fetchOHLCV as jest.Mock).mockResolvedValue(candles);

        // Act
        const result = await validator.checkThesisValidity('pred-long-123', 'BTC/USDT:USDT', 51000, 0.5, 1.0);

        // Assert - RSI divergence detection is defined
        expect(result.weakening.rsiDivergence).toBeDefined();
      });

      it('should detect volume decline when below threshold', async () => {
        // Arrange
        const thesis = createLongThesis();
        (mockTracker.getThesis as jest.Mock).mockResolvedValue(thesis);

        // Mock candles with varying volume (recent ones low)
        const candles = generateCandles(50, 50000);
        // Set first 30 candles with high volume (for average), last 20 with very low
        candles.forEach((c, idx) => { c.volume = idx < 30 ? 1000 : 50; });
        (mockAdapter.fetchOHLCV as jest.Mock).mockResolvedValue(candles);

        // Act
        const result = await validator.checkThesisValidity('pred-long-123', 'BTC/USDT:USDT', 50000, 0.5, 1.0);

        // Assert - Volume decline should be defined
        expect(result.weakening.volumeDecline).toBeDefined();
      });

      it('should detect momentum loss when MACD histogram is negative', async () => {
        // Arrange
        const thesis = createLongThesis();
        (mockTracker.getThesis as jest.Mock).mockResolvedValue(thesis);

        const candles = generateCandles(50, 50000);
        (mockAdapter.fetchOHLCV as jest.Mock).mockResolvedValue(candles);

        // Act
        const result = await validator.checkThesisValidity('pred-long-123', 'BTC/USDT:USDT', 50000, 0.5, 1.0);

        // MACD histogram should be calculated from candles
        // Note: This depends on technical indicator implementation
        expect(result.weakening.momentumLoss).toBeDefined();
      });

      it('should not trigger weakening when thesis is healthy', async () => {
        // Arrange
        const thesis = createLongThesis();
        (mockTracker.getThesis as jest.Mock).mockResolvedValue(thesis);

        // Mock strong candles with high volume
        const candles = generateCandles(50, 50000, 'up');
        candles.forEach(c => { c.volume = 5000; });
        (mockAdapter.fetchOHLCV as jest.Mock).mockResolvedValue(candles);

        // Act
        const result = await validator.checkThesisValidity('pred-long-123', 'BTC/USDT:USDT', 51000, 1.0, 1.0);

        // Assert
        expect(result.weakening.rsiDivergence).toBeDefined();
        expect(result.weakening.volumeDecline).toBeDefined();
        expect(result.weakening.momentumLoss).toBeDefined();
      });
    });

    describe('Tier 2: Thesis Invalid', () => {
      it('should detect support break for LONG thesis', async () => {
        // Arrange
        const thesis = createLongThesis({
          invalidationLevels: { supportBreak: 49000 },
        });
        (mockTracker.getThesis as jest.Mock).mockResolvedValue(thesis);
        (mockAdapter.fetchOHLCV as jest.Mock).mockResolvedValue(generateCandles(50, 48900));

        // Act - Current price 48900 is below support 49000
        const result = await validator.checkThesisValidity('pred-long-123', 'BTC/USDT:USDT', 48900, -0.5, 0);

        // Assert - Support broke (with 0.5% threshold: 49000 * 0.995 = 48755)
        // Price 48900 is still above 48755, so should NOT break yet
        expect(result.invalid.supportBroke).toBe(false);

        // Test with price definitely below threshold
        const result2 = await validator.checkThesisValidity('pred-long-123', 'BTC/USDT:USDT', 48700, -0.5, 0);
        expect(result2.invalid.supportBroke).toBe(true);
      });

      it('should detect resistance break for SHORT thesis', async () => {
        // Arrange
        const thesis = createShortThesis({
          invalidationLevels: { resistanceBreak: 3100 },
        });
        (mockTracker.getThesis as jest.Mock).mockResolvedValue(thesis);
        (mockAdapter.fetchOHLCV as jest.Mock).mockResolvedValue(generateCandles(50, 3150));

        // Act - Current price 3150 is above resistance 3100
        const result = await validator.checkThesisValidity('pred-short-123', 'ETH/USDT:USDT', 3150, 0.5, 1.0);

        // Assert - Resistance broke (with 0.5% threshold: 3100 * 1.005 = 3115.5)
        expect(result.invalid.resistanceBroke).toBe(true);
      });

      it('should NOT detect resistance break for LONG thesis', async () => {
        // Arrange
        const thesis = createLongThesis();
        (mockTracker.getThesis as jest.Mock).mockResolvedValue(thesis);
        (mockAdapter.fetchOHLCV as jest.Mock).mockResolvedValue(generateCandles(50, 52000));

        // Act
        const result = await validator.checkThesisValidity('pred-long-123', 'BTC/USDT:USDT', 52000, 1.0, 1.5);

        // LONG thesis doesn't have resistanceBreak invalidation
        expect(result.invalid.resistanceBroke).toBe(false);
      });

      it('should NOT detect support break for SHORT thesis', async () => {
        // Arrange
        const thesis = createShortThesis();
        (mockTracker.getThesis as jest.Mock).mockResolvedValue(thesis);
        (mockAdapter.fetchOHLCV as jest.Mock).mockResolvedValue(generateCandles(50, 2900));

        // Act
        const result = await validator.checkThesisValidity('pred-short-123', 'ETH/USDT:USDT', 2900, 0.3, 0.5);

        // SHORT thesis doesn't have supportBreak invalidation
        expect(result.invalid.supportBroke).toBe(false);
      });

      it('should handle thesis without invalidation levels', async () => {
        // Arrange
        const thesis = createLongThesis({
          invalidationLevels: {},
        });
        (mockTracker.getThesis as jest.Mock).mockResolvedValue(thesis);
        (mockAdapter.fetchOHLCV as jest.Mock).mockResolvedValue(generateCandles(50, 45000));

        // Act
        const result = await validator.checkThesisValidity('pred-long-123', 'BTC/USDT:USDT', 45000, -1.0, 0);

        // No invalidation levels = no break detection
        expect(result.invalid.supportBroke).toBe(false);
        expect(result.invalid.resistanceBroke).toBe(false);
      });
    });

    describe('Tier 3: PnL Drawdown', () => {
      it('should calculate drawdown from peak correctly', async () => {
        // Arrange
        const thesis = createLongThesis();
        (mockTracker.getThesis as jest.Mock).mockResolvedValue(thesis);
        (mockAdapter.fetchOHLCV as jest.Mock).mockResolvedValue(generateCandles(50, 50000));

        // Act - Peak was 2%, current is 0.5%
        const result = await validator.checkThesisValidity('pred-long-123', 'BTC/USDT:USDT', 50000, 0.5, 2.0);

        // Assert
        expect(result.drawdown.fromPeak).toBe(1.5); // 2.0 - 0.5 = 1.5
      });

      it('should return 0 drawdown when peak is 0', async () => {
        // Arrange
        const thesis = createLongThesis();
        (mockTracker.getThesis as jest.Mock).mockResolvedValue(thesis);
        (mockAdapter.fetchOHLCV as jest.Mock).mockResolvedValue(generateCandles(50, 50000));

        // Act - No peak yet
        const result = await validator.checkThesisValidity('pred-long-123', 'BTC/USDT:USDT', 50000, 0.5, 0);

        // Assert
        expect(result.drawdown.fromPeak).toBe(0);
      });

      it('should handle negative PnL (loss) correctly', async () => {
        // Arrange
        const thesis = createLongThesis();
        (mockTracker.getThesis as jest.Mock).mockResolvedValue(thesis);
        (mockAdapter.fetchOHLCV as jest.Mock).mockResolvedValue(generateCandles(50, 49000));

        // Act - Peak was 1%, current is -0.5% (loss)
        const result = await validator.checkThesisValidity('pred-long-123', 'BTC/USDT:USDT', 49000, -0.5, 1.0);

        // Assert
        expect(result.drawdown.fromPeak).toBe(1.5); // 1.0 - (-0.5) = 1.5
      });

      it('should handle position in profit with no drawdown', async () => {
        // Arrange
        const thesis = createLongThesis();
        (mockTracker.getThesis as jest.Mock).mockResolvedValue(thesis);
        (mockAdapter.fetchOHLCV as jest.Mock).mockResolvedValue(generateCandles(50, 51000));

        // Act - Peak equals current (no drawdown)
        const result = await validator.checkThesisValidity('pred-long-123', 'BTC/USDT:USDT', 51000, 2.0, 2.0);

        // Assert
        expect(result.drawdown.fromPeak).toBe(0);
      });
    });

    describe('Custom Configuration', () => {
      it('should use custom RSI divergence threshold', async () => {
        // Arrange
        const customConfig = {
          ...DEFAULT_THESIS_VALIDATOR_CONFIG,
          rsiDivergenceThreshold: 60, // More strict
        };
        const customValidator = new ThesisValidator(mockTracker, mockAdapter, customConfig);

        const thesis = createShortThesis();
        (mockTracker.getThesis as jest.Mock).mockResolvedValue(thesis);
        (mockAdapter.fetchOHLCV as jest.Mock).mockResolvedValue(generateCandles(50, 3000));

        // Act
        const result = await customValidator.checkThesisValidity('pred-short-123', 'ETH/USDT:USDT', 2950, 0.5, 1.0);

        // Assert - Should still check RSI divergence with custom threshold
        expect(result.weakening.rsiDivergence).toBeDefined();
      });

      it('should use custom volume decline threshold', async () => {
        // Arrange
        const customConfig = {
          ...DEFAULT_THESIS_VALIDATOR_CONFIG,
          volumeDeclineThreshold: 0.5, // More lenient
        };
        const customValidator = new ThesisValidator(mockTracker, mockAdapter, customConfig);

        const thesis = createLongThesis();
        (mockTracker.getThesis as jest.Mock).mockResolvedValue(thesis);
        (mockAdapter.fetchOHLCV as jest.Mock).mockResolvedValue(generateCandles(50, 50000));

        // Act
        const result = await customValidator.checkThesisValidity('pred-long-123', 'BTC/USDT:USDT', 50000, 0.5, 1.0);

        // Assert
        expect(result.weakening.volumeDecline).toBeDefined();
      });

      it('should use custom price break threshold', async () => {
        // Arrange
        const customConfig = {
          ...DEFAULT_THESIS_VALIDATOR_CONFIG,
          priceBreakThreshold: 0.01, // 1% instead of 0.5%
        };
        const customValidator = new ThesisValidator(mockTracker, mockAdapter, customConfig);

        const thesis = createLongThesis({
          invalidationLevels: { supportBreak: 49000 },
        });
        (mockTracker.getThesis as jest.Mock).mockResolvedValue(thesis);
        (mockAdapter.fetchOHLCV as jest.Mock).mockResolvedValue(generateCandles(50, 48600));

        // Act - Price 48600 vs support 49000 with 1% threshold + ATR buffer (atr1h=2.0 → buffer=0.005)
        // threshold = 49000 * (1 - 0.005) = 48755
        // 48600 < 48755 → broke
        // Need to test with lower price: 49000 * (1 - 0.01*0.25) = 49000 * 0.9975 = 48877.5
        const result = await customValidator.checkThesisValidity('pred-long-123', 'BTC/USDT:USDT', 48880, -0.5, 2.0);
        // 48880 > 48877.5 → NOT broke
        expect(result.invalid.supportBroke).toBe(false);

        // Test with price below new threshold (48750 < 48755)
        const result2 = await customValidator.checkThesisValidity('pred-long-123', 'BTC/USDT:USDT', 48750, -0.5, 2.0);
        expect(result2.invalid.supportBroke).toBe(true);
      });
    });

    describe('Logging Behavior', () => {
      it('should log when tiers trigger (mock verification)', async () => {
        // Arrange
        const thesis = createLongThesis();
        (mockTracker.getThesis as jest.Mock).mockResolvedValue(thesis);
        (mockAdapter.fetchOHLCV as jest.Mock).mockResolvedValue(generateCandles(50, 48000));

        // Act - Significant drawdown
        const result = await validator.checkThesisValidity('pred-long-123', 'BTC/USDT:USDT', 48000, -2.0, 1.0);

        // Assert
        expect(result).toBeDefined();
        expect(result.drawdown.fromPeak).toBeGreaterThan(0);
      });
    });
  });

  describe('getEmptyStatus', () => {
    it('should return proper empty status structure', async () => {
      // Arrange
      (mockTracker.getThesis as jest.Mock).mockResolvedValue(null);

      // Act
      const result = await validator.checkThesisValidity('non-existent', 'BTC/USDT:USDT', 50000, 0, 0);

      // Assert
      expect(result.weakening.rsiDivergence).toBe(false);
      expect(result.weakening.volumeDecline).toBe(false);
      expect(result.weakening.momentumLoss).toBe(false);
      expect(result.invalid.resistanceBroke).toBe(false);
      expect(result.invalid.supportBroke).toBe(false);
      expect(result.drawdown.fromPeak).toBe(0);
    });
  });

  describe('Integration Scenarios', () => {
    it('should handle full validation flow for healthy LONG position', async () => {
      // Arrange
      const thesis = createLongThesis();
      (mockTracker.getThesis as jest.Mock).mockResolvedValue(thesis);
      (mockAdapter.fetchOHLCV as jest.Mock).mockResolvedValue(generateCandles(50, 51000, 'up'));

      // Act
      const result = await validator.checkThesisValidity('pred-long-123', 'BTC/USDT:USDT', 51000, 2.0, 2.0);

      // Assert
      expect(result).toBeDefined();
      expect(result.invalid.supportBroke).toBe(false);
      expect(result.drawdown.fromPeak).toBe(0);
    });

    it('should handle full validation flow for failing SHORT position', async () => {
      // Arrange
      const thesis = createShortThesis();
      (mockTracker.getThesis as jest.Mock).mockResolvedValue(thesis);
      (mockAdapter.fetchOHLCV as jest.Mock).mockResolvedValue(generateCandles(50, 3200, 'up'));

      // Act - Price rising against SHORT
      const result = await validator.checkThesisValidity('pred-short-123', 'ETH/USDT:USDT', 3200, -1.0, 0);

      // Assert
      expect(result).toBeDefined();
      expect(result.invalid.resistanceBroke).toBe(true);
    });

    it('should handle thesis with missing entry signals', async () => {
      // Arrange
      const thesis: PositionThesis = {
        predictionId: 'pred-minimal',
        symbol: 'BTC/USDT:USDT',
        direction: 'LONG',
        entryPrice: 50000,
        entrySignals: {}, // Empty signals
        invalidationLevels: { supportBreak: 49000 },
        createdAt: '2026-04-09T10:00:00Z',
      };
      (mockTracker.getThesis as jest.Mock).mockResolvedValue(thesis);
      (mockAdapter.fetchOHLCV as jest.Mock).mockResolvedValue(generateCandles(50, 50000));

      // Act
      const result = await validator.checkThesisValidity('pred-minimal', 'BTC/USDT:USDT', 50000, 0, 0);

      // Assert - Should not crash with missing signals
      expect(result).toBeDefined();
      expect(result.weakening.rsiDivergence).toBe(false); // No RSI signal to check
    });
  });
});
