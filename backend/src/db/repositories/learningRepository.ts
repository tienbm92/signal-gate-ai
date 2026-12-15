import { and, eq, desc, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { tradeInsights, distilledRules, patternStats, symbolProfiles } from '../schema';

export class LearningRepository {
  constructor(private db: NodePgDatabase) {}

  async createInsight(data: {
    id: string;
    userId: string;
    tradeId?: string | null;
    symbol: string;
    side?: string;
    outcome: string;
    pnlPct?: string;
    marketCondition?: Record<string, unknown>;
    keyIndicators?: Record<string, unknown>;
    lesson: string;
    confidence?: string;
  }) {
    const [result] = await this.db
      .insert(tradeInsights)
      .values({
        id: data.id,
        userId: data.userId,
        tradeId: data.tradeId,
        symbol: data.symbol,
        side: data.side,
        outcome: data.outcome,
        pnlPct: data.pnlPct,
        marketCondition: data.marketCondition,
        keyIndicators: data.keyIndicators,
        lesson: data.lesson,
        confidence: data.confidence,
      })
      .returning();
    return result;
  }

  async getInsightsByUserId(userId: string) {
    return this.db.select().from(tradeInsights).where(eq(tradeInsights.userId, userId));
  }

  async getInsightsBySymbol(userId: string, symbol: string, limit: number = 10) {
    return this.db
      .select()
      .from(tradeInsights)
      .where(and(eq(tradeInsights.userId, userId), eq(tradeInsights.symbol, symbol)))
      .orderBy(desc(tradeInsights.createdAt))
      .limit(limit);
  }

  async getSymbolStats(userId: string, symbol: string) {
    const rows = await this.db
      .select({
        totalTrades: sql<number>`COUNT(*)`.as('total_trades'),
        wins: sql<number>`COUNT(CASE WHEN ${tradeInsights.outcome} = 'WIN' THEN 1 END)`.as('wins'),
      })
      .from(tradeInsights)
      .where(and(eq(tradeInsights.userId, userId), eq(tradeInsights.symbol, symbol)));

    const { totalTrades, wins } = rows[0] || { totalTrades: 0, wins: 0 };
    return {
      totalTrades,
      wins,
      winRate: totalTrades > 0 ? wins / totalTrades : 0,
    };
  }

  async createRule(data: {
    id: string;
    userId: string;
    exchange: string;
    symbol?: string;
    ruleTag: string;
    conditions: Record<string, unknown>;
    conditionDesc?: string;
    lesson: string;
    action: string;
    confidence?: string;
  }) {
    const [result] = await this.db
      .insert(distilledRules)
      .values({
        id: data.id,
        userId: data.userId,
        exchange: data.exchange,
        symbol: data.symbol,
        ruleTag: data.ruleTag,
        conditions: data.conditions,
        conditionDesc: data.conditionDesc,
        lesson: data.lesson,
        action: data.action,
        confidence: data.confidence ?? '0',
      })
      .returning();
    return result;
  }

  async getActiveRules(userId: string, exchange: string) {
    return this.db
      .select()
      .from(distilledRules)
      .where(
        and(
          eq(distilledRules.userId, userId),
          eq(distilledRules.exchange, exchange),
          eq(distilledRules.isActive, true)
        )
      );
  }

  async upsertPatternStats(data: {
    id: string;
    userId: string;
    exchange: string;
    patternId: string;
    symbol?: string;
    direction?: string;
    occurrences?: number;
    wins?: number;
    losses?: number;
    winRate?: string;
    avgPnl?: string;
  }) {
    const [result] = await this.db
      .insert(patternStats)
      .values({
        id: data.id,
        userId: data.userId,
        exchange: data.exchange,
        patternId: data.patternId,
        symbol: data.symbol,
        direction: data.direction,
        occurrences: data.occurrences ?? 0,
        wins: data.wins ?? 0,
        losses: data.losses ?? 0,
        winRate: data.winRate ?? '0',
        avgPnl: data.avgPnl ?? '0',
      })
      .onConflictDoUpdate({
        target: patternStats.id,
        set: {
          occurrences: data.occurrences,
          wins: data.wins,
          losses: data.losses,
          winRate: data.winRate,
          avgPnl: data.avgPnl,
          lastSeen: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      })
      .returning();
    return result;
  }

  async getActivePatterns(userId: string, exchange: string) {
    return this.db
      .select()
      .from(patternStats)
      .where(
        and(
          eq(patternStats.userId, userId),
          eq(patternStats.exchange, exchange),
          eq(patternStats.isActive, true)
        )
      );
  }

  async upsertSymbolProfile(data: {
    id: string;
    userId: string;
    exchange: string;
    symbol: string;
    displayName?: string;
    volatilityTier?: string;
    longWinRate?: string;
    shortWinRate?: string;
    totalTrades?: number;
    totalWins?: number;
    totalLosses?: number;
    totalPnlUsdt?: string;
  }) {
    const [result] = await this.db
      .insert(symbolProfiles)
      .values({
        id: data.id,
        userId: data.userId,
        exchange: data.exchange,
        symbol: data.symbol,
        displayName: data.displayName,
        volatilityTier: data.volatilityTier,
        longWinRate: data.longWinRate,
        shortWinRate: data.shortWinRate,
        totalTrades: data.totalTrades,
        totalWins: data.totalWins,
        totalLosses: data.totalLosses,
        totalPnlUsdt: data.totalPnlUsdt,
      })
      .onConflictDoUpdate({
        target: symbolProfiles.id,
        set: {
          displayName: data.displayName,
          volatilityTier: data.volatilityTier,
          longWinRate: data.longWinRate,
          shortWinRate: data.shortWinRate,
          totalTrades: data.totalTrades,
          totalWins: data.totalWins,
          totalLosses: data.totalLosses,
          totalPnlUsdt: data.totalPnlUsdt,
          lastTradeAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      })
      .returning();
    return result;
  }
}
