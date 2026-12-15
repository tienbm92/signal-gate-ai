/**
 * SignalDataExtractor — Extract SignalDataContext from MarketBrief for scoring engine
 * Phase 3: Unification - Bridge scoringEngine vào scanner
 * 
 * Map MarketBrief fields → SignalDataContext
 * Extract from: indicators, marketContext, recentCandles, btcReference
 */

import type { MarketBrief } from '../types/market';
import type { SignalDataContext } from '../domains/signal/evidence';

/**
 * Extract SignalDataContext from MarketBrief
 * Maps available fields from MarketBrief to SignalDataContext interface
 */
export function extractSignalDataContext(brief: MarketBrief): SignalDataContext {
  const ind = brief.indicators;
  const macd = ind?.macd;

  // Extract multi-timeframe signals
  const tf15mSignal = brief.multiTf?.find(tf => tf.timeframe === '15m')?.trend;
  const tf1hSignal = brief.multiTf?.find(tf => tf.timeframe === '1h')?.trend;
  const tf4hSignal = brief.multiTf?.find(tf => tf.timeframe === '4h')?.trend;

  // Extract current price from recent candles
  const recentCandles = brief.recentCandles || [];
  const price = recentCandles.length > 0 ? recentCandles[recentCandles.length - 1].close : 0;

  // Extract symbol direction from suggestedDirection
  const symbolDirection = brief.suggestedDirection === 'LONG' ? 'BULLISH' : 
                          brief.suggestedDirection === 'SHORT' ? 'BEARISH' : undefined;

  // Extract BTC change 4h from btcReference
  const btcChange4h = brief.btcReference?.change4h;

  // Calculate volume from recent candles if available
  const volume24hUsd = recentCandles.length > 0 
    ? recentCandles.reduce((sum, c) => sum + (c.volume || 0), 0)
    : 0;

  // Calculate volume average (simple average of recent candles)
  const volumeAvg20 = recentCandles.length > 0
    ? volume24hUsd / recentCandles.length
    : 0;

  return {
    // Indicators
    rsi: ind?.rsi || 50,
    macdLine: macd?.line || 0,
    macdSignal: macd?.signal || 0,
    macdHistogram: macd?.histogram || 0,
    volume: volume24hUsd,
    volumeAvg20,
    price,
    ema50: ind?.ema50 || 0,
    ema200: ind?.ema200 || 0,
    
    // ADX (from indicators)
    adx14: ind?.adx,
    
    // ATR (from indicators)
    atr14Pct: ind?.atrPercent,
    
    // Multi-timeframe signals
    tf15mSignal,
    tf1hSignal,
    tf4hSignal,
    
    // BTC change
    btcChange4h,
    
    // Symbol direction
    symbolDirection,
    
    // Funding rate from marketContext
    fundingRate: brief.marketContext?.fundingRate,
  };
}
