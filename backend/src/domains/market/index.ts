/**
 * Market Domain Orchestrator.
 *
 * Combines L1 (MFR) + L2 (Direction) → MarketState.
 * Provides buildMarketBrief for L4 Decision consumption.
 *
 * Source: docs/architecture/domains/market.md
 */

import { assessMarketRegime } from './marketRegime.js';
import { assessMarketDirection } from './marketDirection.js';
import type { MarketDataContext } from './evidence/index.js';
import type { DirectionContext } from './direction/evidence/index.js';
import type { MFRConfig, DirectionConfig } from './config.js';
import type { MarketState, MarketBrief } from './types.js';

export interface MarketDomainInput {
  marketData: MarketDataContext & DirectionContext;
  mfrConfig: MFRConfig;
  directionConfig: DirectionConfig;
}

/**
 * Full market assessment: regime risk + direction.
 */
export function assessMarket(input: MarketDomainInput): MarketState {
  const risk = assessMarketRegime(input.marketData, input.mfrConfig);
  const direction = assessMarketDirection(input.marketData, input.directionConfig);
  return { risk, direction };
}

/**
 * Build MarketBrief from market data (for L4 Decision consumption).
 */
export function buildMarketBrief(data: MarketDataContext & DirectionContext): MarketBrief {
  const direction = assessMarketDirection(data, {
    evidence: {
      btc_ema: { weight: 0.25 },
      btc_4h_change: { weight: 0.20 },
      rsi_momentum: { weight: 0.20 },
      orderbook_imbalance: { weight: 0.15 },
      funding_rate: { weight: 0.10 },
    },
    thresholds: { conflict_min: 0.45, neutral_max: 0.15, signal_min: 0.35 },
  });

  return {
    volumeRatio: data.volumeRatio,
    ema50: data.ema50,
    ema200: data.ema200,
    distEma50: data.ema50 > 0 ? Math.abs(data.price - data.ema50) / data.price : 0,
    distEma200: data.ema200 > 0 ? Math.abs(data.price - data.ema200) / data.price : 0,
    adx: { '15m': 0, '1h': data.adx1h, '4h': data.adx4h },
    trendBias: direction.label === 'BULLISH' ? 'BULLISH' : direction.label === 'BEARISH' ? 'BEARISH' : 'NEUTRAL',
    atr: { '15m': 0, '1h': data.atr1h, '4h': 0 },
  };
}

// Re-export
export { MFRConfig, DirectionConfig, MarketDataCacheConfig } from './config.js';
export * from './types.js';
export { noisyOr, noisyOrIndependent } from './noisyOr.js';
