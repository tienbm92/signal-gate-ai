/**
 * ScannerOrchestrator — Thin orchestrator for scanner pipeline.
 *
 * Assembles 3 pipeline stages, runs market scan through them.
 * Pattern: DI constructor → assemble pipeline → runCycle
 */

import { Pipeline } from '../pipeline/Pipeline';
import type { PipelineContext } from '../pipeline/types';
import { ScanStage } from './stages/scanner/ScanStage';
import type { ScanMarketFn } from './stages/scanner/ScanStage';
import { GateStage } from './stages/scanner/GateStage';
import type { BatchGateEvaluateFn } from './stages/scanner/GateStage';
import { LeadStage } from './stages/scanner/LeadStage';
import type { BatchLeadEvaluateFn } from './stages/scanner/LeadStage';

// ─── Types ──────────────────────────────────────────────────────────────────

export interface ScannerOrchestratorDeps {
  scanMarket: ScanMarketFn;
  batchGateEvaluate: BatchGateEvaluateFn;
  batchLeadEvaluate: BatchLeadEvaluateFn;
}

export interface ScannerResult {
  scanResults: unknown[];
  gateResults: unknown[];
  predictions: unknown[];
}

// ─── Orchestrator ───────────────────────────────────────────────────────────

export class ScannerOrchestrator {
  private pipeline: Pipeline<any>;

  constructor(deps: ScannerOrchestratorDeps) {
    this.pipeline = new Pipeline<any>([
      new ScanStage(deps.scanMarket),
      new GateStage(deps.batchGateEvaluate),
      new LeadStage(deps.batchLeadEvaluate),
    ]);
  }

  /**
   * Run the full scanner pipeline.
   */
  async runCycle(marketBias?: string): Promise<ScannerResult> {
    const ctx: PipelineContext = {
      marketBias,
    };

    const result = await this.pipeline.run(ctx);

    return {
      scanResults: (ctx as any).scanResults ?? [],
      gateResults: (ctx as any).gateResults ?? [],
      predictions: (ctx as any).predictions ?? [],
    };
  }
}