/**
 * RecoveryStage — Calculate SL, place SL, move SL, trailing stop.
 *
 * Thin wrapper around SLGuardianV3.calculateSL + placeSL + moveSL + trailing.
 * Implements PipelineStage interface for composability.
 */

import type { PipelineStage, PipelineContext, StageResult } from '../../../pipeline/types';

// ─── Context Extension ────────────────────────────────────────────────────

export interface RecoveryCtx extends PipelineContext {
  positions: Array<{
    id: string;
    symbol: string;
    side: 'LONG' | 'SHORT';
    entry: number;
    quantity: number;
    leverage?: number;
    current?: number;
    slPrice?: number | null;
    tpPrice?: number | null;
    pnlPct?: number;
    pnlPeak?: number;
    createdAt?: string;
  }>;
  priceMap: Map<string, number>;
  recoveredCount?: number;
  /** SL price calculated for each position (symbol → price) */
  calculatedSLs?: Map<string, number>;
}

// ─── DI Types ──────────────────────────────────────────────────────────────

export interface RecoveryEntry {
  id: string;
  symbol: string;
  side: string;
  slPrice?: number | null;
  calculatedSL?: number;
  moved?: boolean;
  trailing?: boolean;
  error?: string;
}

export type RunRecoveryFn = (
  positions: RecoveryCtx['positions'],
  priceMap: Map<string, number>,
) => Promise<RecoveryEntry[]>;

// ─── Stage ─────────────────────────────────────────────────────────────────

export class RecoveryStage implements PipelineStage {
  readonly name = 'Recovery';

  private runRecovery: RunRecoveryFn;

  constructor(runRecovery: RunRecoveryFn) {
    this.runRecovery = runRecovery;
  }

  async execute(ctx: RecoveryCtx): Promise<StageResult> {
    const { positions, priceMap } = ctx;

    if (!positions || positions.length === 0) {
      return { pass: true, reason: 'No positions to recover' };
    }

    if (!priceMap || priceMap.size === 0) {
      return { pass: true, reason: 'No price data for SL recovery' };
    }

    try {
      const results = await this.runRecovery(positions, priceMap);

      const recoveredCount = results.filter(r => r.moved || r.trailing).length;
      const calculatedSLs = new Map<string, number>();
      for (const r of results) {
        if (r.calculatedSL != null) {
          calculatedSLs.set(r.symbol, r.calculatedSL);
        }
      }

      ctx.recoveredCount = recoveredCount;
      ctx.calculatedSLs = calculatedSLs;

      return {
        pass: true,
        reason: `${recoveredCount} SL(s) recovered/placed`,
        data: { recoveredCount },
      };
    } catch (err) {
      return {
        pass: false,
        reason: `RecoveryStage failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
}
