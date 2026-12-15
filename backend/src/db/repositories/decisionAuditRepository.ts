/**
 * DecisionAuditRepository — Database operations for decision audit records
 *
 * Pattern: Follows PredictionRepository style (constructor with db, async methods)
 * Supports: create, findBySymbol, findByCycle, findByTimeRange, getSummaryStats
 */

import { eq, and, gte, lte, sql, desc } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { decisionAudits, trades } from '../schema';
import type { DecisionAuditRecord } from '../../audit/types';

export class DecisionAuditRepository {
  constructor(private db: NodePgDatabase) {}

  /**
   * Create a new audit record in DB
   */
  async create(record: DecisionAuditRecord): Promise<void> {
    await this.db.insert(decisionAudits).values({
      id: record.id,
      symbol: record.symbol,
      cycleId: record.cycleId,
      userId: record.userId,
      exchange: record.exchange,
      timestamp: record.timestamp,

      // Queryable summaries
      gateScore: record.gate?.finalScore ?? null,
      gatePassed: record.gate?.passed ?? null,
      signalType: record.gate?.signalType ?? null,
      alignment: record.decision?.alignment ?? null,
      decisionConfidence: record.decision?.confidence ?? null,
      entryScore: record.entry?.tier1.entryScore ?? null,
      entryPassed: record.entry?.tier1.passed ?? null,
      edgeComputed: record.edge?.computedEdge ?? null,
      edgeDecision: record.edge?.decision ?? null,
      finalEnter: record.final?.shouldEnter ?? null,
      finalDirection: record.final?.direction ?? null,

      // Full JSON
      auditJson: JSON.stringify(record),
    });
  }

  /**
   * Find audit records by symbol (most recent first)
   */
  async findBySymbol(symbol: string, limit: number = 100): Promise<DecisionAuditRecord[]> {
    const rows = await this.db
      .select({ auditJson: decisionAudits.auditJson })
      .from(decisionAudits)
      .where(eq(decisionAudits.symbol, symbol))
      .orderBy(desc(decisionAudits.timestamp))
      .limit(limit);

    return rows.map((row) => JSON.parse(row.auditJson) as DecisionAuditRecord);
  }

  /**
   * Find audit records by cycle ID
   */
  async findByCycle(cycleId: number): Promise<DecisionAuditRecord[]> {
    const rows = await this.db
      .select({ auditJson: decisionAudits.auditJson })
      .from(decisionAudits)
      .where(eq(decisionAudits.cycleId, cycleId))
      .orderBy(decisionAudits.symbol);

    return rows.map((row) => JSON.parse(row.auditJson) as DecisionAuditRecord);
  }

  /**
   * Find audit records within a time range
   */
  async findByTimeRange(from: string, to: string): Promise<DecisionAuditRecord[]> {
    const rows = await this.db
      .select({ auditJson: decisionAudits.auditJson })
      .from(decisionAudits)
      .where(and(gte(decisionAudits.timestamp, from), lte(decisionAudits.timestamp, to)))
      .orderBy(desc(decisionAudits.timestamp));

    return rows.map((row) => JSON.parse(row.auditJson) as DecisionAuditRecord);
  }

  /**
   * Get summary statistics for audit records
   */
  async getSummaryStats(days: number = 7): Promise<{
    totalDecisions: number;
    entered: number;
    skipped: number;
    enterRate: number;
  }> {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

    const rows = await this.db
      .select({
        totalDecisions: sql<number>`count(*)::int`,
        entered: sql<number>`count(case when ${decisionAudits.finalEnter} = true then 1 end)::int`,
        skipped: sql<number>`count(case when ${decisionAudits.finalEnter} = false then 1 end)::int`,
      })
      .from(decisionAudits)
      .where(gte(decisionAudits.timestamp, since));

    const row = rows[0];
    const total = row?.totalDecisions ?? 0;
    const entered = row?.entered ?? 0;
    const skipped = row?.skipped ?? 0;

    return {
      totalDecisions: total,
      entered,
      skipped,
      enterRate: total > 0 ? entered / total : 0,
    };
  }

  /**
   * Get win rate grouped by signal type
   */
  async getWinRateBySignalType(days: number = 30): Promise<Array<{
    signalType: string;
    totalTrades: number;
    wins: number;
    winRate: number;
  }>> {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

    const rows = await this.db
      .select({
        signalType: decisionAudits.signalType,
        totalTrades: sql<number>`count(*)::int`,
        wins: sql<number>`count(case when ${trades.netPnlUsdt} > 0 then 1 end)::int`,
      })
      .from(decisionAudits)
      .innerJoin(
        trades,
        and(
          eq(trades.symbol, decisionAudits.symbol),
          gte(trades.createdAt, sql`${decisionAudits.timestamp}::timestamp`),
          lte(trades.createdAt, sql`${decisionAudits.timestamp}::timestamp + interval '1 hour'`)
        )
      )
      .where(
        and(
          gte(decisionAudits.timestamp, since),
          eq(decisionAudits.finalEnter, true),
          sql`${decisionAudits.signalType} is not null`
        )
      )
      .groupBy(decisionAudits.signalType)
      .orderBy(sql`count(*) desc`);

    return rows.map((row) => ({
      signalType: row.signalType ?? '',
      totalTrades: row.totalTrades,
      wins: row.wins,
      winRate: row.totalTrades > 0 ? row.wins / row.totalTrades : 0,
    }));
  }

  /**
   * Get score distribution histogram
   */
  async getScoreDistribution(days: number = 7): Promise<Array<{
    scoreBucket: string;
    count: number;
    enterCount: number;
  }>> {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

    const rows = await this.db
      .select({
        scoreBucket: sql<string>`
          case
            when ${decisionAudits.gateScore} < 5 then '0-4'
            when ${decisionAudits.gateScore} < 7 then '5-6'
            when ${decisionAudits.gateScore} < 9 then '7-8'
            else '9-10'
          end
        `,
        count: sql<number>`count(*)::int`,
        enterCount: sql<number>`count(case when ${decisionAudits.finalEnter} = true then 1 end)::int`,
      })
      .from(decisionAudits)
      .where(and(gte(decisionAudits.timestamp, since), sql`${decisionAudits.gateScore} is not null`))
      .groupBy(sql`score_bucket`)
      .orderBy(sql`score_bucket`);

    return rows.map((row) => ({
      scoreBucket: row.scoreBucket,
      count: row.count,
      enterCount: row.enterCount,
    }));
  }
}
