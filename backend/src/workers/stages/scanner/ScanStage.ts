/**
 * ScanStage — Scan all symbols for signals.
 *
 * Thin wrapper around scannerWorkerV3.scanMarket.
 * Implements PipelineStage interface for composability.
 */

import type { PipelineStage, PipelineContext, StageResult } from '../../../pipeline/types';

// ─── Context Extension ────────────────────────────────────────────────────

export interface ScanCtx extends PipelineContext {
  scanResults?: unknown[];
}

// ─── DI Types ──────────────────────────────────────────────────────────────

export type ScanMarketFn = () => Promise<unknown[]>;

// ─── Stage ─────────────────────────────────────────────────────────────────

export class ScanStage implements PipelineStage {
  readonly name = 'Scan';

  private scanMarket: ScanMarketFn;

  constructor(scanMarket: ScanMarketFn) {
    this.scanMarket = scanMarket;
  }

  async execute(ctx: ScanCtx): Promise<StageResult> {
    try {
      const results = await this.scanMarket();
      ctx.scanResults = results;

      return {
        pass: true,
        reason: `${results.length} symbols scanned`,
        data: { scanResults: results },
      };
    } catch (err) {
      return {
        pass: false,
        reason: `ScanStage failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
}
