import { loadProtectiveConfig } from '../../config/protectiveConfig';

export interface BreakevenInput {
  pnlPct: number;
  timeInPositionMin: number;
  entryPrice: number;
  currentSl: number;
  feePct: number;
  side: 'LONG' | 'SHORT';
  gateScore?: number;
  thesisValid?: boolean;
  config?: { lock_breakeven_min_pct?: number; lock_breakeven_min_time_min?: number; breakeven_add_fee_pct?: number };
}

/**
 * Score-based breakeven thresholds — loaded from config/protective.yaml.
 * Gate score càng cao → breakeven càng sớm.
 */
function getBreakevenThresholdsByScore(gateScore: number | undefined): { minPnl: number; minTime: number } {
  const cfg = loadProtectiveConfig();
  const tiers = cfg.breakevenByScore;

  if (!tiers || tiers.length === 0) {
    return { minPnl: 1.0, minTime: 5 };
  }

  const score = gateScore ?? 0;
  for (const tier of tiers) {
    if (score >= tier.minGateScore) {
      return { minPnl: tier.minPnl, minTime: tier.minTimeMin };
    }
  }

  // Fallback: lowest tier
  const lowest = tiers[tiers.length - 1];
  return { minPnl: lowest.minPnl, minTime: lowest.minTimeMin };
}

export function calculateBreakeven(input: BreakevenInput): { shouldMove: boolean; newSl: number } {
  // Score-based thresholds override config defaults when gateScore is available
  const thresholds = getBreakevenThresholdsByScore(input.gateScore);
  const minPnl = input.config?.lock_breakeven_min_pct ?? thresholds.minPnl;
  const minTime = input.config?.lock_breakeven_min_time_min ?? thresholds.minTime;
  const feePct = input.config?.breakeven_add_fee_pct ?? 0.1;

  if (input.pnlPct < minPnl || input.timeInPositionMin < minTime) {
    return { shouldMove: false, newSl: input.currentSl };
  }

  // Fix 1: Thesis-confirmed BE lock — skip if thesis is explicitly invalid
  if (input.thesisValid === false) {
    return { shouldMove: false, newSl: input.currentSl };
  }

  // SL = entry - fee (for LONG), entry + fee (for SHORT) — protect against fees at breakeven
  const beSl = input.side === 'LONG'
    ? input.entryPrice * (1 - feePct / 100)
    : input.entryPrice * (1 + feePct / 100);

  // Only move if breakeven SL is better (safer) than current
  const isBetter = input.side === 'LONG' ? beSl > input.currentSl : beSl < input.currentSl;

  return { shouldMove: isBetter, newSl: isBetter ? beSl : input.currentSl };
}
