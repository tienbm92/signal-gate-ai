import { and, eq, gte, isNull, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { symbolCooldowns } from '../schema';

export class CooldownRepository {
  constructor(private db: NodePgDatabase) {}

  async findByUserExchangeSymbol(userId: string, exchange: string, symbol: string) {
    const [result] = await this.db
      .select()
      .from(symbolCooldowns)
      .where(
        and(
          eq(symbolCooldowns.userId, userId),
          eq(symbolCooldowns.exchange, exchange),
          eq(symbolCooldowns.symbol, symbol)
        )
      );
    return result ?? null;
  }

  async upsert(data: {
    userId: string;
    exchange: string;
    symbol: string;
    cancelStreak?: number;
    cooldownUntil?: string;
    lastCancelled?: string;
    cooldownType?: string;
  }) {
    const [result] = await this.db
      .insert(symbolCooldowns)
      .values({
        userId: data.userId,
        exchange: data.exchange,
        symbol: data.symbol,
        cancelStreak: data.cancelStreak ?? 0,
        cooldownUntil: data.cooldownUntil,
        lastCancelled: data.lastCancelled,
        cooldownType: data.cooldownType,
      })
      .onConflictDoUpdate({
        target: [symbolCooldowns.userId, symbolCooldowns.exchange, symbolCooldowns.symbol],
        set: {
          cancelStreak: data.cancelStreak,
          cooldownUntil: data.cooldownUntil,
          lastCancelled: data.lastCancelled,
          cooldownType: data.cooldownType,
          updatedAt: new Date().toISOString(),
        },
      })
      .returning();
    return result;
  }

  async persistRecoveryFail(userId: string, exchange: string, symbol: string, cooldownHours: number = 4) {
    const cooldownUntil = new Date(Date.now() + cooldownHours * 60 * 60 * 1000).toISOString();
    return this.upsert({
      userId,
      exchange,
      symbol,
      cooldownUntil,
      cooldownType: 'RECOVERY_EMERGENCY_PNL',
    });
  }

  async isRecoveryBanned(userId: string, exchange: string, symbol: string): Promise<boolean> {
    const now = new Date().toISOString();
    const [result] = await this.db
      .select()
      .from(symbolCooldowns)
      .where(
        and(
          eq(symbolCooldowns.userId, userId),
          eq(symbolCooldowns.exchange, exchange),
          eq(symbolCooldowns.symbol, symbol),
          eq(symbolCooldowns.cooldownType, 'RECOVERY_EMERGENCY_PNL'),
          gte(symbolCooldowns.cooldownUntil, now)
        )
      );
    return !!result;
  }

  async incrementStreak(userId: string, exchange: string, symbol: string) {
    const [result] = await this.db
      .update(symbolCooldowns)
      .set({
        cancelStreak: sql`${symbolCooldowns.cancelStreak} + 1`,
        lastCancelled: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      .where(
        and(
          eq(symbolCooldowns.userId, userId),
          eq(symbolCooldowns.exchange, exchange),
          eq(symbolCooldowns.symbol, symbol)
        )
      )
      .returning();
    return result;
  }

  async resetStreak(userId: string, exchange: string, symbol: string) {
    const [result] = await this.db
      .update(symbolCooldowns)
      .set({
        cancelStreak: 0,
        cooldownUntil: null,
        updatedAt: new Date().toISOString(),
      })
      .where(
        and(
          eq(symbolCooldowns.userId, userId),
          eq(symbolCooldowns.exchange, exchange),
          eq(symbolCooldowns.symbol, symbol)
        )
      )
      .returning();
    return result;
  }

  async getActiveCooldowns(userId: string) {
    const now = new Date().toISOString();
    return this.db
      .select()
      .from(symbolCooldowns)
      .where(
        and(
          eq(symbolCooldowns.userId, userId),
          gte(symbolCooldowns.cooldownUntil, now)
        )
      );
  }
}
