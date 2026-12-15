/**
 * Pattern Counter — L7 Pattern Counting Engine
 *
 * Analyzes closed trades against pattern definitions, maintains
 * occurrence/win-rate/avgPnl statistics, and identifies active patterns.
 *
 * Source: docs/architecture/scoring-system/layer7-learning.md
 */

import type { PatternStats, TradeContext } from './types';
import { PATTERN_DEFINITIONS } from './patterns';

export class PatternCounter {
  private counters: Map<string, PatternStats> = new Map();

  /**
   * Analyze a single trade against all pattern definitions.
   * Updates running statistics for each detected pattern.
   */
  analyzeTrade(trade: TradeContext): void {
    const detectedPatterns: string[] = [];
    for (const def of PATTERN_DEFINITIONS) {
      if (def.detect(trade)) {
        detectedPatterns.push(def.id);
      }
    }

    const isWin = trade.pnlPct > 0;
    for (const patternId of detectedPatterns) {
      let stats = this.counters.get(patternId);
      if (!stats) {
        stats = {
          pattern: patternId,
          occurrences: 0,
          wins: 0,
          losses: 0,
          winRate: 0,
          avgPnl: 0,
          lastSeen: new Date().toISOString(),
          isActive: false,
        };
        this.counters.set(patternId, stats);
      }

      stats.occurrences++;
      if (isWin) {
        stats.wins++;
      } else {
        stats.losses++;
      }
      stats.winRate = stats.wins / stats.occurrences;
      stats.avgPnl = (stats.avgPnl * (stats.occurrences - 1) + trade.pnlPct) / stats.occurrences;
      stats.lastSeen = new Date().toISOString();
      // Active if win rate > 40% and at least 3 occurrences
      stats.isActive = stats.winRate > 0.4 && stats.occurrences >= 3;
    }
  }

  /**
   * Return all pattern statistics.
   */
  getStats(): PatternStats[] {
    return Array.from(this.counters.values());
  }

  /**
   * Return only active patterns (winRate > 0.4 && occurrences >= 3).
   */
  getActivePatterns(): PatternStats[] {
    return this.getStats().filter(s => s.isActive);
  }

  /**
   * Load previously saved pattern statistics (e.g., from DB).
   */
  loadStats(stats: PatternStats[]): void {
    for (const s of stats) {
      this.counters.set(s.pattern, { ...s });
    }
  }
}
