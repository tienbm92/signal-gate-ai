import { and, eq, lt, gte, isNull, or } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { predictions } from '../schema';

export class PredictionRepository {
  constructor(private db: NodePgDatabase) {}

  async findById(id: string) {
    const [result] = await this.db.select().from(predictions).where(eq(predictions.id, id));
    return result ?? null;
  }

  async findByUserAndStatus(userId: string, status: string) {
    return this.db
      .select()
      .from(predictions)
      .where(and(eq(predictions.userId, userId), eq(predictions.status, status)));
  }

  async create(data: {
    id: string;
    userId: string;
    exchange: string;
    cycleNumber: number;
    symbol: string;
    direction: string;
    confidence: string;
    entryZoneHigh: string;
    entryZoneLow: string;
    invalidationLevel: string;
    targetPrice: string;
    reasoning?: string;
    expiresAt?: string;
    gateScore?: number;
  }) {
    const [result] = await this.db
      .insert(predictions)
      .values({
        id: data.id,
        userId: data.userId,
        exchange: data.exchange,
        cycleNumber: data.cycleNumber,
        symbol: data.symbol,
        direction: data.direction,
        confidence: data.confidence,
        entryZoneHigh: data.entryZoneHigh,
        entryZoneLow: data.entryZoneLow,
        invalidationLevel: data.invalidationLevel,
        targetPrice: data.targetPrice,
        reasoning: data.reasoning,
        status: 'PENDING',
        expiresAt: data.expiresAt,
        gateScore: data.gateScore != null ? String(data.gateScore) : undefined,
      })
      .returning();
    return result;
  }

  async updateStatus(id: string, status: 'FILLED' | 'EXPIRED' | 'CANCELLED', skipReason?: string) {
    const [result] = await this.db
      .update(predictions)
      .set({ status, skipReason })
      .where(eq(predictions.id, id))
      .returning();
    return result;
  }

  /**
   * Atomically update prediction status ONLY if it's currently PENDING.
   * Returns true if the update was applied, false if it was already changed.
   * Used as double-entry guard in triggerEntry.
   */
  async updateStatusIfPending(id: string, status: 'FILLED'): Promise<boolean> {
    const result = await this.db
      .update(predictions)
      .set({ status })
      .where(and(eq(predictions.id, id), eq(predictions.status, 'PENDING')));
    return (result.rowCount ?? 0) > 0;
  }

  async expireOldPredictions(beforeDate: string) {
    return this.db
      .update(predictions)
      .set({ status: 'EXPIRED' })
      .where(and(eq(predictions.status, 'PENDING'), lt(predictions.createdAt, beforeDate)));
  }

  async getPendingPredictions(userId: string) {
    return this.db
      .select()
      .from(predictions)
      .where(
        and(
          eq(predictions.userId, userId),
          eq(predictions.status, 'PENDING'),
          or(
            isNull(predictions.expiresAt),
            gte(predictions.expiresAt, new Date().toISOString())
          )
        )
      );
  }

  async updateInvalidation(id: string, invalidationLevel: string) {
    const [result] = await this.db
      .update(predictions)
      .set({ invalidationLevel })
      .where(eq(predictions.id, id))
      .returning();
    return result;
  }

  async updateEdgeRetention(id: string, edgeRetention: number) {
    const [result] = await this.db
      .update(predictions)
      .set({ edgeRetention: String(edgeRetention) })
      .where(eq(predictions.id, id))
      .returning();
    return result;
  }

  async findByStatus(status: string) {
    return this.db
      .select()
      .from(predictions)
      .where(eq(predictions.status, status));
  }

  async expireByStatus(beforeDate: string, status: string = 'PENDING') {
    return this.db
      .update(predictions)
      .set({ status: 'EXPIRED' })
      .where(and(
        eq(predictions.status, status),
        or(
          isNull(predictions.expiresAt),
          lt(predictions.expiresAt, beforeDate)
        ),
      ));
  }

  /** Expire predictions where expiresAt has passed (real-time expiry, not based on created_at) */
  async expireByExpiryDate(nowIso: string, status: string = 'PENDING') {
    return this.db
      .update(predictions)
      .set({ status: 'EXPIRED' })
      .where(and(
        eq(predictions.status, status),
        lt(predictions.expiresAt, nowIso),
      ));
  }
}
