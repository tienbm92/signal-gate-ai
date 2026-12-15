import {
  computeEdge,
  hardCancel,
  buildEntryFactors,
  buildExecutorFactors,
  buildPositionFactors,
  confidenceToBaseEdge,
  calculateMinEdge,
  MIN_EDGE,
  type EdgeContext,
  type EdgeFactor,
} from '../edgeCalculator';

describe('edgeCalculator - Core Functions', () => {
  describe('confidenceToBaseEdge', () => {
    it('should return numeric confidence when provided and valid', () => {
      expect(confidenceToBaseEdge('HIGH', 0.80)).toBe(0.80);
      expect(confidenceToBaseEdge('MEDIUM', 0.65)).toBe(0.65);
      expect(confidenceToBaseEdge('LOW', 0.55)).toBe(0.55);
    });

    it('should clamp numeric confidence to [0.50, 0.90]', () => {
      expect(confidenceToBaseEdge('HIGH', 0.95)).toBe(0.90);
      expect(confidenceToBaseEdge('LOW', 0.30)).toBe(0.50);
      expect(confidenceToBaseEdge('MEDIUM', 1.0)).toBe(0.90);
      expect(confidenceToBaseEdge('HIGH', 0.40)).toBe(0.50);
    });

    it('should fallback to text confidence when numeric is null', () => {
      expect(confidenceToBaseEdge('HIGH')).toBe(0.75);
      expect(confidenceToBaseEdge('MEDIUM')).toBe(0.62);
      expect(confidenceToBaseEdge('LOW')).toBe(0.52);
    });

    it('should fallback to text confidence when numeric is NaN', () => {
      expect(confidenceToBaseEdge('HIGH', NaN)).toBe(0.75);
      expect(confidenceToBaseEdge('MEDIUM', NaN)).toBe(0.62);
      expect(confidenceToBaseEdge('LOW', NaN)).toBe(0.52);
    });

    it('should fallback to text confidence when numeric is undefined', () => {
      expect(confidenceToBaseEdge('HIGH', undefined)).toBe(0.75);
      expect(confidenceToBaseEdge('MEDIUM', undefined)).toBe(0.62);
      expect(confidenceToBaseEdge('LOW', undefined)).toBe(0.52);
    });
  });

  describe('computeEdge', () => {
    it('should return proceed decision when edge >= minEdge and retention >= 0.99', () => {
      const context: EdgeContext = { baseEdge: 0.80 };
      const factors: EdgeFactor[] = [
        { name: 'factor1', value: 1.0, reason: 'test' },
      ];

      const result = computeEdge(context, factors);

      expect(result.decision).toBe('proceed');
      expect(result.baseEdge).toBe(0.80);
      expect(result.computedEdge).toBeCloseTo(0.80, 3);
      expect(result.edgeRetention).toBe(1.0);
      expect(result.sizeRatio).toBeCloseTo(0.80, 3);
    });

    it('should return cancel decision when edge < minEdge', () => {
      const context: EdgeContext = { baseEdge: 0.20, minEdge: 0.25 };
      const factors: EdgeFactor[] = [
        { name: 'factor1', value: 1.0, reason: 'test' },
      ];

      const result = computeEdge(context, factors);

      expect(result.decision).toBe('cancel');
      expect(result.computedEdge).toBeCloseTo(0.20, 3);
    });

    it('should return size_reduced decision when retention < 0.99', () => {
      const context: EdgeContext = { baseEdge: 0.80 };
      const factors: EdgeFactor[] = [
        { name: 'factor1', value: 0.95, reason: 'test' },
      ];

      const result = computeEdge(context, factors);

      expect(result.decision).toBe('size_reduced');
      expect(result.edgeRetention).toBeCloseTo(0.95, 3);
    });

    it('should use default MIN_EDGE when minEdge not provided', () => {
      const context: EdgeContext = { baseEdge: 0.80 };
      const factors: EdgeFactor[] = [
        { name: 'factor1', value: 1.0, reason: 'test' },
      ];

      const result = computeEdge(context, factors);

      expect(result.decision).toBe('proceed');
      expect(result.computedEdge).toBeCloseTo(0.80, 3);
    });

    it('should handle empty factors array', () => {
      const context: EdgeContext = { baseEdge: 0.80 };
      const factors: EdgeFactor[] = [];

      const result = computeEdge(context, factors);

      expect(result.decision).toBe('proceed');
      expect(result.edgeRetention).toBe(1.0);
      expect(result.computedEdge).toBe(0.80);
    });

    it('should handle custom minEdge', () => {
      const context: EdgeContext = { baseEdge: 0.20, minEdge: 0.30 };
      const factors: EdgeFactor[] = [
        { name: 'factor1', value: 1.0, reason: 'test' },
      ];

      const result = computeEdge(context, factors);

      expect(result.decision).toBe('cancel');
      expect(result.computedEdge).toBeCloseTo(0.20, 3);
    });
  });

  describe('calculateMinEdge', () => {
    it('should return MIN_EDGE for unknown regime type', () => {
      const result = calculateMinEdge('UNKNOWN_REGIME');
      expect(result).toBe(MIN_EDGE);
    });

    it('should return MIN_EDGE for undefined regime', () => {
      const result = calculateMinEdge(undefined);
      expect(result).toBe(MIN_EDGE);
    });
  });

  describe('hardCancel', () => {
    it('should return cancel decision with zero edge', () => {
      const result = hardCancel(0.80, 'Test reason');

      expect(result.decision).toBe('cancel');
      expect(result.baseEdge).toBe(0.80);
      expect(result.computedEdge).toBe(0);
      expect(result.edgeRetention).toBe(0);
      expect(result.sizeRatio).toBe(0);
      expect(result.factors).toHaveLength(1);
      expect(result.factors[0].name).toBe('hard_cancel');
      expect(result.factors[0].value).toBe(0);
      expect(result.factors[0].reason).toBe('Test reason');
    });

    it('should use custom factor name', () => {
      const result = hardCancel(0.75, 'Custom cancel', 'custom_factor');

      expect(result.factors[0].name).toBe('custom_factor');
    });
  });

  describe('buildEntryFactors', () => {
    it('should build factors for LONG direction', () => {
      const factors = buildEntryFactors({
        btcRsi4h: 60,
        btcRsi1h: 58,
        btcRsi15m: 52,
        direction: 'LONG',
        priceInZone: true,
        priceNearZone: false,
        invalidationProximity: 0.05,
        mfrScore: 0.3,
      });

      expect(factors.length).toBeGreaterThan(0);
      expect(factors.some(f => f.name === 'btc_4h_trend')).toBe(true);
      expect(factors.some(f => f.name === 'btc_1h_trend')).toBe(true);
      expect(factors.some(f => f.name === 'btc_15m_pullback')).toBe(true);
      expect(factors.some(f => f.name === 'price_zone')).toBe(true);
      expect(factors.some(f => f.name === 'invalidation_proximity')).toBe(true);
      expect(factors.some(f => f.name === 'mfr_risk')).toBe(true);
    });

    it('should build factors for SHORT direction', () => {
      const factors = buildEntryFactors({
        btcRsi4h: 40,
        btcRsi1h: 42,
        btcRsi15m: 45,
        direction: 'SHORT',
        priceInZone: false,
        priceNearZone: true,
        invalidationProximity: 0.02,
        mfrScore: null,
      });

      expect(factors.length).toBeGreaterThan(0);
      const priceZone = factors.find(f => f.name === 'price_zone');
      expect(priceZone).toBeDefined();
      expect(priceZone!.value).toBe(0.85);
    });

    it('should handle null RSI values', () => {
      const factors = buildEntryFactors({
        btcRsi4h: null,
        btcRsi1h: null,
        btcRsi15m: null,
        direction: 'LONG',
        priceInZone: true,
        priceNearZone: false,
        invalidationProximity: 0.05,
        mfrScore: null,
      });

      const trend4h = factors.find(f => f.name === 'btc_4h_trend');
      expect(trend4h).toBeDefined();
      expect(trend4h!.value).toBe(0.95);
    });

    it('should handle extreme invalidation proximity', () => {
      const factors = buildEntryFactors({
        btcRsi4h: 55,
        btcRsi1h: 55,
        btcRsi15m: 55,
        direction: 'LONG',
        priceInZone: true,
        priceNearZone: false,
        invalidationProximity: 0.005,
        mfrScore: null,
      });

      const invalidation = factors.find(f => f.name === 'invalidation_proximity');
      expect(invalidation).toBeDefined();
      expect(invalidation!.value).toBe(0.10);
    });

    it('should handle price outside zone', () => {
      const factors = buildEntryFactors({
        btcRsi4h: 55,
        btcRsi1h: 55,
        btcRsi15m: 55,
        direction: 'LONG',
        priceInZone: false,
        priceNearZone: false,
        invalidationProximity: 0.05,
        mfrScore: null,
      });

      const priceZone = factors.find(f => f.name === 'price_zone');
      expect(priceZone).toBeDefined();
      expect(priceZone!.value).toBe(0.75);
    });

    it('should handle LONG with bearish BTC RSI across timeframes', () => {
      const factors = buildEntryFactors({
        btcRsi4h: 40,
        btcRsi1h: 40,
        btcRsi15m: 40,
        direction: 'LONG',
        priceInZone: true,
        priceNearZone: false,
        invalidationProximity: 0.05,
        mfrScore: null,
      });

      const trend4h = factors.find(f => f.name === 'btc_4h_trend');
      expect(trend4h).toBeDefined();
      expect(trend4h!.value).toBe(0.70);

      const trend1h = factors.find(f => f.name === 'btc_1h_trend');
      expect(trend1h).toBeDefined();
      expect(trend1h!.value).toBe(0.80);

      const pullback15m = factors.find(f => f.name === 'btc_15m_pullback');
      expect(pullback15m).toBeDefined();
      expect(pullback15m!.value).toBe(0.90);
    });

    it('should handle SHORT with bullish BTC RSI across timeframes', () => {
      const factors = buildEntryFactors({
        btcRsi4h: 60,
        btcRsi1h: 60,
        btcRsi15m: 60,
        direction: 'SHORT',
        priceInZone: true,
        priceNearZone: false,
        invalidationProximity: 0.05,
        mfrScore: null,
      });

      const trend4h = factors.find(f => f.name === 'btc_4h_trend');
      expect(trend4h).toBeDefined();
      expect(trend4h!.value).toBe(0.70);

      const trend1h = factors.find(f => f.name === 'btc_1h_trend');
      expect(trend1h).toBeDefined();
      expect(trend1h!.value).toBe(0.80);

      const pullback15m = factors.find(f => f.name === 'btc_15m_pullback');
      expect(pullback15m).toBeDefined();
      expect(pullback15m!.value).toBe(0.90);
    });

    it('should handle neutral BTC RSI for both directions', () => {
      const factorsLong = buildEntryFactors({
        btcRsi4h: 50,
        btcRsi1h: 50,
        btcRsi15m: 50,
        direction: 'LONG',
        priceInZone: true,
        priceNearZone: false,
        invalidationProximity: 0.05,
        mfrScore: null,
      });

      const trend4hLong = factorsLong.find(f => f.name === 'btc_4h_trend');
      expect(trend4hLong!.value).toBe(0.90);

      const trend1hLong = factorsLong.find(f => f.name === 'btc_1h_trend');
      expect(trend1hLong!.value).toBe(0.95);

      const factorsShort = buildEntryFactors({
        btcRsi4h: 50,
        btcRsi1h: 50,
        btcRsi15m: 50,
        direction: 'SHORT',
        priceInZone: true,
        priceNearZone: false,
        invalidationProximity: 0.05,
        mfrScore: null,
      });

      const trend4hShort = factorsShort.find(f => f.name === 'btc_4h_trend');
      expect(trend4hShort!.value).toBe(0.90);

      const trend1hShort = factorsShort.find(f => f.name === 'btc_1h_trend');
      expect(trend1hShort!.value).toBe(0.95);
    });

    it('should handle SHORT with bearish 15m pullback (non-bullish)', () => {
      const factors = buildEntryFactors({
        btcRsi4h: 50,
        btcRsi1h: 50,
        btcRsi15m: 40,
        direction: 'SHORT',
        priceInZone: true,
        priceNearZone: false,
        invalidationProximity: 0.05,
        mfrScore: null,
      });

      const pullback15m = factors.find(f => f.name === 'btc_15m_pullback');
      expect(pullback15m).toBeDefined();
      expect(pullback15m!.value).toBe(1.0);
    });
  });

  describe('buildExecutorFactors', () => {
    it('should build factors with small price delta', () => {
      const factors = buildExecutorFactors({
        priceDelta: 0.005,
        btcMove15m: 0.008,
        invalidationProximity: 0.05,
      });

      expect(factors.length).toBeGreaterThan(0);
      const priceDelta = factors.find(f => f.name === 'price_delta');
      expect(priceDelta).toBeDefined();
      expect(priceDelta!.value).toBe(1.0);
    });

    it('should build factors with large price delta', () => {
      const factors = buildExecutorFactors({
        priceDelta: 0.04,
        btcMove15m: 0.03,
        invalidationProximity: 0.02,
      });

      const priceDelta = factors.find(f => f.name === 'price_delta');
      expect(priceDelta).toBeDefined();
      expect(priceDelta!.value).toBe(0.60);

      const btcMove = factors.find(f => f.name === 'btc_sudden_move');
      expect(btcMove).toBeDefined();
      expect(btcMove!.value).toBe(0.50);
    });

    it('should handle extreme invalidation proximity', () => {
      const factors = buildExecutorFactors({
        priceDelta: 0.01,
        btcMove15m: 0.01,
        invalidationProximity: 0.008,
      });

      const invalidation = factors.find(f => f.name === 'invalidation_proximity');
      expect(invalidation).toBeDefined();
      expect(invalidation!.value).toBe(0.10);
    });
  });

  describe('buildPositionFactors', () => {
    it('should build factors for healthy position', () => {
      const factors = buildPositionFactors({
        thesisIntact: true,
        macdDivergence: false,
        volumeDecline: false,
        rsiDivergence: false,
        slProximity: 0.10,
        btcReversed: false,
        hoursSinceEntry: 2,
        pnlPercent: 5,
      });

      expect(factors.length).toBeGreaterThan(0);
      expect(factors.some(f => f.name === 'thesis_health')).toBe(true);
      expect(factors.some(f => f.name === 'time_decay')).toBe(true);
      expect(factors.some(f => f.name === 'pnl_confirm')).toBe(true);
    });

    it('should build factors for position with issues', () => {
      const factors = buildPositionFactors({
        thesisIntact: false,
        macdDivergence: true,
        volumeDecline: true,
        rsiDivergence: true,
        slProximity: 0.02,
        btcReversed: true,
        hoursSinceEntry: 10,
        pnlPercent: -3,
      });

      const thesis = factors.find(f => f.name === 'thesis_health');
      expect(thesis).toBeDefined();
      expect(thesis!.value).toBe(0.30);

      const macd = factors.find(f => f.name === 'macd_divergence');
      expect(macd).toBeDefined();
      expect(macd!.value).toBe(0.80);

      const volume = factors.find(f => f.name === 'volume_decline');
      expect(volume).toBeDefined();
      expect(volume!.value).toBe(0.85);

      const rsi = factors.find(f => f.name === 'rsi_divergence');
      expect(rsi).toBeDefined();
      expect(rsi!.value).toBe(0.75);

      const sl = factors.find(f => f.name === 'sl_proximity');
      expect(sl).toBeDefined();
      expect(sl!.value).toBe(0.70);

      const btc = factors.find(f => f.name === 'btc_reversal');
      expect(btc).toBeDefined();
      expect(btc!.value).toBe(0.50);
    });

    it('should handle time decay correctly', () => {
      const factors1h = buildPositionFactors({
        thesisIntact: true,
        macdDivergence: false,
        volumeDecline: false,
        rsiDivergence: false,
        slProximity: 0.10,
        btcReversed: false,
        hoursSinceEntry: 1,
        pnlPercent: 0,
      });

      const factors10h = buildPositionFactors({
        thesisIntact: true,
        macdDivergence: false,
        volumeDecline: false,
        rsiDivergence: false,
        slProximity: 0.10,
        btcReversed: false,
        hoursSinceEntry: 10,
        pnlPercent: 0,
      });

      const decay1h = factors1h.find(f => f.name === 'time_decay');
      const decay10h = factors10h.find(f => f.name === 'time_decay');

      expect(decay1h).toBeDefined();
      expect(decay10h).toBeDefined();
      expect(decay10h!.value).toBeLessThan(decay1h!.value);
    });

    it('should handle very close to stop loss', () => {
      const factors = buildPositionFactors({
        thesisIntact: true,
        macdDivergence: false,
        volumeDecline: false,
        rsiDivergence: false,
        slProximity: 0.005,
        btcReversed: false,
        hoursSinceEntry: 1,
        pnlPercent: 0,
      });

      const sl = factors.find(f => f.name === 'sl_proximity');
      expect(sl).toBeDefined();
      expect(sl!.value).toBe(0.40);
    });

    it('should handle positive pnl confirmation', () => {
      const factors = buildPositionFactors({
        thesisIntact: true,
        macdDivergence: false,
        volumeDecline: false,
        rsiDivergence: false,
        slProximity: 0.10,
        btcReversed: false,
        hoursSinceEntry: 1,
        pnlPercent: 2,
      });

      const pnl = factors.find(f => f.name === 'pnl_confirm');
      expect(pnl).toBeDefined();
      expect(pnl!.value).toBe(1.0);
    });

    it('should handle small loss pnl confirmation', () => {
      const factors = buildPositionFactors({
        thesisIntact: true,
        macdDivergence: false,
        volumeDecline: false,
        rsiDivergence: false,
        slProximity: 0.10,
        btcReversed: false,
        hoursSinceEntry: 1,
        pnlPercent: -1.5,
      });

      const pnl = factors.find(f => f.name === 'pnl_confirm');
      expect(pnl).toBeDefined();
      expect(pnl!.value).toBe(0.85);
    });
  });
});
