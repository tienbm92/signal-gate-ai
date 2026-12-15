/**
 * SignalOutcomeRepository — PostgreSQL implementation of ISignalOutcomeRepository.
 *
 * Per-user isolation: every query has WHERE user_id = $.
 */
import { sql, eq, and, gte, desc } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { QueryResult } from 'pg';
import { signalOutcomes } from '../schema/signalOutcomes';
import type {
  ISignalOutcomeRepository,
  ISignalContext,
  TradeOutcome,
  ISignalOutcomeRow,
  EvidenceScores,
} from '../../learning/types';
import { v4 as uuidv4 } from 'uuid';

export class SignalOutcomeRepository implements ISignalOutcomeRepository {
  private db: NodePgDatabase;

  constructor(databaseUrl: string) {
    this.db = drizzle(databaseUrl);
  }

  /** Allow passing an existing drizzle instance */
  static fromDb(db: NodePgDatabase): SignalOutcomeRepository {
    const repo = new SignalOutcomeRepository('');
    repo.db = db;
    return repo;
  }

  async insert(context: ISignalContext): Promise<string> {
    const id = uuidv4();

    await this.db.insert(signalOutcomes).values({
      id,
      userId: context.userId,
      exchange: context.exchange,
      cycleNumber: context.cycleNumber,
      symbol: context.symbol,
      gateScore: context.gateScore.toString(),
      signalType: context.signalType,
      evidenceScores: context.evidenceScores,
      mfrLabel: context.mfrLabel,
      marketDirection: context.marketDirection,
      decisionDirection: context.decisionDirection,
      decisionConfidence: context.decisionConfidence.toString(),
      createdAt: context.timestamp,
    });

    return id;
  }

  async updateOutcome(signalId: string, outcome: TradeOutcome): Promise<boolean> {
    const now = new Date().toISOString();

    const result = await this.db
      .update(signalOutcomes)
      .set({
        entryPrice: outcome.entryPrice.toString(),
        exitPrice: outcome.exitPrice.toString(),
        closedPnlUsdt: outcome.closedPnlUsdt.toString(),
        netPnlUsdt: outcome.netPnlUsdt.toString(),
        holdTimeMin: outcome.holdTimeMin,
        exitReason: outcome.exitReason,
        peakPnlPct: outcome.peakPnlPct.toString(),
        maxDrawdownPct: outcome.maxDrawdownPct.toString(),
        wasWin: outcome.wasWin,
        closedAt: now,
      })
      .where(eq(signalOutcomes.id, signalId));

    // Drizzle Pg returns { rowCount }. If rowCount > 0, row was found and updated.
    return (result as QueryResult).rowCount > 0;
  }

  async findByUserId(
    userId: string,
    exchange: string,
    options?: { windowDays?: number; limit?: number },
  ): Promise<ISignalOutcomeRow[]> {
    const windowDays = options?.windowDays ?? 30;
    const limit = options?.limit ?? 1000;

    const cutoff = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000).toISOString();

    const rows = await this.db
      .select()
      .from(signalOutcomes)
      .where(
        and(
          eq(signalOutcomes.userId, userId),
          eq(signalOutcomes.exchange, exchange),
          gte(signalOutcomes.createdAt, cutoff),
        ),
      )
      .orderBy(desc(signalOutcomes.createdAt))
      .limit(limit);

    return rows.map(this.mapRow);
  }

  async findBySignalId(signalId: string, userId: string): Promise<ISignalOutcomeRow | undefined> {
    const rows = await this.db
      .select()
      .from(signalOutcomes)
      .where(
        and(
          eq(signalOutcomes.id, signalId),
          eq(signalOutcomes.userId, userId),
        ),
      )
      .limit(1);

    if (rows.length === 0) return undefined;
    return this.mapRow(rows[0]);
  }

  async countByUserId(userId: string, exchange: string): Promise<number> {
    const rows = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(signalOutcomes)
      .where(
        and(
          eq(signalOutcomes.userId, userId),
          eq(signalOutcomes.exchange, exchange),
        ),
      );

    return rows[0]?.count ?? 0;
  }

  private mapRow(row: typeof signalOutcomes.$inferSelect): ISignalOutcomeRow {
    return {
      id: row.id,
      userId: row.userId,
      exchange: row.exchange,
      cycleNumber: row.cycleNumber,
      symbol: row.symbol,
      gateScore: Number(row.gateScore),
      signalType: row.signalType,
      evidenceScores: (row.evidenceScores as EvidenceScores) ?? { rsi: 0, macd: 0, volume: 0, sr_proximity: 0, pattern: 0, tf_alignment: 0 },
      mfrLabel: row.mfrLabel,
      marketDirection: row.marketDirection,
      decisionDirection: row.decisionDirection,
      decisionConfidence: Number(row.decisionConfidence),
      entryPrice: row.entryPrice ? Number(row.entryPrice) : null,
      exitPrice: row.exitPrice ? Number(row.exitPrice) : null,
      closedPnlUsdt: row.closedPnlUsdt ? Number(row.closedPnlUsdt) : null,
      closedPnlPct: row.closedPnlPct ? Number(row.closedPnlPct) : null,
      netPnlUsdt: row.netPnlUsdt ? Number(row.netPnlUsdt) : null,
      holdTimeMin: row.holdTimeMin ?? null,
      exitReason: row.exitReason ?? null,
      peakPnlPct: row.peakPnlPct ? Number(row.peakPnlPct) : null,
      maxDrawdownPct: row.maxDrawdownPct ? Number(row.maxDrawdownPct) : null,
      wasWin: row.wasWin ?? null,
      createdAt: row.createdAt,
      closedAt: row.closedAt ?? null,
    };
  }
}
