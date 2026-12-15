/**
 * Position Sizer — Dynamic position sizing based on symbol group + dynamic factors.
 *
 * Công thức:
 *   finalPct = basePct × gateScoreMultiplier × winRateMultiplier
 *   → clamp to [minPct, maxPct] of matched symbol group
 */

import {
  type PositionSizeConfig,
  type SymbolGroup,
} from '../config/positionSizeLoader.js';
import { logInfo } from '../observation/logger.js';

// ─── Types ──────────────────────────────────────────────────────────────

export interface PositionSizeInput {
  symbol: string;
  gateScore: number;       // 0-100 scale
  /** 0-1 scale (e.g., 0.65 = 65%). Defaults to 0.5 if not provided. */
  symbolWinRate?: number;
}

export interface PositionSizeResult {
  /** Final position size % to use */
  positionPct: number;
  /** Base % from matched symbol group */
  basePct: number;
  /** Which symbol group matched */
  groupName: string;
  /** Multipliers breakdown */
  multipliers: {
    gateScore: number;
    winRate: number;
  };
  /** Human-readable explanation */
  reason: string;
}

// ─── PositionSizer ──────────────────────────────────────────────────────

export class PositionSizer {
  private config: PositionSizeConfig;

  constructor(config: PositionSizeConfig) {
    this.config = config;
  }

  /**
   * Calculate dynamic position size for a trade.
   */
  calculate(input: PositionSizeInput): PositionSizeResult {
    const { symbol, gateScore } = input;
    const symbolWinRate = input.symbolWinRate ?? 0.5; // default 50%

    // 1. Find matching symbol group
    const group = this.findGroup(symbol);

    // 2. Get multipliers
    const gateMult = this.findMultiplier(this.config.dynamicMultipliers.gateScore, gateScore);
    const wrMult = this.findMultiplier(this.config.dynamicMultipliers.symbolWinRate, symbolWinRate);

    // 3. Calculate raw position pct
    let positionPct = group.basePct * gateMult * wrMult;

    // 4. Clamp to group range
    if (this.config.clampToRange) {
      positionPct = Math.max(group.minPct, Math.min(group.maxPct, positionPct));
    }

    // 5. Round to 2 decimals
    positionPct = Math.round(positionPct * 100) / 100;

    const reason = `${symbol}: group=${group.name}, base=${group.basePct}% × gate(${gateScore.toFixed(0)})=${gateMult} × wr(${(symbolWinRate * 100).toFixed(0)}%)=${wrMult} = ${positionPct}% [${group.minPct}-${group.maxPct}%]`;

    return {
      positionPct,
      basePct: group.basePct,
      groupName: group.name,
      multipliers: { gateScore: gateMult, winRate: wrMult },
      reason,
    };
  }

  /**
   * Reload config (for hot-reload support)
   */
  reloadConfig(config: PositionSizeConfig): void {
    this.config = config;
  }

  // ─── Private ──────────────────────────────────────────────────────────

  /**
   * Find the matching symbol group for a symbol.
   * Priority: specific groups first (those with symbols array containing the symbol)
   * Fallback: group without symbols array (= "default" catch-all)
   * Ultimate fallback: config.defaults
   */
  private findGroup(symbol: string): SymbolGroup & { minPct: number; maxPct: number; basePct: number } {
    // Look for explicit match in groups that have symbols array
    for (const group of this.config.symbolGroups) {
      if (group.symbols && group.symbols.length > 0 && group.symbols.includes(symbol)) {
        return group;
      }
    }

    // Fallback: find group without symbols array (default/catch-all)
    for (const group of this.config.symbolGroups) {
      if (!group.symbols || group.symbols.length === 0) {
        return group;
      }
    }

    // Ultimate fallback: use config.defaults as a virtual group
    return {
      name: 'defaults',
      minPct: this.config.defaults.minPositionPct,
      maxPct: this.config.defaults.maxPositionPct,
      basePct: this.config.defaults.basePct,
    };
  }

  /**
   * Find multiplier from sorted tiers (DESC by min).
   * Tiers are pre-sorted DESC — pick first where input >= tier.min
   */
  private findMultiplier(tiers: Array<{ min: number; multiplier: number }>, value: number): number {
    for (const tier of tiers) {
      if (value >= tier.min) {
        return tier.multiplier;
      }
    }
    // If no tier matched (value below all minimums), use last tier (lowest threshold)
    return tiers.length > 0 ? tiers[tiers.length - 1].multiplier : 1.0;
  }
}
