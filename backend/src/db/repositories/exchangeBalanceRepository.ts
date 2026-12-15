import { and, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { exchangeBalances } from '../schema';

export class ExchangeBalanceRepository {
  constructor(private db: NodePgDatabase) {}

  async findById(id: string) {
    const [result] = await this.db.select().from(exchangeBalances).where(eq(exchangeBalances.id, id));
    return result ?? null;
  }

  async findByUserExchangeAsset(userId: string, exchange: string, asset: string) {
    const [result] = await this.db
      .select()
      .from(exchangeBalances)
      .where(
        and(
          eq(exchangeBalances.userId, userId),
          eq(exchangeBalances.exchange, exchange),
          eq(exchangeBalances.asset, asset)
        )
      );
    return result ?? null;
  }

  async findByUserId(userId: string) {
    return this.db.select().from(exchangeBalances).where(eq(exchangeBalances.userId, userId));
  }

  async upsert(data: {
    id: string;
    userId: string;
    exchange: string;
    asset: string;
    free: string;
    locked: string;
    total: string;
  }) {
    const [result] = await this.db
      .insert(exchangeBalances)
      .values({
        id: data.id,
        userId: data.userId,
        exchange: data.exchange,
        asset: data.asset,
        free: data.free,
        locked: data.locked,
        total: data.total,
      })
      .onConflictDoUpdate({
        target: exchangeBalances.id,  // Use PK instead of unique index (which was dropped)
        set: {
          free: data.free,
          locked: data.locked,
          total: data.total,
          fetchedAt: new Date().toISOString(),
        },
      })
      .returning();
    return result;
  }

  /** Insert new balance row (for history tracking — bypasses unique constraint) */
  async insertHistory(data: {
    userId: string;
    exchange: string;
    asset: string;
    free: string;
    locked: string;
    total: string;
  }) {
    const [result] = await this.db
      .insert(exchangeBalances)
      .values({
        id: `balance-hist-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        userId: data.userId,
        exchange: data.exchange,
        asset: data.asset,
        free: data.free,
        locked: data.locked,
        total: data.total,
      })
      .onConflictDoNothing()
      .returning();
    return result;
  }
}
