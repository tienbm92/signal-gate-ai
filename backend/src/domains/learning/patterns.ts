/**
 * Pattern Definitions — L7 Pattern Counting
 *
 * Each pattern defines a detectable trade scenario that indicates
 * a systematic strength or weakness in the decision pipeline.
 *
 * Source: docs/architecture/scoring-system/layer7-learning.md
 */

import { PatternId, type TradeContext } from './types';

export interface PatternDefinition {
  id: PatternId;
  description: string;
  detect: (trade: TradeContext) => boolean;
}

export const PATTERN_DEFINITIONS: PatternDefinition[] = [
  {
    id: PatternId.REGIME_MISMATCH,
    description: 'Entry direction vs regime opposite — entered LONG/SHORT in HIGH/ELEVATED regime',
    detect: (t) => {
      // Long in high-risk regime is mismatch, short in high-risk is less so but still flagged
      return t.mfrScore > 0.45 && t.direction === 'LONG';
    },
  },
  {
    id: PatternId.QUICK_LOSS,
    description: 'Exited in under 15 minutes with a loss — premature or bad entry',
    detect: (t) => t.holdTimeMs < 15 * 60 * 1000 && t.pnlPct < 0,
  },
  {
    id: PatternId.STRONG_ENTRY,
    description: 'PnL > 2% within 30 minutes — strong entry timing',
    detect: (t) => t.pnlPct > 2 && t.holdTimeMs < 30 * 60 * 1000,
  },
  {
    id: PatternId.SL_PROXIMITY_FAIL,
    description: 'Stop loss hit within 0.5% of entry — SL too tight or bad entry',
    detect: (t) => t.exitReason === 'STOP_LOSS' && t.slPrice != null && Math.abs(t.slPrice - t.entryPrice) / t.entryPrice < 0.005,
  },
  {
    id: PatternId.COUNTER_TREND_WIN,
    description: 'Opposite to market direction but still profitable — counter-trend signal works',
    detect: (t) => {
      // Counter-trend: LONG in BEARISH market, or SHORT in BULLISH market
      const isCounterTrend = (t.direction === 'LONG' && t.marketDirectionSign === 'BEARISH') ||
                             (t.direction === 'SHORT' && t.marketDirectionSign === 'BULLISH');
      return isCounterTrend && t.pnlPct > 0;
    },
  },
  {
    id: PatternId.VOLUME_CONFIRM_WIN,
    description: 'Volume ratio > 2x at entry with profit — volume confirmation is valid',
    detect: (t) => t.volumeRatio > 2 && t.pnlPct > 0,
  },
  {
    id: PatternId.MFR_REJECT_WIN,
    description: 'MFR HIGH but signal passed and lost — should have been filtered',
    detect: (t) => t.mfrScore > 0.65 && t.pnlPct < 0,
  },
];
