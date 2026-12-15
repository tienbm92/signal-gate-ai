import { and, eq, desc } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { balanceSnapshots } from '../schema';

export class BalanceRepository {
  constructor(private db: NodePgDatabase) {}

  async createSnapshot(data: {
    id: string;
    userId: string;
    exchange?: string;
    totalBalanceUsdt: string;
    availableUsdt: string;
    unrealizedPnlUsdt?: string;
    peakBalanceUsdt?: string;
    drawdownFromPeakPct?: string;
    snapshotType?: string;
  }) {
    const [result] = await this.db
      .insert(balanceSnapshots)
      .values({
        id: data.id,
        userId: data.userId,
        exchange: data.exchange,
        totalBalanceUsdt: data.totalBalanceUsdt,
        availableUsdt: data.availableUsdt,
        unrealizedPnlUsdt: data.unrealizedPnlUsdt ?? '0',
        peakBalanceUsdt: data.peakBalanceUsdt ?? '0',
        drawdownFromPeakPct: data.drawdownFromPeakPct ?? '0',
        snapshotType: data.snapshotType ?? 'cycle',
      })
      .returning();
    return result;
  }

  async getLatestBalance(userId: string, exchange?: string) {
    const conditions = [eq(balanceSnapshots.userId, userId)];
    if (exchange) conditions.push(eq(balanceSnapshots.exchange, exchange));

    const results = await this.db
      .select()
      .from(balanceSnapshots)
      .where(and(...conditions))
      .orderBy(desc(balanceSnapshots.createdAt))
      .limit(1);
    return results[0] ?? null;
  }

  async getDrawdownHistory(userId: string, limit?: number) {
    const query = this.db
      .select({
        createdAt: balanceSnapshots.createdAt,
        totalBalanceUsdt: balanceSnapshots.totalBalanceUsdt,
        drawdownFromPeakPct: balanceSnapshots.drawdownFromPeakPct,
        peakBalanceUsdt: balanceSnapshots.peakBalanceUsdt,
      })
      .from(balanceSnapshots)
      .where(eq(balanceSnapshots.userId, userId))
      .orderBy(desc(balanceSnapshots.createdAt));
    return limit ? query.limit(limit) : query;
  }
}
