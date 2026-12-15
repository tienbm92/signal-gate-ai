/**
 * PositionOrchestrator — Thin orchestrator for position pipeline.
 *
 * Assembles SlGuard + Exit pipeline stages.
 * Outcome + Cooldown are handled inline in closePosition (existing flow).
 * Pattern: DI constructor → assemble pipeline → runCycle
 */

import { Pipeline } from '../pipeline/Pipeline';
import { ExitStage } from './stages/position/ExitStage';
import type { ProcessAllPositionsFn } from './stages/position/ExitStage';
import { SlGuardStage } from './stages/position/SlGuardStage';
import type { RunSlGuardianFn } from './stages/position/SlGuardStage';

// ─── Types ──────────────────────────────────────────────────────────────────

export interface PositionOrchestratorDeps {
  runSlGuardian: RunSlGuardianFn;
  processAllPositions: ProcessAllPositionsFn;
}

export interface PositionInput {
  positions: Array<{
    id: string;
    symbol: string;
    side: 'LONG' | 'SHORT';
    entryPrice: number;
    stopLoss: number | null;
    takeProfit: number | null;
    slPrice?: number | null;
    tpPrice?: number | null;
    state: string;
    unrealizedPnlPct: number;
    size: number;
    leverage: number;
    isContra?: boolean;
    createdAt: string;
    gateScoreAtEntry?: number | null;
  }>;
  priceMap: Map<string, number>;
}

export interface PositionResult {
  exitedIds: Set<string>;
  guardedCount: number;
  guardEmergencyClosed: number;
}

// ─── Orchestrator ───────────────────────────────────────────────────────────

export class PositionOrchestrator {
  private pipeline: Pipeline<any>;

  constructor(deps: PositionOrchestratorDeps) {
    this.pipeline = new Pipeline<any>([
      new SlGuardStage(deps.runSlGuardian),
      new ExitStage(deps.processAllPositions),
    ]);
  }

  /**
   * Run SlGuard + Exit pipeline.
   */
  async runCycle(input: PositionInput): Promise<PositionResult> {
    const ctx: any = {
      positions: input.positions,
      priceMap: input.priceMap,
    };

    await this.pipeline.run(ctx);

    return {
      exitedIds: ctx.exitedIds ?? new Set<string>(),
      guardedCount: ctx.guardedCount ?? 0,
      guardEmergencyClosed: ctx.emergencyClosed ?? 0,
    };
  }
}