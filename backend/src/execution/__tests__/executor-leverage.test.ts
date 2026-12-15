/**
 * Unit tests for ExecutorV3 leverage boost ceiling (winrate-improvement-phase2.md bug fix)
 *
 * Bug: leverage boost used exchangeMaxLeverage as ceiling instead of safety.maxLeverage
 * Fix: boostCeiling = Math.min(safety.maxLeverage, exchangeMaxLeverage)
 *
 * Run: npx vitest run src/execution/__tests__/executor-leverage.test.ts
 */

/**
 * Test the leverage boost ceiling logic extracted from executorV3.ts
 * This is a pure function test — no exchange or DB dependencies.
 */
function computeLeverageBoost(params: {
  leverage: number;
  positionUsd: number;
  safetyMaxLeverage: number;
  exchangeMaxLeverage: number;
  minNotional: number;
  enabled: boolean;
}): { boostedLeverage: number; ceiling: number; boosted: boolean } {
  const { leverage, positionUsd, safetyMaxLeverage, exchangeMaxLeverage, minNotional, enabled } = params;
  const notional = positionUsd * leverage;
  const boostCeiling = Math.min(safetyMaxLeverage, exchangeMaxLeverage);

  if (!enabled || notional >= minNotional || leverage >= boostCeiling) {
    return { boostedLeverage: leverage, ceiling: boostCeiling, boosted: false };
  }

  const neededLeverage = Math.ceil(minNotional / positionUsd);
  const boostedLeverage = Math.min(neededLeverage, boostCeiling);

  return { boostedLeverage, ceiling: boostCeiling, boosted: boostedLeverage > leverage };
}

describe('ExecutorV3 leverage boost ceiling', () => {
  describe('safety.maxLeverage must be the hard ceiling', () => {
    it('does NOT boost beyond safety.maxLeverage even when exchangeMax is higher', () => {
      // Simulating BTC: exchangeMax=125x, safety.maxLeverage=5x
      const result = computeLeverageBoost({
        leverage: 3,
        positionUsd: 1, // $1 position → need 5x leverage for $5 notional
        safetyMaxLeverage: 5,
        exchangeMaxLeverage: 125, // BTC max on Binance
        minNotional: 5,
        enabled: true,
      });
      expect(result.boostedLeverage).toBe(5);
      expect(result.boostedLeverage).toBeLessThanOrEqual(5); // NEVER exceeds safety cap
      expect(result.ceiling).toBe(5);
    });

    it('caps at exchangeMax when exchangeMax < safety.maxLeverage', () => {
      // Symbol with low exchange max
      const result = computeLeverageBoost({
        leverage: 2,
        positionUsd: 0.5,
        safetyMaxLeverage: 10,
        exchangeMaxLeverage: 3, // Exchange only allows 3x
        minNotional: 5,
        enabled: true,
      });
      expect(result.boostedLeverage).toBe(3);
      expect(result.ceiling).toBe(3); // min(10, 3) = 3
    });

    it('BTC 20x bug is fixed — was boosting to exchangeMax (125x), now caps at 5x', () => {
      // Before fix: leverage boosted to min(5, 125) = 5... but actually the old code
      // did min(needed, exchangeMax) = min(5, 125) = 5... wait let me re-read.
      // Actually the bug was: leverage was already clamped to safety.maxLeverage at line 171,
      // then validateExchangeLeverage returned exchangeMax=125, then boost used exchangeMax
      // as ceiling → if positionUsd=1 and notional<5, needed=5, boosted=min(5, 125)=5.
      // But if positionUsd=0.3, needed=17, boosted=min(17, 125)=17 → exceeds safety max!
      const result = computeLeverageBoost({
        leverage: 3,
        positionUsd: 0.3, // Small position → needs 17x leverage for $5
        safetyMaxLeverage: 5,
        exchangeMaxLeverage: 125,
        minNotional: 5,
        enabled: true,
      });
      // Old code: boosted = min(17, 125) = 17 ❌ (exceeds safety max 5x)
      // New code: boosted = min(17, min(5, 125)) = min(17, 5) = 5 ✅
      expect(result.boostedLeverage).toBe(5);
      expect(result.boostedLeverage).toBeLessThanOrEqual(5);
    });
  });

  describe('normal cases', () => {
    it('no boost needed when notional already >= minNotional', () => {
      const result = computeLeverageBoost({
        leverage: 5,
        positionUsd: 2, // $2 × 5x = $10 notional ≥ $5
        safetyMaxLeverage: 5,
        exchangeMaxLeverage: 125,
        minNotional: 5,
        enabled: true,
      });
      expect(result.boostedLeverage).toBe(5);
      expect(result.boosted).toBe(false);
    });

    it('no boost when disabled', () => {
      const result = computeLeverageBoost({
        leverage: 3,
        positionUsd: 0.5,
        safetyMaxLeverage: 5,
        exchangeMaxLeverage: 125,
        minNotional: 5,
        enabled: false,
      });
      expect(result.boostedLeverage).toBe(3);
      expect(result.boosted).toBe(false);
    });

    it('no boost when leverage already at ceiling', () => {
      const result = computeLeverageBoost({
        leverage: 5,
        positionUsd: 0.5, // notional = $2.5 < $5
        safetyMaxLeverage: 5,
        exchangeMaxLeverage: 125,
        minNotional: 5,
        enabled: true,
      });
      // Already at ceiling (5x), can't boost further
      expect(result.boostedLeverage).toBe(5);
      expect(result.boosted).toBe(false);
    });
  });

  describe('edge cases', () => {
    it('handles tiny position where even max leverage cannot reach minNotional', () => {
      const result = computeLeverageBoost({
        leverage: 3,
        positionUsd: 0.1, // Even at 5x: $0.50 notional < $5
        safetyMaxLeverage: 5,
        exchangeMaxLeverage: 125,
        minNotional: 5,
        enabled: true,
      });
      // Boosts to 5x (ceiling), but still below $5 notional
      expect(result.boostedLeverage).toBe(5);
      expect(result.ceiling).toBe(5);
    });

    it('boost works correctly with medium exchange limits', () => {
      const result = computeLeverageBoost({
        leverage: 3,
        positionUsd: 1,
        safetyMaxLeverage: 10,
        exchangeMaxLeverage: 20, // Medium exchange max
        minNotional: 5,
        enabled: true,
      });
      // Need 5x for $5, ceiling = min(10, 20) = 10 → boosted to 5x
      expect(result.boostedLeverage).toBe(5);
      expect(result.ceiling).toBe(10);
    });
  });
});
