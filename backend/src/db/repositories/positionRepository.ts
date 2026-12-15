import { and, eq, or } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { positions, positionStateLog, predictions } from '../schema';

export class PositionRepository {
  constructor(private db: NodePgDatabase) {}

  async findById(id: string) {
    const [result] = await this.db.select().from(positions).where(eq(positions.id, id));
    return result ?? null;
  }

  async findOpenByUserId(userId: string) {
    return this.db
      .select()
      .from(positions)
      .where(
        and(
          eq(positions.userId, userId),
          or(
            eq(positions.state, 'NEW'),
            eq(positions.state, 'MONITORING'),
            eq(positions.state, 'EXITING'),
            eq(positions.state, 'RECOVERED'),
            eq(positions.state, 'HOLD'),
            eq(positions.state, 'PROFIT_ZONE'),
            eq(positions.state, 'TRAIL_ACTIVE'),
            eq(positions.state, 'TIGHTEN_SL'),
            eq(positions.state, 'EMERGENCY_CLOSE'), // FIX: Include EMERGENCY_CLOSE so ReconcileWorker matches positions in recovery mode
            eq(positions.state, 'LOCK_BE'),         // FIX: LOCK_BE is de facto open — SL at breakeven, position still active
            eq(positions.state, 'SCALE_OUT'),       // FIX: Partial close, remainder still open
            eq(positions.state, 'CLOSE_FAILED'),    // FIX: Close failed, needs reconciliation
          ),
        )
      );
  }

  async findBySymbol(userId: string, symbol: string, state?: string) {
    const conditions = [eq(positions.userId, userId), eq(positions.symbol, symbol)];
    if (state) {
      conditions.push(eq(positions.state, state));
    }
    return this.db.select().from(positions).where(and(...conditions));
  }

  /** Find recent positions by symbol+side regardless of state (for reconciliation dedup). */
  async findRecentBySymbol(userId: string, symbol: string, side: string, sinceHoursAgo: number = 24) {
    const sinceTime = new Date(Date.now() - sinceHoursAgo * 3600000).toISOString();
    const rows = await this.db
      .select()
      .from(positions)
      .where(
        and(
          eq(positions.userId, userId),
          eq(positions.symbol, symbol),
          eq(positions.side, side),
        ),
      );
    // For reconciliation dedup: check if symbol+side appeared recently, regardless of state.
    // Including CLOSED positions prevents re-recovering positions we already force-closed.
    return rows.filter(r => r.createdAt >= sinceTime);
  }

  /** Count positions created within a time window — for circuit breaker */
  async countEntriesSince(userId: string, since: Date): Promise<number> {
    const sinceIso = since.toISOString();
    const rows = await this.db
      .select({ id: positions.id, createdAt: positions.createdAt })
      .from(positions)
      .where(eq(positions.userId, userId));
    return rows.filter(r => r.createdAt >= sinceIso).length;
  }

  async create(data: {
    id: string;
    userId: string;
    exchange: string;
    predictionId: string;
    symbol: string;
    side: string;
    size: string;
    entryPrice: string;
    leverage: string;
    stopLoss?: string;
    takeProfit?: string;
    exchangePositionId?: string;
    thesisJson?: string;
    gateScoreAtEntry?: number; // Phase 2: score-driven exit thresholds
  }) {
    const [result] = await this.db
      .insert(positions)
      .values({
        id: data.id,
        userId: data.userId,
        exchange: data.exchange,
        predictionId: data.predictionId,
        symbol: data.symbol,
        side: data.side,
        size: data.size,
        entryPrice: data.entryPrice,
        leverage: data.leverage,
        stopLoss: data.stopLoss,
        takeProfit: data.takeProfit,
        state: 'NEW',
        exchangePositionId: data.exchangePositionId,
        thesisJson: data.thesisJson,
        gateScoreAtEntry: data.gateScoreAtEntry != null ? String(data.gateScoreAtEntry) : null,
      })
      .returning();
    return result;
  }

  async updateState(id: string, state: string, updates?: {
    stopLoss?: string;
    takeProfit?: string;
    peakPrice?: string;
    unrealizedPnlPct?: string;
    peakPnlPct?: string;
    drawdownFromPeak?: string;
    breakevenSet?: boolean;
    timeInPositionMin?: number;
  }) {
    const [result] = await this.db
      .update(positions)
      .set({
        state,
        updatedAt: new Date().toISOString(),
        ...updates,
      })
      .where(eq(positions.id, id))
      .returning();
    return result;
  }

  async update(id: string, data: Partial<typeof positions.$inferInsert>) {
    const [result] = await this.db
      .update(positions)
      .set({ ...data, updatedAt: new Date().toISOString() })
      .where(eq(positions.id, id))
      .returning();
    return result;
  }

  async findAllByUserId(userId: string) {
    return this.db.select().from(positions).where(eq(positions.userId, userId));
  }

  async logStateTransition(data: {
    positionId: string;
    userId: string;
    fromState: string;
    toState: string;
    triggerReason: string;
    pnlAtTransition: number;
    priceAtTransition?: string;
    stopLossAtTransition?: string;
    unrealizedPnlUsdt?: string;
    marketPriceSource?: string;
  }) {
    const id = `psl-${data.positionId}-${Date.now()}`;
    const [result] = await this.db
      .insert(positionStateLog)
      .values({
        id,
        positionId: data.positionId,
        userId: data.userId,
        fromState: data.fromState,
        toState: data.toState,
        triggerReason: data.triggerReason,
        pnlAtTransition: String(data.pnlAtTransition),
        priceAtTransition: data.priceAtTransition ?? null,
        stopLossAtTransition: data.stopLossAtTransition ?? null,
        unrealizedPnlUsdt: data.unrealizedPnlUsdt ?? null,
        marketPriceSource: data.marketPriceSource ?? null,
        createdAt: new Date().toISOString(),
      })
      .returning();
    return result;
  }

  /**
   * Insert a recovered position from exchange — creates a dummy prediction first to satisfy FK constraint.
   */
  async insertRecoveredPosition(data: {
    id: string;
    userId: string;
    exchange: string;
    symbol: string;
    side: string;
    size: string;
    entryPrice: string;
    leverage: string;
    exchangePositionId?: string;
    gateScoreAtEntry?: number; // FIX: score-driven exit thresholds for recovered positions
  }) {
    const predictionId = `__recovered-${data.id}`;
    // Insert dummy prediction to satisfy FK constraint
    await this.db.insert(predictions).values({
      id: predictionId,
      userId: data.userId,
      exchange: data.exchange,
      cycleNumber: 0,
      symbol: data.symbol,
      direction: data.side,
      confidence: '0.7',
      entryZoneHigh: data.entryPrice,
      entryZoneLow: data.entryPrice,
      invalidationLevel: '0',
      targetPrice: '0',
      thesisTtlMinutes: 0,
      status: 'RECOVERED',
      reasoning: 'Recovered from exchange by ReconcileWorker',
      createdAt: new Date().toISOString(),
    });

    // Now insert position with valid FK reference
    const [result] = await this.db.insert(positions).values({
      id: data.id,
      userId: data.userId,
      exchange: data.exchange,
      predictionId,
      symbol: data.symbol,
      side: data.side,
      size: data.size,
      entryPrice: data.entryPrice,
      leverage: data.leverage,
      state: 'RECOVERED',
      peakPrice: data.entryPrice,
      exchangePositionId: data.exchangePositionId,
      gateScoreAtEntry: data.gateScoreAtEntry != null ? String(data.gateScoreAtEntry) : null, // FIX: pass gate_score for score-driven exits
    }).returning();
    return result;
  }
}
