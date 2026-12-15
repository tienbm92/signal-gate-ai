/**
 * ComponentStatsRepository — PostgreSQL implementation of IComponentStatsRepository.
 *
 * Per-user isolation: every query has WHERE user_id = $.
 */
import { sql, eq, and } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { componentStats } from '../schema/componentStats';
import type { IComponentStatsRepository, IComponentStatsRow } from '../../learning/types';
import { v4 as uuidv4 } from 'uuid';

export class ComponentStatsRepository implements IComponentStatsRepository {
  private db: NodePgDatabase;

  constructor(databaseUrl: string) {
    this.db = drizzle(databaseUrl);
  }

  /** Allow passing an existing drizzle instance */
  static fromDb(db: NodePgDatabase): ComponentStatsRepository {
    const repo = new ComponentStatsRepository('');
    repo.db = db;
    return repo;
  }

  async upsert(stats: IComponentStatsRow): Promise<void> {
    const now = new Date().toISOString();

    await this.db
      .insert(componentStats)
      .values({
        id: stats.id || uuidv4(),
        userId: stats.userId,
        exchange: stats.exchange,
        component: stats.component,
        regime: stats.regime,
        windowDays: stats.windowDays,
        totalSignals: stats.totalSignals,
        winCount: stats.winCount,
        lossCount: stats.lossCount,
        winRate: stats.winRate.toString(),
        avgNetPnl: stats.avgNetPnl.toString(),
        avgGateScore: stats.avgGateScore.toString(),
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [componentStats.userId, componentStats.exchange, componentStats.component, componentStats.regime, componentStats.windowDays],
        set: {
          totalSignals: sql`excluded.total_signals`,
          winCount: sql`excluded.win_count`,
          lossCount: sql`excluded.loss_count`,
          winRate: sql`excluded.win_rate`,
          avgNetPnl: sql`excluded.avg_net_pnl`,
          avgGateScore: sql`excluded.avg_gate_score`,
          updatedAt: now,
        },
      });
  }

  async findByUserId(
    userId: string,
    exchange: string,
    options?: { component?: string; regime?: string; windowDays?: number },
  ): Promise<IComponentStatsRow[]> {
    const conditions = [
      eq(componentStats.userId, userId),
      eq(componentStats.exchange, exchange),
    ];

    if (options?.component) {
      conditions.push(eq(componentStats.component, options.component));
    }
    if (options?.regime) {
      conditions.push(eq(componentStats.regime, options.regime));
    }
    if (options?.windowDays) {
      conditions.push(eq(componentStats.windowDays, options.windowDays));
    }

    const rows = await this.db
      .select()
      .from(componentStats)
      .where(and(...conditions));

    return rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      exchange: row.exchange,
      component: row.component,
      regime: row.regime,
      windowDays: row.windowDays,
      totalSignals: row.totalSignals,
      winCount: row.winCount,
      lossCount: row.lossCount,
      winRate: Number(row.winRate),
      avgNetPnl: Number(row.avgNetPnl),
      avgGateScore: Number(row.avgGateScore),
      updatedAt: row.updatedAt,
    }));
  }

  async deleteByUserId(userId: string, exchange: string): Promise<void> {
    await this.db
      .delete(componentStats)
      .where(
        and(
          eq(componentStats.userId, userId),
          eq(componentStats.exchange, exchange),
        ),
      );
  }
}
