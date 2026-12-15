/**
 * Rule Distiller — L7 Pattern Counting
 *
 * Converts pattern statistics into actionable distilled rules:
 * - "Avoid" rules: low win rate patterns to filter out
 * - "Prioritize" rules: high win rate patterns to boost
 * - "Warning" rules: patterns with consistent losses suggesting early exit
 *
 * Source: docs/architecture/scoring-system/layer7-learning.md
 */

import type { PatternStats, DistilledRule } from './types';

export function distillRules(patterns: PatternStats[]): DistilledRule[] {
  const rules: DistilledRule[] = [];

  for (const p of patterns) {
    // Rule: Avoid — low win rate with sufficient sample
    if (p.occurrences >= 5 && p.winRate < 0.3) {
      rules.push({
        rule: `Avoid ${p.pattern} — ${(p.winRate * 100).toFixed(0)}% win rate over ${p.occurrences} trades`,
        confidence: calcConfidence(p),
        source: p.pattern,
        action: 'filter',
      });
    }
    // Rule: Prioritize — high win rate with sufficient sample
    else if (p.occurrences >= 5 && p.winRate > 0.7) {
      rules.push({
        rule: `Prioritize ${p.pattern} — ${(p.winRate * 100).toFixed(0)}% win rate over ${p.occurrences} trades`,
        confidence: calcConfidence(p),
        source: p.pattern,
        action: 'boost',
      });
    }
    // Rule: Warning — consistent losses suggest early exit
    else if (p.occurrences >= 3 && p.avgPnl < -1.5) {
      rules.push({
        rule: `Early exit for ${p.pattern} — avg loss ${p.avgPnl.toFixed(1)}%`,
        confidence: calcConfidence(p),
        source: p.pattern,
        action: 'warning',
      });
    }
  }

  return rules;
}

/**
 * Calculate rule confidence based on sample size and consistency.
 * - sampleSize: min(occurrences/10, 1.0) — more data = more confidence
 * - consistency: |winRate - 0.5| * 2 — further from 50/50 = more consistent
 */
function calcConfidence(p: PatternStats): number {
  const sampleSize = Math.min(p.occurrences / 10, 1.0);
  const consistency = Math.abs(p.winRate - 0.5) * 2;
  return Math.round(sampleSize * consistency * 100) / 100;
}
