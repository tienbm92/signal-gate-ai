import { and, eq, isNull, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { marketDataCache } from '../schema';

export interface CacheEntry {
  id: string;
  symbol: string;
  dataType: string;
  candleTime: Date | null;
  data: Record<string, unknown>;
  fetchedAt: Date;
  expiresAt: Date;
  createdAt: Date;
}

export interface CacheKey {
  symbol: string;
  dataType: string;
  candleTime?: Date | null;
}

export class MarketDataRepository {
  constructor(private db: NodePgDatabase) {}

  async getCache(key: CacheKey): Promise<CacheEntry | null> {
    const conditions = [
      eq(marketDataCache.symbol, key.symbol),
      eq(marketDataCache.dataType, key.dataType),
    ];

    if (key.candleTime !== undefined) {
      conditions.push(
        key.candleTime === null
          ? isNull(marketDataCache.candleTime)
          : eq(marketDataCache.candleTime, key.candleTime)
      );
    }

    const [result] = await this.db
      .select()
      .from(marketDataCache)
      .where(and(...conditions))
      .limit(1);

    return result ? this.toCacheEntry(result) : null;
  }

  async upsertCache(key: CacheKey, data: Record<string, unknown>, ttlMs: number): Promise<void> {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlMs);

    await this.db
      .insert(marketDataCache)
      .values({
        id: crypto.randomUUID(),
        symbol: key.symbol,
        dataType: key.dataType,
        candleTime: key.candleTime ?? null,
        data,
        fetchedAt: now,
        expiresAt,
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: [marketDataCache.symbol, marketDataCache.dataType, marketDataCache.candleTime],
        set: {
          data,
          fetchedAt: now,
          expiresAt,
        },
      });
  }

  async cleanupExpired(): Promise<number> {
    const result = await this.db
      .delete(marketDataCache)
      .where(sql`${marketDataCache.expiresAt} < NOW()`)
      .returning({ id: marketDataCache.id });

    return result.length;
  }

  private toCacheEntry(row: typeof marketDataCache.$inferSelect): CacheEntry {
    return {
      id: row.id,
      symbol: row.symbol,
      dataType: row.dataType,
      candleTime: row.candleTime,
      data: row.data as Record<string, unknown>,
      fetchedAt: row.fetchedAt,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
    };
  }
}
