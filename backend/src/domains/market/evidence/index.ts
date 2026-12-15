/**
 * L1 Market Regime Evidence Detectors.
 *
 * 7 evidence functions that feed into the Noisy-OR engine for MFR calculation.
 * Source: docs/architecture/scoring-system/layer1-market-regime.md
 */

import type { EvidenceInput } from '../noisyOr.js';

export interface MarketDataContext {
  atr1h: number;
  atr1hAvg20: number;     // 20-period average ATR
  adx1h: number;
  adx4h: number;
  volumeRatio: number;     // current / avg(20)
  fundingRate: number;     // e.g. 0.0001 = 0.01%
  oiChange1h: number;      // % change, e.g. 0.05 = 5%
  btcCorrelation: number;  // ∈ [0,1]
  price: number;
  ema50: number;
  ema200: number;
  regimeType?: 'CRASH' | 'BUBBLE' | 'NORMAL' | 'RECOVERY';
}

export interface EvidenceResult {
  name: string;
  probability: number;
  weight: number;
  triggered: boolean;
  value: number;
}

export function regimeTypeEvidence(ctx: MarketDataContext, weight: number): EvidenceResult {
  const isExtreme = ctx.regimeType === 'CRASH' || ctx.regimeType === 'BUBBLE';
  return { name: 'Regime Type', probability: isExtreme ? 0.80 : 0, weight, triggered: isExtreme, value: isExtreme ? 0.80 : 0 };
}

export function atrSpikeEvidence(ctx: MarketDataContext, weight: number): EvidenceResult {
  const ratio = ctx.atr1hAvg20 > 0 ? ctx.atr1h / ctx.atr1hAvg20 : 1;
  const triggered = ratio > 2;
  const prob = triggered ? 0.70 : 0;
  return { name: 'ATR Spike', probability: prob, weight, triggered, value: ratio };
}

export function adxExtremeEvidence(ctx: MarketDataContext, weight: number): EvidenceResult {
  const adx = Math.max(ctx.adx1h, ctx.adx4h);
  const triggered = adx > 50;
  const prob = triggered ? 0.60 : 0;
  return { name: 'ADX Extreme', probability: prob, weight, triggered, value: adx };
}

export function volumeAnomalyEvidence(ctx: MarketDataContext, weight: number): EvidenceResult {
  const triggered = ctx.volumeRatio > 3;
  const prob = triggered ? 0.65 : 0;
  return { name: 'Volume Anomaly', probability: prob, weight, triggered, value: ctx.volumeRatio };
}

export function fundingRateEvidence(ctx: MarketDataContext, weight: number): EvidenceResult {
  const abs = Math.abs(ctx.fundingRate);
  const triggered = abs > 0.001; // > 0.1%
  const prob = triggered ? 0.70 : 0;
  return { name: 'Funding Rate', probability: prob, weight, triggered, value: ctx.fundingRate };
}

export function oiChangeEvidence(ctx: MarketDataContext, weight: number): EvidenceResult {
  const triggered = Math.abs(ctx.oiChange1h) > 0.05;
  const prob = triggered ? 0.60 : 0;
  return { name: 'OI Change 1h', probability: prob, weight, triggered, value: ctx.oiChange1h };
}

export function correlationBreakEvidence(ctx: MarketDataContext, weight: number): EvidenceResult {
  const triggered = ctx.btcCorrelation < 0.3;
  const prob = triggered ? 0.65 : 0;
  return { name: 'Correlation Break', probability: prob, weight, triggered, value: ctx.btcCorrelation };
}
