/**
 * RiskFilterStage — Tier 2 Risk Filter (volume, ATR, position size, PnL, open positions).
 *
 * Thin wrapper around entryGate.runTier2RiskFilter.
 * Implements PipelineStage interface for composability.
 */

import type { PipelineStage, PipelineContext, StageResult } from '../../pipeline/types';
import { runTier2RiskFilter, type Tier2Input, type Tier2Result } from '../../domains/entry/entryGate';

// ─── Context ───────────────────────────────────────────────────────────────

export interface RiskFilterCtx extends PipelineContext {
  prediction?: {
    symbol: string;
  };
  volume24hUsd?: number;
  atrPercent?: number;
  positionSizePct?: number;
  dailyPnl?: number;
  openPositions?: number;
}

// ─── Stage ─────────────────────────────────────────────────────────────────

export class RiskFilterStage implements PipelineStage {
  readonly name = 'RiskFilter';

  async execute(ctx: RiskFilterCtx): Promise<StageResult> {
    try {
      const input: Tier2Input = {
        volume24hUsd: ctx.volume24hUsd ?? 0,
        atrPercent: ctx.atrPercent ?? 0,
        positionSizePct: ctx.positionSizePct ?? 0,
        dailyPnl: ctx.dailyPnl ?? 0,
        openPositions: ctx.openPositions ?? 0,
      };

      const result: Tier2Result = runTier2RiskFilter(input);

      return {
        pass: result.riskLevel !== 'HIGH',
        reason: `Tier2: ${result.riskLevel} (score=${result.riskScore}, factors=${result.factors.map(f => f.name).join(',')})`,
        data: { tier2: result },
      };
    } catch (err) {
      return { pass: false, reason: `Tier2 filter error: ${err}` };
    }
  }
}