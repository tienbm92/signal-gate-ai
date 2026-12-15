/**
 * Tests for L5 entry cascade integration.
 */

import { runCascade, runBatchCascade, runCascadeEnhanced } from '../cascadeEngine.js';
import { defaultEntryConfig } from '../config.js';
import { Direction } from '../../decision/types.js';
import type { MFRResult } from '../../market/types.js';

const mockMfr: MFRResult = {
    totalRisk: 0.3,
    label: 'MODERATE',
    adjustment: -0.5,
    evidence: [],
};

// gateScore=7.0 → technicalScore=70 (passes min_score=50, outside ban zone [50,60))
function validInput(overrides: Partial<Parameters<typeof runCascade>[0]> = {}): Parameters<typeof runCascade>[0] {
    return {
        prediction: {
            symbol: 'BTC/USDT',
            direction: Direction.LONG,
            confidence: 0.7,
            entryZone: { high: 105, low: 95 },
            invalidationLevel: 90,
            targetPrice: 120,
            thesisTtl: '60',
            reasoning: 'Test',
        },
        marketData: {
            price: 100,
            fearGreed: 25,
            btc4hChange: -2.0,
            volume24h: 5_000_000,
            atrPercent: 2.5,
            rsi: 55,
            volumeRatio: 2.0,
            srDistance: 3,
            gateScore: 7.0,
        },
        mfrResult: mockMfr,
        openPositions: 1,
        distilledRules: [],
        currentMarketDirection: 'BULLISH',
        signalType: 'OVERSOLD',
        config: defaultEntryConfig,
        ...overrides,
    };
}

describe('runCascade', () => {
    it('returns OrderReady when all tiers pass', () => {
        const result = runCascade(validInput());

        expect('side' in result).toBe(true);
        if ('side' in result) {
            expect(result.symbol).toBe('BTC/USDT');
            expect(result.side).toBe('BUY');
            expect(result.entryPrice).toBe(100);
            expect(result.stopLoss).toBe(90);
            expect(result.takeProfit).toBe(120);
            expect(result.tier).toBe(3);
            expect(result.reasoning).toContain('All 5 tiers passed');
        }
    });

    it('fails at Tier 0 when market conditions bad', () => {
        const result = runCascade(validInput({
            marketData: {
                price: 100,
                fearGreed: 5,        // Extreme fear (< 15 min)
                btc4hChange: -2.0,
                volume24h: 5_000_000,
                atrPercent: 2.5,
                rsi: 55,
                volumeRatio: 2.0,
                srDistance: 3,
                gateScore: 7.0,
            },
        }));

        expect('failedAt' in result).toBe(true);
        if ('failedAt' in result) {
            expect(result.failedAt).toBe(0);
            expect(result.reason).toContain('Extreme fear');
        }
    });

    it('fails at Tier 1 when technical score low', () => {
        const result = runCascade(validInput({
            marketData: {
                price: 100,
                fearGreed: 25,
                btc4hChange: -2.0,
                volume24h: 5_000_000,
                atrPercent: 2.5,
                rsi: 55,
                volumeRatio: 2.0,
                srDistance: 3,
                gateScore: 1.0,     // technicalScore=10 < min_score=50
            },
        }));

        expect('failedAt' in result).toBe(true);
        if ('failedAt' in result) {
            expect(result.failedAt).toBe(1);
            expect(result.reason).toContain('Technical score');
        }
    });

    it('fails at Tier 2 when max positions', () => {
        // gateScore=7.0 passes Tier 1 (technicalScore=70, outside ban zone)
        // openPositions=3 >= max_concurrent_positions=3 → fails Tier 2
        const result = runCascade(validInput({
            openPositions: 3,
        }));

        expect('failedAt' in result).toBe(true);
        if ('failedAt' in result) {
            expect(result.failedAt).toBe(2);
            expect(result.reason).toContain('Max positions');
        }
    });

    it('returns SELL side for SHORT prediction', () => {
        const result = runCascade(validInput({
            prediction: {
                symbol: 'ETH/USDT',
                direction: Direction.SHORT,
                confidence: 0.6,
                entryZone: { high: 205, low: 195 },
                invalidationLevel: 210,
                targetPrice: 180,
                thesisTtl: '60',
                reasoning: 'Test',
            },
            currentMarketDirection: 'BEARISH',
            marketData: {
                price: 200,
                fearGreed: 25,
                btc4hChange: -2.0,
                volume24h: 5_000_000,
                atrPercent: 2.5,
                rsi: 40,             // < 50 for SHORT (rsi_short_max=50)
                volumeRatio: 2.0,
                srDistance: 3,
                gateScore: 7.0,      // technicalScore=70, passes Tier 1
            },
        }));

        expect('side' in result).toBe(true);
        if ('side' in result) {
            expect(result.side).toBe('SELL');
        }
    });

    it('early exit: does not check later tiers after failure', () => {
        // Tier 0 fails -> should not even reach Tier 1
        const result = runCascade(validInput({
            marketData: {
                price: 100,
                fearGreed: 5,
                btc4hChange: -2.0,
                volume24h: 5_000_000,
                atrPercent: 2.5,
                rsi: 55,
                volumeRatio: 2.0,
                srDistance: 3,
                gateScore: 7.0,
            },
            openPositions: 5, // Would fail tier 2 too, but tier 0 should catch first
        }));

        expect('failedAt' in result).toBe(true);
        if ('failedAt' in result) {
            expect(result.failedAt).toBe(0);
        }
    });
});

describe('runBatchCascade', () => {
    it('processes multiple inputs', () => {
        const inputs = [
            validInput(),
            validInput({
                prediction: {
                    symbol: 'ETH/USDT',
                    direction: Direction.LONG,
                    confidence: 0.6,
                    entryZone: { high: 205, low: 195 },
                    invalidationLevel: 190,
                    targetPrice: 220,
                    thesisTtl: '60',
                    reasoning: 'Test',
                },
                marketData: {
                    price: 200,
                    fearGreed: 25,
                    btc4hChange: -2.0,
                    volume24h: 5_000_000,
                    atrPercent: 2.5,
                    rsi: 55,
                    volumeRatio: 2.0,
                    srDistance: 3,
                    gateScore: 7.0,
                },
                currentMarketDirection: 'BULLISH',
            }),
        ];

        const results = runBatchCascade(inputs);
        expect(results).toHaveLength(2);
        expect(results[0].symbol).toBe('BTC/USDT');
        expect(results[1].symbol).toBe('ETH/USDT');
    });

    it('returns empty array for empty input', () => {
        const results = runBatchCascade([]);
        expect(results).toHaveLength(0);
    });
});

describe('runCascadeEnhanced — legacy gate adjustments', () => {
  const validInput = () => ({
    prediction: {
      symbol: 'BTC/USDT',
      direction: Direction.LONG,
      confidence: 0.7,
      entryZone: { high: 105, low: 95 },
      invalidationLevel: 90,
      targetPrice: 120,
      thesisTtl: '60',
      reasoning: 'Test',
    },
    marketData: {
      price: 100, fearGreed: 50, btc4hChange: 0.02, volume24h: 50_000_000,
      atrPercent: 2.5, rsi: 55, volumeRatio: 2.0, srDistance: 3, gateScore: 7.0,
    },
    mfrResult: mockMfr,
    openPositions: 0,
    distilledRules: [],
    currentMarketDirection: 'BULLISH' as const,
    signalType: 'OVERSOLD',
    config: defaultEntryConfig,
  });

  it('blocks entry when isCounterTrendBlock is true', () => {
    const result = runCascadeEnhanced({
      ...validInput(),
      adjustments: { isCounterTrendBlock: true },
    });
    expect(result).toHaveProperty('failedAt', 0);
  });

  it('blocks entry when btcDoubleOversold is true', () => {
    const result = runCascadeEnhanced({
      ...validInput(),
      adjustments: { btcDoubleOversold: true },
    });
    expect(result).toHaveProperty('failedAt', 0);
  });

  it('blocks entry when volumeDecline is true', () => {
    const result = runCascadeEnhanced({
      ...validInput(),
      adjustments: { volumeDecline: true },
    });
    expect(result).toHaveProperty('failedAt', 0);
  });

  it('applies winrateAdjustment to tier1 min_score', () => {
    const input = validInput();
    input.config.tier1.min_score = 50;
    const result = runCascadeEnhanced({
      ...input,
      adjustments: { winrateAdjustment: 15 },
    });
    // score=70 → min_score=50+15=65 → should pass
    expect(result).toHaveProperty('tier', 3);
  });

  it('applies perfBoost to tier1 min_score', () => {
    const input = validInput();
    input.config.tier1.min_score = 50;
    const result = runCascadeEnhanced({
      ...input,
      adjustments: { perfBoost: 20, gateThresholdAdjustment: 5 },
    });
    // score=70 → min_score=50+20+5=75 → should fail
    expect(result).toHaveProperty('failedAt', 1);
  });

  it('uses thresholdAgentFloor when higher than calculated', () => {
    const input = validInput();
    input.config.tier1.min_score = 50;
    const result = runCascadeEnhanced({
      ...input,
      adjustments: { thresholdAgentFloor: 75 },
    });
    // score=70 → floor=75 → should fail
    expect(result).toHaveProperty('failedAt', 1);
  });

  it('passes without adjustments', () => {
    const result = runCascadeEnhanced({ ...validInput(), adjustments: {} });
    expect(result).toHaveProperty('tier', 3);
  });
});
