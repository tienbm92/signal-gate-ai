/**
 * MarketDataStage — Fetches market trend context for entry pipeline.
 *
 * Thin wrapper around MarketDataProvider (already extracted shared module).
 * Implements PipelineStage interface for composability.
 */

import type { PipelineStage, PipelineContext, StageResult } from '../../pipeline/types';
import type { MarketTrendContext } from '../../domains/market/marketDataProvider';

// ─── Context Extension ────────────────────────────────────────────────────

export interface MarketDataCtx extends PipelineContext {
  marketData?: MarketTrendContext;
}

// ─── Stage ─────────────────────────────────────────────────────────────────

export class MarketDataStage implements PipelineStage {
  readonly name = 'MarketData';

  private fetchMarketTrendContext: () => Promise<MarketTrendContext>;

  constructor(fetchMarketTrendContext?: () => Promise<MarketTrendContext>) {
    this.fetchMarketTrendContext = fetchMarketTrendContext ?? (async () => ({
      btcTrend: 'UNKNOWN',
      fearGreed: 50,
    }));
  }

  async execute(ctx: MarketDataCtx): Promise<StageResult> {
    try {
      const marketData = await this.fetchMarketTrendContext();
      return {
        pass: true,
        reason: `Market context: ${marketData.btcTrend}, F&G=${marketData.fearGreed}`,
        data: { marketData },
      };
    } catch (err) {
      return { pass: false, reason: `MarketData fetch failed: ${err}` };
    }
  }
}