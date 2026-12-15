/**
 * ThesisStage — Edge Evaluation at Entry.
 *
 * Thin wrapper around evaluateEdgeAtEntry from entryWorker.
 * Fetches BTC multi-timeframe RSI, computes edge retention.
 * Hard-cancels on TTL expiry or invalidation broken.
 */

import type { PipelineStage, PipelineContext, StageResult } from '../../pipeline/types';
import { computeEdge, calculateMinEdge, buildEntryFactors, hardCancel, confidenceToBaseEdge, gateScoreToEdge, type EdgeResult } from '../../edge/edgeCalculator';
import { calculateRSI, parseTtlToMs } from '../../domains/entry/indicators';
import { calculateZoneBuffer } from '../../domains/entry/orderBuilder';

// ─── Context ───────────────────────────────────────────────────────────────

export interface ThesisCtx extends PipelineContext {
  prediction?: {
    symbol: string;
    direction: 'LONG' | 'SHORT';
    base_edge?: number | null;
    numeric_confidence?: number | null;
    confidence?: string | null;
    thesis_ttl?: string | null;
    invalidation_level?: number | null;
    created_at?: string | null;
    entry_zone_high?: number | null;
    entry_zone_low?: number | null;
    mfr_score?: number | null;
  };
  currentPrice?: number;
  cycleRegime?: { type?: string };
  fetchCandles?: (symbol: string, timeframe: string, limit: number) => Promise<any[]>;
}

// ─── Stage ─────────────────────────────────────────────────────────────────

export class ThesisStage implements PipelineStage {
  readonly name = 'Thesis';

  private fetchCandles: (symbol: string, timeframe: string, limit: number) => Promise<any[]>;

  constructor(fetchCandles: (symbol: string, timeframe: string, limit: number) => Promise<any[]>) {
    this.fetchCandles = fetchCandles;
  }

  async execute(ctx: ThesisCtx): Promise<StageResult> {
    const prediction = ctx.prediction;
    const currentPrice = ctx.currentPrice ?? 0;
    if (!prediction) return { pass: false, reason: 'No prediction in context' };

    const baseEdge = prediction.base_edge ??
      prediction.numeric_confidence ??
      confidenceToBaseEdge((prediction.confidence as any) ?? 'MEDIUM');

    // ── TTL Check ──────────────────────────────────────────────────────
    if (prediction.thesis_ttl && prediction.created_at) {
      const createdAtStr = prediction.created_at.endsWith('Z') ? prediction.created_at : prediction.created_at + 'Z';
      const createdAt = new Date(createdAtStr);
      const ageMs = Date.now() - createdAt.getTime();
      const ttlMs = parseTtlToMs(prediction.thesis_ttl);
      if (ageMs > ttlMs) {
        return {
          pass: false,
          reason: `TTL expired: age ${(ageMs / 60000).toFixed(0)}min > ${(ttlMs / 3600000).toFixed(1)}h`,
          data: { edgeResult: hardCancel(baseEdge, 'TTL expired', 'ttl_expired') },
        };
      }
    }

    // ── Invalidation Check ─────────────────────────────────────────────
    if (prediction.invalidation_level) {
      if (prediction.direction === 'LONG' && currentPrice < prediction.invalidation_level) {
        return {
          pass: false,
          reason: `Invalidation broken: price ${currentPrice} < ${prediction.invalidation_level}`,
          data: { edgeResult: hardCancel(baseEdge, 'Invalidation broken', 'invalidation_broken') },
        };
      }
      if (prediction.direction === 'SHORT' && currentPrice > prediction.invalidation_level) {
        return {
          pass: false,
          reason: `Invalidation broken: price ${currentPrice} > ${prediction.invalidation_level}`,
          data: { edgeResult: hardCancel(baseEdge, 'Invalidation broken', 'invalidation_broken') },
        };
      }
    }

    // ── BTC RSI ────────────────────────────────────────────────────────
    let btcRsi4h: number | null = null;
    let btcRsi1h: number | null = null;
    let btcRsi15m: number | null = null;

    try {
      const [btc4h, btc1h, btc15m] = await Promise.all([
        this.fetchCandles('BTCUSDT', '4h', 50),
        this.fetchCandles('BTCUSDT', '1h', 50),
        this.fetchCandles('BTCUSDT', '15m', 50),
      ]);
      if (btc4h.length >= 14) btcRsi4h = calculateRSI(btc4h);
      if (btc1h.length >= 14) btcRsi1h = calculateRSI(btc1h);
      if (btc15m.length >= 14) btcRsi15m = calculateRSI(btc15m);
    } catch {
      // Non-blocking: use null values
    }

    // ── Invalidation Proximity ─────────────────────────────────────────
    let invalidationProximity = 1.0;
    if (prediction.invalidation_level && currentPrice) {
      if (prediction.direction === 'LONG') {
        invalidationProximity = Math.max(0, Math.min(1, (currentPrice - prediction.invalidation_level) / currentPrice));
      } else {
        invalidationProximity = Math.max(0, Math.min(1, (prediction.invalidation_level - currentPrice) / currentPrice));
      }
    }

    // ── Price Zone ─────────────────────────────────────────────────────
    const hasZone = prediction.entry_zone_low != null && prediction.entry_zone_high != null;
    const priceInZone = hasZone && currentPrice >= prediction.entry_zone_low! && currentPrice <= prediction.entry_zone_high!;
    const nearZoneBuffer = calculateZoneBuffer(2.0);
    const priceNearZone = hasZone &&
      currentPrice >= prediction.entry_zone_low! * (1 - nearZoneBuffer) &&
      currentPrice <= prediction.entry_zone_high!;

    // ── Edge Computation ───────────────────────────────────────────────
    const factors = buildEntryFactors({
      btcRsi4h,
      btcRsi1h,
      btcRsi15m,
      direction: prediction.direction,
      priceInZone,
      priceNearZone,
      invalidationProximity,
      mfrScore: prediction.mfr_score,
    });

    const regimeType = ctx.cycleRegime?.type;
    const minEdge = calculateMinEdge(regimeType);
    const edgeResult = computeEdge({ baseEdge, minEdge }, factors);

    const pass = edgeResult.decision !== 'cancel';
    return {
      pass,
      reason: `Edge: ${edgeResult.computedEdge.toFixed(3)} (retention=${edgeResult.edgeRetention.toFixed(3)}, decision=${edgeResult.decision})`,
      data: { edgeResult },
    };
  }
}