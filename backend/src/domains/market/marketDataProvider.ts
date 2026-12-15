/**
 * Market Data Provider — Shared module for all workers.
 *
 * Extracted from entryWorker.getMarketTrendContext().
 * Provides: F&G Index, BTC trend detection, market context assembly.
 *
 * Used by: entryWorker, positionWorker, scannerWorker, slGuardian
 */

import { logInfo, logWarn } from '../../observation/logger';

// ─── Types ──────────────────────────────────────────────────────────────────

export interface BtcTrendResult {
  btcTrend: 'BULLISH' | 'BEARISH' | 'SIDEWAYS' | 'UNKNOWN';
  change4h: number; // decimal (0.05 = 5%)
}

export interface FearGreedResult {
  fearGreed: number;   // 0-100
  source: string;      // 'alternative.me' | 'cnbc' | 'default'
}

export interface MarketTrendContext {
  btcTrend: string;
  fearGreed: number;
  regime?: MarketRegime;
  directionProb?: { probBullish: number; probBearish: number };
}

// ─── Lazy import types ──────────────────────────────────────────────────────

import type { MarketRegime } from '../../market/marketRegimeDetector';

// ─── Pure Functions ─────────────────────────────────────────────────────────

/**
 * Detect BTC trend from 4h candle data.
 * Pure — no side effects, no API calls.
 */
export function detectBtcTrend(btcCandles: Array<{ close: number }>): BtcTrendResult {
  if (btcCandles.length < 20) {
    return { btcTrend: 'UNKNOWN', change4h: 0 };
  }

  const currentPrice = btcCandles[btcCandles.length - 1].close;
  const price20ago = btcCandles[btcCandles.length - 20].close;
  const change4h = (currentPrice - price20ago) / price20ago;

  let btcTrend: BtcTrendResult['btcTrend'];
  if (change4h > 0.05) {
    btcTrend = 'BULLISH';
  } else if (change4h < -0.05) {
    btcTrend = 'BEARISH';
  } else {
    btcTrend = 'SIDEWAYS';
  }

  return { btcTrend, change4h };
}

// ─── Async Functions ────────────────────────────────────────────────────────

/**
 * Fetch Fear & Greed Index with 3-source fallback chain.
 * Primary: alternative.me → Fallback: CNN CNBC → Default: 30
 */
export async function fetchFearGreedIndex(): Promise<FearGreedResult> {
  // Primary: alternative.me
  try {
    const response = await fetch('https://api.alternative.me/fng/?limit=1', {
      signal: AbortSignal.timeout(8000),
    });
    if (response.ok) {
      const json = await response.json() as { data: Array<{ value: string }> };
      if (json.data && json.data.length > 0) {
        return {
          fearGreed: parseInt(json.data[0].value, 10),
          source: 'alternative.me',
        };
      }
    }
  } catch {
    // Fallback 1
  }

  // Fallback 1: CNN CNBC
  try {
    const response = await fetch('https://production.datav.nbcuni.com/fear-and-greed/v1/index', {
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) {
      const json = await response.json() as { data: { data: Array<{ score: number }> } };
      if (json.data?.data?.length > 0) {
        return {
          fearGreed: Math.round(json.data.data[0].score),
          source: 'cnbc',
        };
      }
    }
  } catch {
    // Fallback 2
  }

  // Fallback 2: default
  logWarn('[MarketData] Fear & Greed fetch failed (all sources), using default=30');
  return { fearGreed: 30, source: 'default(30)' };
}

/**
 * Assemble full market trend context.
 * Fetches BTC candles, F&G, regime, and direction probability.
 *
 * Dependencies injected via params — no `this` coupling.
 */
export async function fetchMarketTrendContext(deps: {
  fetchBtcCandles: () => Promise<Array<{ close: number }>>;
  getRegime?: () => Promise<MarketRegime | undefined>;
  getDirectionProb?: (btcTrend: string, change4h: number) => Promise<{ probBullish: number; probBearish: number } | undefined>;
}): Promise<MarketTrendContext> {
  try {
    const btcCandles = await deps.fetchBtcCandles();
    if (btcCandles.length < 20) {
      return { btcTrend: 'UNKNOWN', fearGreed: 50 };
    }

    const trend = detectBtcTrend(btcCandles);
    const fg = await fetchFearGreedIndex();

    // Get regime if available
    let regime: MarketRegime | undefined;
    try {
      regime = await deps.getRegime?.();
    } catch { /* ignore */ }

    // Get direction probability if available
    let directionProb: { probBullish: number; probBearish: number } | undefined;
    try {
      directionProb = await deps.getDirectionProb?.(trend.btcTrend, trend.change4h);
    } catch { /* ignore */ }

    logInfo(`[MarketData] BTC=${trend.btcTrend} (${(trend.change4h * 100).toFixed(2)}%), F&G=${fg.fearGreed} (${fg.source}), Regime=${regime?.type || 'N/A'}`);

    return {
      btcTrend: trend.btcTrend,
      fearGreed: fg.fearGreed,
      regime,
      directionProb,
    };
  } catch (err) {
    logWarn('[MarketData] Failed to get market trend context', err);
    return { btcTrend: 'UNKNOWN', fearGreed: 30 };
  }
}
