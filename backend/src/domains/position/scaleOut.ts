export interface ScaleOutInput {
  pnlPct: number;
  drawdown: number;
  timeInPositionMin: number;
  positionSize: number;    // Current position size
  entryPrice?: number;     // Entry price for notional calculation
  gateScore?: number;      // Gate score (0-10) for score-based close percentage
  config?: { 
    scale_out_min_pct?: number; 
    scale_out_max_drawdown_pct?: number; 
    scale_out_min_time_min?: number; 
    scale_out_close_pct?: number; 
    scale_out_min_notional?: number;
    scale_out_tiers?: Array<{
      min_pnl_pct: number;
      close_pct: number;
    }>;
  };
}

export interface ScaleOutResult {
  shouldScaleOut: boolean;
  closeSize: number;       // Amount to close (0-1)
  remainingSize: number;   // Amount remaining
  shouldForceClose: boolean; // True if remaining notional would fall below minimum → close 100%
}

/** Default minimum notional value in USDT — aligned with Binance $5 minimum + buffer */
export const DEFAULT_MIN_NOTIONAL = 7;

export function checkScaleOut(input: ScaleOutInput): ScaleOutResult {
  const maxDD = input.config?.scale_out_max_drawdown_pct ?? 20.0;
  const minTime = input.config?.scale_out_min_time_min ?? 60;
  const minNotional = input.config?.scale_out_min_notional ?? DEFAULT_MIN_NOTIONAL;
  
  // Check if position is too young or drawdown too high
  if (input.drawdown > maxDD || input.timeInPositionMin < minTime) {
    return { shouldScaleOut: false, closeSize: 0, remainingSize: input.positionSize, shouldForceClose: false };
  }
  
  // Determine close percentage based on tiers or single threshold
  let closePct: number;
  const tiers = input.config?.scale_out_tiers;
  
  if (tiers && tiers.length > 0) {
    // Find highest tier that matches current PnL
    closePct = 0;
    for (const tier of tiers) {
      if (input.pnlPct >= tier.min_pnl_pct && tier.close_pct > closePct) {
        closePct = tier.close_pct;
      }
    }
    // No tier matched (PnL below lowest tier)
    if (closePct === 0) {
      return { shouldScaleOut: false, closeSize: 0, remainingSize: input.positionSize, shouldForceClose: false };
    }
  } else {
    // Fallback: single threshold mode
    const minPnl = input.config?.scale_out_min_pct ?? 10.0;
    let defaultClosePct = input.config?.scale_out_close_pct ?? 50;
    if (input.pnlPct < minPnl) {
      return { shouldScaleOut: false, closeSize: 0, remainingSize: input.positionSize, shouldForceClose: false };
    }
    
    // Score-based close percentage: higher score → close less (trust the signal)
    // Only applies when config does NOT explicitly provide scale_out_close_pct
    // If config has explicit override → use it (backward compatible)
    const hasExplicitClosePct = input.config?.scale_out_close_pct !== undefined;
    if (!hasExplicitClosePct && input.gateScore !== undefined && input.gateScore > 0) {
      if (input.gateScore >= 8) {
        defaultClosePct = 30;   // High conviction: keep 70% runner
      } else if (input.gateScore >= 6) {
        defaultClosePct = 40;   // Mid conviction: keep 60% runner
      }
      // gateScore < 6: use default 50%
    }
    
    closePct = defaultClosePct;
  }
  
  // Calculate close size
  const closeSize = input.positionSize * (closePct / 100);
  const remainingSize = input.positionSize - closeSize;

  // FIX 2026-06-13 (VVVUSDT): Notional floor guard — if remaining size * entryPrice
  // would fall below minimum notional, force close 100% instead of partial scale-out.
  // This prevents reduceOnly order rejections and dust position loops.
  let shouldForceClose = false;
  if (input.entryPrice && input.entryPrice > 0) {
    const remainingNotional = remainingSize * input.entryPrice;
    const closeNotional = closeSize * input.entryPrice;

    if (remainingNotional < minNotional) {
      // Remaining would be too small — check if we should force close
      if (closeNotional >= minNotional) {
        // Closing 50% would leave dust, but the close itself is valid
        // → Force close 100% to clean up
        shouldForceClose = true;
      } else {
        // Even the close size is below minimum — whole position is dust
        shouldForceClose = true;
      }
    }
  }

  return { shouldScaleOut: true, closeSize, remainingSize, shouldForceClose };
}
