/**
 * Learning Orchestrator — L7 Pattern Counting
 *
 * Coordinates pattern analysis on closed trades and produces
 * distilled rules for the decision pipeline.
 *
 * Source: docs/architecture/scoring-system/layer7-learning.md
 */

import { PatternCounter } from './patternCounter';
import { distillRules } from './ruleDistiller';
import type { PatternStats, DistilledRule, LearningOutput, TradeContext } from './types';

export class LearningOrchestrator {
  private counter = new PatternCounter();

  /**
   * Analyze a closed trade and return the current learning output.
   */
  analyzeTrade(trade: TradeContext): LearningOutput {
    this.counter.analyzeTrade(trade);
    return this.getOutput();
  }

  /**
   * Load previously saved pattern statistics.
   */
  loadPatterns(stats: PatternStats[]): void {
    this.counter.loadStats(stats);
  }

  /**
   * Get the current learning output (active patterns + distilled rules).
   */
  getOutput(): LearningOutput {
    const activePatterns = this.counter.getActivePatterns();
    const distilledRules = distillRules(this.counter.getStats());
    return { activePatterns, distilledRules };
  }
}

// ─── Re-exports ──────────────────────────────────────────────────────
export { PatternCounter } from './patternCounter';
export { distillRules } from './ruleDistiller';
export { PATTERN_DEFINITIONS } from './patterns';
export * from './types';
export type { LearningConfig } from './config';
