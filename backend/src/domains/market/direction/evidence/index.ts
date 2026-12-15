/**
 * L2 Market Direction Evidence Detectors.
 *
 * 5 evidence functions that feed into independent Noisy-OR for direction calculation.
 * Source: docs/architecture/scoring-system/layer2-market-direction.md
 */

export interface DirectionContext {
  price: number;
  ema50: number;
  ema200: number;
  change4h: number;        // % change, e.g. 0.02 = +2%
  rsi: number;
  rsiPrev: number;         // Previous RSI (for rising/falling check)
  bidDepth: number;        // Total bid volume
  askDepth: number;        // Total ask volume
  fundingRate: number;     // e.g. 0.0001
}

export interface DirectionEvidenceResult {
  name: string;
  probBullish: number;
  probBearish: number;
  weight: number;
  triggered: boolean;
  value: number;
}

export function btcEmaEvidence(ctx: DirectionContext, weight: number): DirectionEvidenceResult {
  const above50 = ctx.price > ctx.ema50;
  const above200 = ctx.price > ctx.ema200;
  const bullCross = ctx.ema50 > ctx.ema200 && above50;
  const bearCross = ctx.ema50 < ctx.ema200 && !above50;
  return {
    name: 'BTC EMA Trend',
    probBullish: bullCross ? 0.75 : 0,
    probBearish: bearCross ? 0.75 : 0,
    weight,
    triggered: bullCross || bearCross,
    value: bullCross ? 0.75 : bearCross ? -0.75 : 0,
  };
}

export function btc4hChangeEvidence(ctx: DirectionContext, weight: number): DirectionEvidenceResult {
  const bull = ctx.change4h > 0.02;
  const bear = ctx.change4h < -0.02;
  return {
    name: 'BTC 4h Change',
    probBullish: bull ? 0.70 : 0,
    probBearish: bear ? 0.70 : 0,
    weight,
    triggered: bull || bear,
    value: ctx.change4h,
  };
}

export function rsiMomentumEvidence(ctx: DirectionContext, weight: number): DirectionEvidenceResult {
  const rising = ctx.rsi > ctx.rsiPrev;
  const falling = ctx.rsi < ctx.rsiPrev;
  const bull = ctx.rsi > 55 && rising;
  const bear = ctx.rsi < 45 && falling;
  return {
    name: 'RSI Momentum',
    probBullish: bull ? 0.70 : 0,
    probBearish: bear ? 0.70 : 0,
    weight,
    triggered: bull || bear,
    value: ctx.rsi,
  };
}

export function orderbookImbalanceEvidence(ctx: DirectionContext, weight: number): DirectionEvidenceResult {
  const total = ctx.bidDepth + ctx.askDepth;
  if (total === 0) return { name: 'Orderbook Imbalance', probBullish: 0, probBearish: 0, weight, triggered: false, value: 0 };
  if (ctx.askDepth === 0) return { name: 'Orderbook Imbalance', probBullish: 0.65, probBearish: 0, weight, triggered: true, value: Infinity };
  if (ctx.bidDepth === 0) return { name: 'Orderbook Imbalance', probBullish: 0, probBearish: 0.65, weight, triggered: true, value: 0 };
  const ratio = ctx.bidDepth / ctx.askDepth;
  const bull = ratio > 1.5;
  const bear = ratio < 1 / 1.5;
  return {
    name: 'Orderbook Imbalance',
    probBullish: bull ? 0.65 : 0,
    probBearish: bear ? 0.65 : 0,
    weight,
    triggered: bull || bear,
    value: ratio,
  };
}

export function fundingRateBiasEvidence(ctx: DirectionContext, weight: number): DirectionEvidenceResult {
  const abs = Math.abs(ctx.fundingRate);
  if (abs < 0.00005) return { name: 'Funding Rate Bias', probBullish: 0, probBearish: 0, weight, triggered: false, value: ctx.fundingRate }; // neutral zone
  const bull = ctx.fundingRate < 0; // negative = shorts pay = squeeze potential
  const bear = ctx.fundingRate > 0; // positive = longs pay = overleveraged
  return {
    name: 'Funding Rate Bias',
    probBullish: bull ? 0.60 : 0,
    probBearish: bear ? 0.60 : 0,
    weight,
    triggered: true,
    value: ctx.fundingRate,
  };
}
