import { and, eq, desc, between, gte, sql, isNull, ne } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { trades } from '../schema';
import { logWarn, logInfo, logError } from '../../observation/logger';

/**
 * Calculate netPnlUsdt from gross pnlUsdt minus all fees and funding.
 * Spec: net_pnl_usdt = pnl_usdt - total_fees_usdt
 * Where total_fees_usdt = entry_fee + exit_fee + abs(funding)
 *
 * This pure function is testable in isolation.
 */
export function calculateNetPnlUsdt(pnlUsdt: number, entryFeeUsdt: number, exitFeeUsdt: number, fundingUsdt: number): number {
  const totalFees = entryFeeUsdt + exitFeeUsdt + Math.abs(fundingUsdt);
  return pnlUsdt - totalFees;
}

/**
 * Derive netPnlUsdt string from exit data.
 * Used as fallback when caller doesn't provide netPnlUsdt.
 */
function deriveNetPnlUsdt(
  pnlUsdt: string,
  data: { exitFeeUsdt?: string; totalFundingUsdt?: string; totalFeesUsdt?: string },
  existingEntryFee?: string,
): string {
  const pnl = parseFloat(pnlUsdt);
  if (isNaN(pnl)) return pnlUsdt;

  // If totalFeesUsdt is provided, use it directly
  if (data.totalFeesUsdt && data.totalFeesUsdt !== '0') {
    const fees = parseFloat(data.totalFeesUsdt);
    if (!isNaN(fees)) return String(pnl - fees);
  }

  // Otherwise sum individual fees
  const exitFee = parseFloat(data.exitFeeUsdt ?? '0');
  const funding = parseFloat(data.totalFundingUsdt ?? '0');
  const entryFee = parseFloat(existingEntryFee ?? '0');
  const totalFees = entryFee + exitFee + Math.abs(funding);

  if (totalFees === 0) return pnlUsdt;
  return String(pnl - totalFees);
}

export class TradeRepository {
  constructor(private db: NodePgDatabase) {}

  async findById(id: string) {
    const [result] = await this.db.select().from(trades).where(eq(trades.id, id));
    return result ?? null;
  }

  async findByPositionId(positionId: string) {
    return this.db.select().from(trades).where(eq(trades.positionId, positionId));
  }

  async findBySymbolAndSide(symbol: string, side: string) {
    const [result] = await this.db
      .select()
      .from(trades)
      .where(and(eq(trades.symbol, symbol), eq(trades.side, side)))
      .orderBy(desc(trades.closedAt));
    return result ?? null;
  }

  /**
   * Double-entry guard: check if there's already an OPEN trade for this prediction_id.
   * Returns the existing trade if found, null otherwise.
   * DB-level defense against double-entry bug.
   */
  async findOpenByPredictionId(predictionId: string) {
    if (!predictionId) return null;
    const [result] = await this.db
      .select()
      .from(trades)
      .where(
        and(
          eq(trades.predictionId, predictionId),
          eq(trades.exitReason, 'OPEN'),
        ),
      );
    return result ?? null;
  }

  /**
   * Get win rate for a symbol from last 30 days of trades.
   * Returns 0.5 (50%) if insufficient data (< 3 trades).
   * Used by PositionSizer for dynamic position sizing.
   */
  async getSymbolWinRate(symbol: string, days: number = 30): Promise<number> {
    try {
      const [result] = await this.db
        .select({
          total: sql<number>`count(*)::int`,
          wins: sql<number>`count(*) filter (where ${trades.netPnlUsdt} > 0)::int`,
        })
        .from(trades)
        .where(
          and(
            eq(trades.symbol, symbol),
            ne(trades.exitReason, 'OPEN'),
            gte(sql`${trades.closedAt}::timestamptz`, sql`now() - ${days} * interval '1 day'`),
          ),
        );

      if (!result || result.total < 3) {
        return 0.5; // default if insufficient data
      }

      return result.wins / result.total;
    } catch (err) {
      logWarn(`[TradeRepository] getSymbolWinRate failed for ${symbol}: ${err instanceof Error ? err.message : String(err)}`);
      return 0.5; // fallback on error
    }
  }

  async create(data: {
    id: string;
    userId: string;
    exchange: string;
    positionId: string;
    predictionId?: string;
    symbol: string;
    side: string;
    entryPrice: string;
    exitPrice: string;
    slPrice: string;
    size: string;
    closedSize: string;
    leverage: string;
    pnlUsdt: string;
    pnlPct: string;
    rawPnlPct: string;
    netPnlUsdt: string;
    exitReason: string;
    durationMinutes: number;
    peakPnlPct: string;
    maxDrawdownPct: string;
    closedAt: string;
    expectedEntryPrice?: string;
    finalSlPrice?: string;
    takeProfit?: string;
    entryFeeUsdt?: string;
    exitFeeUsdt?: string;
    totalFundingUsdt?: string;
    totalFeesUsdt?: string;
    isPartial?: boolean;
    parentTradeId?: string;
    scaleOutCount?: number;
    scaleOutTotalPnlUsdt?: string;
    gateScoreAtEntry?: string;
    fundingRateAtEntry?: string;
    mfrScoreAtEntry?: string;
    mfrLabelAtEntry?: string;
    marketDirectionAtEntry?: string;
    volumeRatioAtEntry?: string;
    rsiAtEntry?: string;
    signalTypeAtEntry?: string;
    slippageUsdt?: string;
    fillLatencyMs?: number;
    isRecovered?: boolean;
  }) {
    // ═══════════════════════════════════════════════════════════════════════════
    // DOUBLE-ENTRY GUARD — DB-level check before insert
    // Prevents creating multiple OPEN trades for the same prediction_id.
    // Also protected by UNIQUE partial index (037-fix-double-entry migration).
    // ═══════════════════════════════════════════════════════════════════════════
    if (data.predictionId && data.exitReason === 'OPEN') {
      const existing = await this.findOpenByPredictionId(data.predictionId);
      if (existing) {
        throw new Error(
          `Double-entry blocked: OPEN trade already exists for prediction_id=${data.predictionId} ` +
          `(trade ${existing.id}, symbol=${existing.symbol}, side=${existing.side})`,
        );
      }
    }

    const [result] = await this.db
      .insert(trades)
      .values({
        id: data.id,
        userId: data.userId,
        exchange: data.exchange,
        positionId: data.positionId,
        predictionId: data.predictionId,
        symbol: data.symbol,
        side: data.side,
        entryPrice: data.entryPrice,
        exitPrice: data.exitPrice,
        slPrice: data.slPrice,
        size: data.size,
        closedSize: data.closedSize,
        leverage: data.leverage,
        pnlUsdt: data.pnlUsdt,
        pnlPct: data.pnlPct,
        rawPnlPct: data.rawPnlPct,
        netPnlUsdt: data.netPnlUsdt ?? deriveNetPnlUsdt(data.pnlUsdt, data, data.entryFeeUsdt),
        exitReason: data.exitReason,
        durationMinutes: data.durationMinutes,
        peakPnlPct: data.peakPnlPct,
        maxDrawdownPct: data.maxDrawdownPct,
        closedAt: data.closedAt,
        expectedEntryPrice: data.expectedEntryPrice,
        finalSlPrice: data.finalSlPrice,
        takeProfit: data.takeProfit,
        entryFeeUsdt: data.entryFeeUsdt ?? '0',
        exitFeeUsdt: data.exitFeeUsdt ?? '0',
        totalFundingUsdt: data.totalFundingUsdt ?? '0',
        totalFeesUsdt: data.totalFeesUsdt ?? '0',
        isPartial: data.isPartial ?? false,
        parentTradeId: data.parentTradeId,
        scaleOutCount: data.scaleOutCount ?? 0,
        scaleOutTotalPnlUsdt: data.scaleOutTotalPnlUsdt,
        gateScoreAtEntry: data.gateScoreAtEntry,
        fundingRateAtEntry: data.fundingRateAtEntry,
        mfrScoreAtEntry: data.mfrScoreAtEntry,
        mfrLabelAtEntry: data.mfrLabelAtEntry,
        marketDirectionAtEntry: data.marketDirectionAtEntry,
        volumeRatioAtEntry: data.volumeRatioAtEntry,
        rsiAtEntry: data.rsiAtEntry,
        signalTypeAtEntry: data.signalTypeAtEntry,
        slippageUsdt: data.slippageUsdt,
        fillLatencyMs: data.fillLatencyMs,
        isRecovered: data.isRecovered ?? false,
      })
      .returning();
    return result;
  }

  async getTradeHistory(userId: string, limit?: number) {
    const query = this.db
      .select()
      .from(trades)
      .where(eq(trades.userId, userId))
      .orderBy(desc(trades.closedAt));
    return limit ? query.limit(limit) : query;
  }

  /**
   * Dedup: find trade with same userId, symbol, side, entryPrice (~±0.1%), closedAt (~±5 min).
   */
  async findProximate(
    userId: string,
    symbol: string,
    side: string,
    entryPrice: number,
    closedAt: string,
  ): Promise<{ id: string } | null> {
    const closedDate = new Date(closedAt);
    const windowMs = 5 * 60 * 1000; // ±5 min
    const from = new Date(closedDate.getTime() - windowMs).toISOString();
    const to = new Date(closedDate.getTime() + windowMs).toISOString();

    const results = await this.db
      .select({ id: trades.id, entryPrice: trades.entryPrice })
      .from(trades)
      .where(
        and(
          eq(trades.userId, userId),
          eq(trades.symbol, symbol),
          eq(trades.side, side),
          between(trades.closedAt, from, to),
        ),
      );

    // Check price proximity (±0.1%)
    for (const row of results) {
      const existingPrice = Number(row.entryPrice);
      const priceDiff = Math.abs(existingPrice - entryPrice) / entryPrice;
      if (priceDiff <= 0.001) {
        return { id: row.id };
      }
    }

    return null;
  }

  /**
   * Update trade exit data when position closes.
   * Finds trade by positionId and updates exit-related fields.
   * FALLBACK: If no trade record exists (recovered position), creates one.
   * FIX: If trade already has exit data, creates NEW record instead of overwriting.
   */
  async updateExit(
    positionId: string,
    data: {
      exitPrice: string;
      pnlUsdt: string;
      pnlPct: string;
      exitReason: string;
      durationMinutes: number;
      closedAt: string;
      closedSize: string;
      netPnlUsdt?: string;
      rawPnlPct?: string;
      peakPnlPct?: string;
      maxDrawdownPct?: string;
      exitFeeUsdt?: string;
      totalFundingUsdt?: string;
      totalFeesUsdt?: string;
    },
  ): Promise<{ rowCount: number } | void> {
    // FIX: Check if trade already has exit data — if so, handle carefully
    // Prevents overwriting SCALE_OUT exit with DRAWDOWN_EXIT (which was causing data loss)
    // CRITICAL: Prevents phantom duplicate trades when multiple systems race to close same position
    const existingTrades = await this.findByPositionId(positionId);
    if (existingTrades && existingTrades.length > 0) {
      const lastTrade = existingTrades[existingTrades.length - 1];
      const hasExitData = lastTrade.exitPrice && Number(lastTrade.exitPrice) > 0 && lastTrade.exitReason !== 'OPEN';
      if (hasExitData) {
        // Terminal exit reasons: position is definitively closed — DO NOT create duplicate
        // FIX 2026-06-09: Expand terminal set to include "Already closed on exchange" variants
        // These are recovery exits that shouldn't stack with prior exits
        const TERMINAL_EXITS = new Set([
          'STOP_LOSS', 'STALE_FORCE_CLOSED', 'STALE_GHOST_CLOSED',
          'ALREADY_CLOSED_BY_EXCHANGE', 'MISSING_ON_EXCHANGE',
          'EXTERNAL', 'EMERGENCY_SL_GUARD',
          // Recovery/Already closed variants — position already has a final exit
          'RECOVERY_EMERGENCY_PNL', 'GHOST_RECONCILED',
        ]);
        const TERMINAL_PATTERNS = [
          'Already closed on exchange',  // DRAWDOWN_EXIT: Already closed, SCALE_OUT: Already closed, EARLY_EXIT: Already closed
        ];
        // SCALE_OUT exits are allowed to stack (legitimate partial closes)
        // BUT "SCALE_OUT: Already closed on exchange" is a recovery exit, NOT a real scale-out
        const isRealScaleOut = lastTrade.exitReason?.startsWith('SCALE_OUT') && !lastTrade.exitReason.includes('Already closed on exchange');
        const isTerminal = TERMINAL_EXITS.has(lastTrade.exitReason) || TERMINAL_PATTERNS.some(p => lastTrade.exitReason.includes(p));

        if (isTerminal && !isRealScaleOut) {
          // Position already has a terminal exit — skip duplicate to prevent phantom PnL
          logWarn(
            `[TradeRepository] DEDUP BLOCKED: positionId=${positionId} already has terminal exit (${lastTrade.exitReason}, pnl=${lastTrade.pnlUsdt}) — skipping duplicate ${data.exitReason} (pnl=${data.pnlUsdt})`,
          );
          return { rowCount: 0 } as any;
        }

        if (!isRealScaleOut) {
          // Non-scale-out, non-terminal exit (e.g., DRAWDOWN_EXIT overwriting EARLY_EXIT)
          // Safe to create new record for legitimate state transitions
          logInfo(`[TradeRepository] updateExit: positionId=${positionId} already has exit data (${lastTrade.exitReason}) — creating new trade record`);
        }
        // For SCALE_OUT: continue to create new record (legitimate partial close)
        const newTradeId = `exit-${positionId}-${Date.now()}`;
        try {
          await this.create({
            id: newTradeId,
            userId: 'default',
            exchange: 'binance',
            positionId,
            symbol: lastTrade.symbol,
            side: lastTrade.side,
            entryPrice: String(lastTrade.entryPrice),
            exitPrice: data.exitPrice,
            slPrice: lastTrade.slPrice || '0',
            size: lastTrade.size,
            closedSize: data.closedSize,
            leverage: String(lastTrade.leverage),
            pnlUsdt: data.pnlUsdt,
            pnlPct: data.pnlPct,
            rawPnlPct: data.rawPnlPct ?? data.pnlPct,
            netPnlUsdt: data.netPnlUsdt ?? deriveNetPnlUsdt(data.pnlUsdt, data, String(lastTrade.entryFeeUsdt)),
            exitReason: data.exitReason,
            durationMinutes: data.durationMinutes,
            peakPnlPct: data.peakPnlPct ?? '0',
            maxDrawdownPct: data.maxDrawdownPct ?? '0',
            closedAt: data.closedAt,
            entryFeeUsdt: String(lastTrade.entryFeeUsdt ?? '0'),
            exitFeeUsdt: data.exitFeeUsdt ?? '0',
            totalFeesUsdt: String((parseFloat(String(lastTrade.entryFeeUsdt ?? '0')) + parseFloat(data.exitFeeUsdt ?? '0'))),
            gateScoreAtEntry: lastTrade.gateScoreAtEntry ?? undefined, // FIX: propagate gate_score for score-driven exits
          });
          logInfo(`[TradeRepository] New exit trade record created: ${newTradeId} for positionId=${positionId}`);
          // ADAPTIVE: Update symbol profile for dynamic risk tiers
          await this.updateSymbolProfileAfterTrade(lastTrade.symbol, parseFloat(data.pnlUsdt), parseFloat(data.pnlUsdt) > 0, lastTrade.side);
          return { rowCount: 1 } as any;
        } catch (createErr) {
          logError(`[TradeRepository] New exit trade creation failed for positionId=${positionId}: ${createErr instanceof Error ? createErr.message : String(createErr)}`);
        }
      }
    }

    // Normal update (or no existing trades)
    const result = await this.db
      .update(trades)
      .set({
        exitPrice: data.exitPrice,
        pnlUsdt: data.pnlUsdt,
        pnlPct: data.pnlPct,
        exitReason: data.exitReason,
        durationMinutes: data.durationMinutes,
        closedAt: data.closedAt,
        closedSize: data.closedSize,
        netPnlUsdt: data.netPnlUsdt ?? deriveNetPnlUsdt(data.pnlUsdt, data),
        rawPnlPct: data.rawPnlPct ?? data.pnlPct,
        peakPnlPct: data.peakPnlPct ?? '0',
        maxDrawdownPct: data.maxDrawdownPct ?? '0',
        exitFeeUsdt: data.exitFeeUsdt ?? '0',
        totalFundingUsdt: data.totalFundingUsdt ?? '0',
        totalFeesUsdt: data.totalFeesUsdt ?? '0',
      })
      .where(eq(trades.positionId, positionId));

    if (result?.rowCount === 0) {
      logWarn(`[TradeRepository] updateExit matched 0 rows for positionId=${positionId} — creating trade record as fallback`);
      // Fallback: create trade record for recovered positions that lack one
      // FIX: Query position table directly instead of parsing positionId (format varies)
      let symbol = 'UNKNOWN';
      let side = 'UNKNOWN';
      let entryPrice = '0';
      let leverage = '1';
      let size = data.closedSize;

      let gateScoreAtEntry: string | undefined;
      try {
        const posResult = await this.db.execute(
          `SELECT symbol, side, entry_price, leverage, size, stop_loss, gate_score_at_entry FROM positions WHERE id = '${positionId}'`,
        );
        const rows = posResult.rows as any[];
        if (rows.length > 0) {
          symbol = rows[0].symbol || 'UNKNOWN';
          side = rows[0].side || 'UNKNOWN';
          entryPrice = rows[0].entry_price || '0';
          leverage = rows[0].leverage || '1';
          size = rows[0].size || data.closedSize;
          gateScoreAtEntry = rows[0].gate_score_at_entry ?? undefined;
          logInfo(`[TradeRepository] Fallback: fetched position data for ${positionId}: ${symbol} ${side} @ ${entryPrice}`);
        } else {
          logWarn(`[TradeRepository] Fallback: position ${positionId} not found in DB — using defaults`);
        }
      } catch (err) {
        logWarn(`[TradeRepository] Fallback: failed to query position ${positionId}: ${err}`);
      }

      // Use position's stop_loss if available, otherwise calculate from entry ±6.5%
      let slPrice = '0';
      try {
        const posResult2 = await this.db.execute(
          `SELECT stop_loss FROM positions WHERE id = '${positionId}'`,
        );
        const rows2 = posResult2.rows as any[];
        if (rows2.length > 0 && rows2[0].stop_loss != null && parseFloat(rows2[0].stop_loss) > 0) {
          slPrice = rows2[0].stop_loss;
        } else {
          // Fallback: estimate SL as 6.5% from entry (hard cap from entryWorker)
          const entry = parseFloat(entryPrice);
          if (entry > 0) {
            slPrice = side === 'LONG' ? String(entry * 0.935) : String(entry * 1.065);
            logWarn(`[TradeRepository] Fallback: no stop_loss in position ${positionId} — estimated SL=${slPrice} (6.5% from entry)`);
          }
        }
      } catch (err) {
        logWarn(`[TradeRepository] Fallback: failed to read stop_loss for ${positionId}: ${err}`);
      }

      const tradeId = `fallback-${positionId}-${Date.now()}`;
      try {
        await this.create({
          id: tradeId,
          userId: 'default',
          exchange: 'binance',
          positionId,
          symbol,
          side,
          entryPrice,
          exitPrice: data.exitPrice,
          slPrice: slPrice, // Use position's stop_loss, with 6.5% fallback (was hardcoded '0')
          size,
          closedSize: data.closedSize,
          leverage,
          pnlUsdt: data.pnlUsdt,
          pnlPct: data.pnlPct,
          rawPnlPct: data.rawPnlPct ?? data.pnlPct,
          netPnlUsdt: data.netPnlUsdt ?? deriveNetPnlUsdt(data.pnlUsdt, data),
          exitReason: data.exitReason,
          durationMinutes: data.durationMinutes,
          peakPnlPct: data.peakPnlPct ?? '0',
          maxDrawdownPct: data.maxDrawdownPct ?? '0',
          closedAt: data.closedAt,
          gateScoreAtEntry, // FIX: propagate gate_score from position for score-driven exits
        });
        logInfo(`[TradeRepository] Fallback trade record created: ${tradeId} for positionId=${positionId}`);

        // Now update the newly created record
        const updateResult = await this.db
          .update(trades)
          .set({
            exitPrice: data.exitPrice,
            pnlUsdt: data.pnlUsdt,
            pnlPct: data.pnlPct,
            exitReason: data.exitReason,
            durationMinutes: data.durationMinutes,
            closedAt: data.closedAt,
            closedSize: data.closedSize,
            netPnlUsdt: data.netPnlUsdt ?? deriveNetPnlUsdt(data.pnlUsdt, data),
            rawPnlPct: data.rawPnlPct ?? data.pnlPct,
          })
          .where(eq(trades.positionId, positionId));
        return updateResult;
      } catch (createErr) {
        logError(`[TradeRepository] Fallback trade creation failed for positionId=${positionId}: ${createErr instanceof Error ? createErr.message : String(createErr)}`);
      }
    }

    return result;
  }

  /**
   * ADAPTIVE TRADING: Update symbol_profiles after each trade exit.
   * This keeps symbol performance stats current for dynamic position sizing.
   * Called from updateExit — runs as fire-and-forget SQL upsert.
   */
  async updateSymbolProfileAfterTrade(symbol: string, pnlUsdt: number, isWin: boolean, side: string): Promise<void> {
    try {
      await this.db.execute(sql`
        INSERT INTO symbol_profiles (id, user_id, exchange, symbol, display_name, long_win_rate, short_win_rate, total_trades, total_wins, total_losses, total_pnl_usdt, last_trade_at)
        SELECT
          'sp-' || ${symbol} || '-default-binance',
          'default',
          'binance',
          ${symbol},
          ${symbol},
          COALESCE(
            ROUND(COUNT(*) FILTER (WHERE t.side = 'LONG' AND t.net_pnl_usdt > 0)::numeric / NULLIF(COUNT(*) FILTER (WHERE t.side = 'LONG'), 0), 4),
            0.5
          ),
          COALESCE(
            ROUND(COUNT(*) FILTER (WHERE t.side = 'SHORT' AND t.net_pnl_usdt > 0)::numeric / NULLIF(COUNT(*) FILTER (WHERE t.side = 'SHORT'), 0), 4),
            0.5
          ),
          COUNT(*),
          COUNT(*) FILTER (WHERE t.net_pnl_usdt > 0),
          COUNT(*) FILTER (WHERE t.net_pnl_usdt <= 0),
          ROUND(SUM(t.net_pnl_usdt), 2),
          MAX(t.created_at::timestamp)::text
        FROM trades t
        WHERE t.symbol = ${symbol}
          AND t.exit_reason NOT IN ('OPEN', 'MISSING_ON_EXCHANGE')
          AND t.user_id = 'default'
        ON CONFLICT (id) DO UPDATE SET
          long_win_rate = EXCLUDED.long_win_rate,
          short_win_rate = EXCLUDED.short_win_rate,
          total_trades = EXCLUDED.total_trades,
          total_wins = EXCLUDED.total_wins,
          total_losses = EXCLUDED.total_losses,
          total_pnl_usdt = EXCLUDED.total_pnl_usdt,
          last_trade_at = EXCLUDED.last_trade_at,
          updated_at = NOW()
      `);
    } catch (err) {
      logWarn(`[TradeRepository] updateSymbolProfileAfterTrade failed for ${symbol}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async getPnlAggregation(userId: string, startDate?: string, endDate?: string) {
    const conditions = [eq(trades.userId, userId)];
    if (startDate) conditions.push(gte(trades.closedAt, startDate));
    if (endDate) conditions.push(between(trades.closedAt, startDate!, endDate));

    const results = await this.db
      .select({
        totalPnl: sql<string>`SUM(${trades.netPnlUsdt})`.as('total_pnl'),
        winCount: sql<number>`COUNT(CASE WHEN ${trades.pnlUsdt} > 0 THEN 1 END)`.as('win_count'),
        tradeCount: sql<number>`COUNT(${trades.id})`.as('trade_count'),
      })
      .from(trades)
      .where(and(...conditions));

    return {
      totalPnl: Number(results[0]?.totalPnl ?? 0),
      winCount: Number(results[0]?.winCount ?? 0),
      tradeCount: Number(results[0]?.tradeCount ?? 0),
    };
  }
}
