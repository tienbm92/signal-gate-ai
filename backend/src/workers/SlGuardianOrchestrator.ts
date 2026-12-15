/**
 * SlGuardianOrchestrator — Thin orchestrator for SL guardian pipeline.
 *
 * Assembles 3 pipeline stages, runs SL guardian cycle.
 * Pattern: DI constructor → assemble pipeline → runCycle
 */

import { Pipeline } from '../pipeline/Pipeline';
import type { PipelineContext } from '../pipeline/types';
import { GuardStage } from './stages/guardian/GuardStage';
import type { GuardPositionsFn } from './stages/guardian/GuardStage';
import { RecoveryStage } from './stages/guardian/RecoveryStage';
import type { RunRecoveryFn } from './stages/guardian/RecoveryStage';
import { CleanupStage } from './stages/guardian/CleanupStage';
import type { RunCleanupFn } from './stages/guardian/CleanupStage';

// ─── Types ──────────────────────────────────────────────────────────────────

export interface SlGuardianOrchestratorDeps {
  guardPositions: GuardPositionsFn;
  runRecovery: RunRecoveryFn;
  runCleanup: RunCleanupFn;
}

export interface SlGuardianInput {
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
    gateScore?: number;
    emergencyClose?: boolean;
  }>;
  priceMap: Map<string, number>;
}

export interface SlGuardianResult {
  guardedCount: number;
  recoveredCount: number;
  emergencyClosed: number;
  cleanedCount: number;
  cancelledCount: number;
  forceClosedCount: number;
}

// ─── Orchestrator ───────────────────────────────────────────────────────────

export class SlGuardianOrchestrator {
  private pipeline: Pipeline<any>;

  constructor(deps: SlGuardianOrchestratorDeps) {
    this.pipeline = new Pipeline<any>([
      new GuardStage(deps.guardPositions),
      new RecoveryStage(deps.runRecovery),
      new CleanupStage(deps.runCleanup),
    ]);
  }

  /**
   * Run the full SL guardian pipeline.
   */
  async runCycle(input: SlGuardianInput): Promise<SlGuardianResult> {
    const ctx: PipelineContext = {
      positions: input.positions,
      priceMap: input.priceMap,
    };

    const result = await this.pipeline.run(ctx);

    return {
      guardedCount: (ctx as any).guardedCount ?? 0,
      recoveredCount: (ctx as any).recoveredCount ?? 0,
      emergencyClosed: (ctx as any).emergencyClosed ?? 0,
      cleanedCount: (ctx as any).cleanedCount ?? 0,
      cancelledCount: (ctx as any).cancelledCount ?? 0,
      forceClosedCount: (ctx as any).forceClosedCount ?? 0,
    };
  }
}