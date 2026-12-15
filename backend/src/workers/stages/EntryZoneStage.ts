/**
 * EntryZoneStage — Recalculates entry zone from real S/R levels.
 *
 * Thin wrapper around EntryZoneManager (already extracted shared module).
 * Recalculates entry_zone when current zone is too generic (span > 3%).
 */

import type { PipelineStage, PipelineContext, StageResult } from '../../pipeline/types';
import { recalcEntryZoneFromSR } from '../../domains/entry/entryZoneManager';
import { detectSupportResistance as detectSR } from '../../dataFilter/v2EntryLogic';
import { getEntryZoneMultiplier } from '../../config/dynamicLeverage';
import { parseTtlToMs } from '../../domains/entry/indicators';

// ─── Context ───────────────────────────────────────────────────────────────

export interface EntryZoneCtx extends PipelineContext {
  prediction?: {
    symbol: string;
    direction: string;
    entry_zone_high?: number | null;
    entry_zone_low?: number | null;
    gate_score?: number | null;
    thesis_ttl?: string | null;
    created_at?: string | null;
    timeframe?: string | null;
  };
  fetchCandles?: (symbol: string, timeframe: string, limit: number) => Promise<Array<{ close: number; high: number; low: number }>>;
  currentPrice?: number;
}

// ─── Stage ─────────────────────────────────────────────────────────────────

export class EntryZoneStage implements PipelineStage {
  readonly name = 'EntryZone';

  private fetchCandles: (symbol: string, timeframe: string, limit: number) => Promise<any[]>;

  constructor(fetchCandles?: (symbol: string, timeframe: string, limit: number) => Promise<any[]>) {
    this.fetchCandles = fetchCandles ?? (async () => []);
  }

  async execute(ctx: EntryZoneCtx): Promise<StageResult> {
    const prediction = ctx.prediction;
    if (!prediction) return { pass: true, reason: 'No prediction — no-op' };

    const currentPrice = ctx.currentPrice ?? 0;
    const hasZone = prediction.entry_zone_high != null && prediction.entry_zone_low != null;

    if (hasZone) {
      const zoneSpan = (prediction.entry_zone_high! - prediction.entry_zone_low!) / Math.max(currentPrice, 1);
      if (zoneSpan <= 0.03) {
        return { pass: true, reason: 'Entry zone already tight' };
      }
    }

    try {
      const candles = await this.fetchCandles(prediction.symbol, prediction.timeframe || '1h', 100);
      if (candles.length < 50) {
        return { pass: true, reason: 'Not enough candles for S/R detection' };
      }

      const srLevels = detectSR(candles);
      const gateScore = prediction.gate_score != null ? Number(prediction.gate_score) : undefined;
      const zoneResult = getEntryZoneMultiplier(gateScore);

      if (prediction.created_at && prediction.thesis_ttl) {
        const createdAtStr = prediction.created_at.endsWith('Z') ? prediction.created_at : prediction.created_at + 'Z';
        const ttlMs = parseTtlToMs(prediction.thesis_ttl);
        const remainingMs = ttlMs - (Date.now() - new Date(createdAtStr).getTime());
        if (remainingMs < 300_000) {
          return { pass: true, reason: 'TTL too low for zone recalculation' };
        }
      }

      const result = recalcEntryZoneFromSR({
        direction: prediction.direction as 'LONG' | 'SHORT',
        currentPrice,
        entryZoneLow: prediction.entry_zone_low ?? null,
        entryZoneHigh: prediction.entry_zone_high ?? null,
        srLevels,
        zoneMultiplier: zoneResult.multiplier,
      });

      if (result.recalculated && result.entryZoneLow != null && result.entryZoneHigh != null) {
        return {
          pass: true,
          reason: `Zone recalculated: ${result.entryZoneLow.toFixed(2)}-${result.entryZoneHigh.toFixed(2)}`,
          data: {
            prediction: {
              ...prediction,
              entry_zone_low: result.entryZoneLow,
              entry_zone_high: result.entryZoneHigh,
            },
          },
        };
      }

      return { pass: true, reason: 'Zone unchanged' };
    } catch (err) {
      return { pass: true, reason: `EntryZone recalc failed (non-blocking): ${err}` };
    }
  }
}