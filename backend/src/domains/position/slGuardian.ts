export interface MtfAtrData {
  atr15m: number;
  atr1h: number;
  atr4h: number;
  highestHigh: number;   // Highest high since entry (for LONG)
  lowestLow: number;     // Lowest low since entry (for SHORT)
}

export function calculateChandelierSL(
  side: 'LONG' | 'SHORT',
  mtf: MtfAtrData,
  multiplier: number = 2.5,
): number {
  // Pick tightest (most protective) ATR
  const effectiveAtr = Math.min(mtf.atr15m, mtf.atr1h, mtf.atr4h) * multiplier;

  if (side === 'LONG') {
    return mtf.highestHigh - effectiveAtr;
  } else {
    return mtf.lowestLow + effectiveAtr;
  }
}
