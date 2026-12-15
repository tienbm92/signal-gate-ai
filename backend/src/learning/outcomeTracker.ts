/**
 * OutcomeTracker — L8 Signal Outcome Tracking
 *
 * Pure data capture: ghi nhận signal context khi emit + outcome khi trade close.
 * Không side effects, không gọi LLM. Query trả raw data → caller decide format.
 *
 * Usage:
 *   const tracker = OutcomeTracker.create(databaseUrl);
 *   await tracker.captureSignalContext({...});
 *   await tracker.fillOutcome(signalId, {...});
 */
import { sql, and, gte, eq } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { signalOutcomes } from '../db/schema/signalOutcomes';
import {
  IOutcomeTracker,
  ISignalContext,
  TradeOutcome,
  CaptureResult,
  ScoreBucket,
  ComponentPerf,
  SignalTypePerf,
  AuditReport,
  ISignalOutcomeRepository,
  IComponentStatsRepository,
  EvidenceScores,
} from './types';
import { SignalOutcomeRepository } from '../db/repositories/signalOutcomeRepository';
import { ComponentStatsRepository } from '../db/repositories/componentStatsRepository';
import { logInfo, logWarn } from '../observation/logger';
import { OutcomeTrackingError } from '../errors/outcomeTracking';
import { v4 as uuidv4 } from 'uuid';

// Window days constants
const WINDOW_7 = 7;
const WINDOW_14 = 14;
const WINDOW_30 = 30;
const ALL_WINDOWS = [WINDOW_7, WINDOW_14, WINDOW_30];

// Component names — must match L3 evidence names
const COMPONENTS = ['rsi', 'macd', 'volume', 'sr_proximity', 'pattern', 'tf_alignment'] as const;

// Regime values — match MFR labels
const REGIMES = ['LOW', 'MODERATE', 'ELEVATED', 'HIGH'] as const;

export class OutcomeTracker implements IOutcomeTracker {
  private signalRepo: ISignalOutcomeRepository;
  private statsRepo: IComponentStatsRepository;
  private db: NodePgDatabase;

  constructor(
    signalRepo: ISignalOutcomeRepository,
    statsRepo: IComponentStatsRepository,
    db: NodePgDatabase,
  ) {
    this.signalRepo = signalRepo;
    this.statsRepo = statsRepo;
    this.db = db;
  }

  /** Factory: create from database URL */
  static create(databaseUrl: string): OutcomeTracker {
    const db = drizzle(databaseUrl);
    const signalRepo = SignalOutcomeRepository.fromDb(db);
    const statsRepo = ComponentStatsRepository.fromDb(db);
    return new OutcomeTracker(signalRepo, statsRepo, db);
  }

  /** Factory: create from existing drizzle instance */
  static fromDb(db: NodePgDatabase): OutcomeTracker {
    const signalRepo = SignalOutcomeRepository.fromDb(db);
    const statsRepo = ComponentStatsRepository.fromDb(db);
    return new OutcomeTracker(signalRepo, statsRepo, db);
  }

  // ═══════════════════════════════════════════════════════════════
  // CAPTURE — Signal context at Decision Domain output
  // ═══════════════════════════════════════════════════════════════

  async captureSignalContext(context: ISignalContext): Promise<CaptureResult> {
    try {
      this.validateSignalContext(context);

      const signalId = await this.signalRepo.insert(context);

      logInfo('[OutcomeTracker] Signal captured', {
        userId: context.userId,
        exchange: context.exchange,
        cycleNumber: context.cycleNumber,
        signalId,
        symbol: context.symbol,
        gateScore: context.gateScore,
      });

      return { ok: true, signalId };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logWarn('[OutcomeTracker] Signal capture failed', {
        userId: context.userId,
        exchange: context.exchange,
        symbol: context.symbol,
        error: message,
      });

      return {
        ok: false,
        error: { code: 'CAPTURE_FAILED', message },
      };
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // FILL — Trade outcome at Position Domain close
  // ═══════════════════════════════════════════════════════════════

  async fillOutcome(signalId: string, outcome: TradeOutcome): Promise<CaptureResult> {
    try {
      const updated = await this.signalRepo.updateOutcome(signalId, outcome);

      if (!updated) {
        return {
          ok: false,
          error: { code: 'SIGNAL_NOT_FOUND', message: `Signal ${signalId} not found` },
        };
      }

      logInfo('[OutcomeTracker] Outcome filled', {
        signalId,
        wasWin: outcome.wasWin,
        netPnlUsdt: outcome.netPnlUsdt,
      });

      return { ok: true, signalId };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logWarn('[OutcomeTracker] Outcome fill failed', {
        signalId,
        error: message,
      });

      return {
        ok: false,
        error: { code: 'FILL_FAILED', message },
      };
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // REBUILD — Roll-up component stats from signal_outcomes
  // ═══════════════════════════════════════════════════════════════

  async rebuildComponentStats(userId: string, exchange: string): Promise<void> {
    const start = Date.now();
    logInfo('[OutcomeTracker] Rebuilding component stats', { userId, exchange });

    try {
      // Clear existing stats for this user/exchange
      await this.statsRepo.deleteByUserId(userId, exchange);

      // For each window, component, regime — compute roll-up
      for (const windowDays of ALL_WINDOWS) {
        const cutoff = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000).toISOString();

        for (const component of COMPONENTS) {
          for (const regime of REGIMES) {
            const stats = await this.computeComponentStat(userId, exchange, component, regime, cutoff);

            await this.statsRepo.upsert({
              id: uuidv4(),
              userId,
              exchange,
              component,
              regime,
              windowDays,
              totalSignals: stats.totalSignals,
              winCount: stats.winCount,
              lossCount: stats.lossCount,
              winRate: stats.winRate,
              avgNetPnl: stats.avgNetPnl,
              avgGateScore: stats.avgGateScore,
              updatedAt: new Date().toISOString(),
            });
          }
        }
      }

      const duration = Date.now() - start;
      logInfo('[OutcomeTracker] Component stats rebuilt', {
        userId,
        exchange,
        durationMs: duration,
        rows: ALL_WINDOWS.length * COMPONENTS.length * REGIMES.length,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logWarn('[OutcomeTracker] Component stats rebuild failed', {
        userId,
        exchange,
        error: message,
      });
      throw new OutcomeTrackingError('REBUILD_FAILED', `Rebuild failed: ${message}`, { userId, exchange });
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // QUERY — Score calibration
  // ═══════════════════════════════════════════════════════════════

  async getScoreCalibration(
    userId: string,
    exchange: string,
    windowDays: number,
  ): Promise<ScoreBucket[]> {
    const cutoff = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000).toISOString();

    // Only consider signals that have been closed (have outcomes)
    const rows = await this.db
      .select()
      .from(signalOutcomes)
      .where(
        and(
          eq(signalOutcomes.userId, userId),
          eq(signalOutcomes.exchange, exchange),
          gte(signalOutcomes.createdAt, cutoff),
          sql`${signalOutcomes.wasWin} IS NOT NULL`,
        ),
      );

    // Bucket by score range
    const buckets = new Map<string, { total: number; wins: number; pnlSum: number }>();

    for (const row of rows) {
      const score = Number(row.gateScore);
      const bucketKey = `${Math.floor(score / 1) * 1.0}-${Math.floor(score / 1) * 1.0 + 0.9}`;
      const wasWin = row.wasWin === true;
      const netPnl = row.netPnlUsdt ? Number(row.netPnlUsdt) : 0;

      const bucket = buckets.get(bucketKey) ?? { total: 0, wins: 0, pnlSum: 0 };
      bucket.total++;
      if (wasWin) bucket.wins++;
      bucket.pnlSum += netPnl;
      buckets.set(bucketKey, bucket);
    }

    return Array.from(buckets.entries())
      .sort(([a], [b]) => parseFloat(a) - parseFloat(b))
      .map(([scoreRange, data]) => ({
        scoreRange,
        totalSignals: data.total,
        winCount: data.wins,
        lossCount: data.total - data.wins,
        winRate: data.total > 0 ? data.wins / data.total : 0,
        avgNetPnl: data.total > 0 ? data.pnlSum / data.total : 0,
      }));
  }

  // ═══════════════════════════════════════════════════════════════
  // QUERY — Component performance
  // ═══════════════════════════════════════════════════════════════

  async getComponentPerformance(
    userId: string,
    exchange: string,
    windowDays: number,
  ): Promise<ComponentPerf[]> {
    return this.statsRepo.findByUserId(userId, exchange, { windowDays });
  }

  // ═══════════════════════════════════════════════════════════════
  // QUERY — Signal type effectiveness
  // ═══════════════════════════════════════════════════════════════

  async getSignalTypeEffectiveness(
    userId: string,
    exchange: string,
    windowDays: number,
  ): Promise<SignalTypePerf[]> {
    const cutoff = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000).toISOString();

    const rows = await this.db
      .select()
      .from(signalOutcomes)
      .where(
        and(
          eq(signalOutcomes.userId, userId),
          eq(signalOutcomes.exchange, exchange),
          gte(signalOutcomes.createdAt, cutoff),
          sql`${signalOutcomes.wasWin} IS NOT NULL`,
        ),
      );

    // Group by signalType + mfrLabel
    const groups = new Map<string, { total: number; wins: number; pnlSum: number; scoreSum: number }>();

    for (const row of rows) {
      const key = `${row.signalType}|${row.mfrLabel}`;
      const wasWin = row.wasWin === true;
      const netPnl = row.netPnlUsdt ? Number(row.netPnlUsdt) : 0;
      const gateScore = Number(row.gateScore);

      const group = groups.get(key) ?? { total: 0, wins: 0, pnlSum: 0, scoreSum: 0 };
      group.total++;
      if (wasWin) group.wins++;
      group.pnlSum += netPnl;
      group.scoreSum += gateScore;
      groups.set(key, group);
    }

    return Array.from(groups.entries()).map(([key, data]) => {
      const [signalType, regime] = key.split('|');
      return {
        signalType,
        regime,
        windowDays,
        totalSignals: data.total,
        winCount: data.wins,
        lossCount: data.total - data.wins,
        winRate: data.total > 0 ? data.wins / data.total : 0,
        avgNetPnl: data.total > 0 ? data.pnlSum / data.total : 0,
        avgGateScore: data.total > 0 ? data.scoreSum / data.total : 0,
      };
    });
  }

  // ═══════════════════════════════════════════════════════════════
  // FULL AUDIT REPORT
  // ═══════════════════════════════════════════════════════════════

  async generateAuditReport(userId: string, exchange: string): Promise<AuditReport> {
    const windowDays = WINDOW_30;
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
      );

    const totalSignals = rows.length;
    const closedRows = rows.filter((r) => r.wasWin !== null);
    const totalClosed = closedRows.length;

    const wins = closedRows.filter((r) => r.wasWin === true).length;
    const overallWinRate = totalClosed > 0 ? wins / totalClosed : 0;
    const pnlSum = closedRows.reduce((sum, r) => sum + (r.netPnlUsdt ? Number(r.netPnlUsdt) : 0), 0);
    const overallAvgNetPnl = totalClosed > 0 ? pnlSum / totalClosed : 0;

    const [scoreCalibration, componentPerformance, signalTypeEffectiveness] = await Promise.all([
      this.getScoreCalibration(userId, exchange, windowDays),
      this.getComponentPerformance(userId, exchange, windowDays),
      this.getSignalTypeEffectiveness(userId, exchange, windowDays),
    ]);

    return {
      userId,
      exchange,
      generatedAt: new Date().toISOString(),
      totalSignals,
      totalClosed,
      overallWinRate,
      overallAvgNetPnl,
      scoreCalibration,
      componentPerformance,
      signalTypeEffectiveness,
    };
  }

  // ═══════════════════════════════════════════════════════════════
  // PRIVATE HELPERS
  // ═══════════════════════════════════════════════════════════════

  /**
   * Compute stats for one component + regime combo.
   * "Component strong" = evidence score >= 0.5 for that component.
   */
  private async computeComponentStat(
    userId: string,
    exchange: string,
    component: string,
    regime: string,
    cutoff: string,
  ): Promise<{ totalSignals: number; winCount: number; lossCount: number; winRate: number; avgNetPnl: number; avgGateScore: number }> {
    const rows = await this.db
      .select()
      .from(signalOutcomes)
      .where(
        and(
          eq(signalOutcomes.userId, userId),
          eq(signalOutcomes.exchange, exchange),
          eq(signalOutcomes.mfrLabel, regime),
          gte(signalOutcomes.createdAt, cutoff),
          sql`${signalOutcomes.wasWin} IS NOT NULL`,
        ),
      );

    // Filter to signals where this component has a strong score (>= 0.5)
    const filtered = rows.filter((row) => {
      const scores = row.evidenceScores as Record<string, number> | null;
      if (!scores) return false;
      const score = scores[component];
      return score !== undefined && score >= 0.5;
    });

    const totalSignals = filtered.length;
    const winCount = filtered.filter((r) => r.wasWin === true).length;
    const lossCount = totalSignals - winCount;
    const pnlSum = filtered.reduce((sum, r) => sum + (r.netPnlUsdt ? Number(r.netPnlUsdt) : 0), 0);
    const scoreSum = filtered.reduce((sum, r) => sum + Number(r.gateScore), 0);

    return {
      totalSignals,
      winCount,
      lossCount,
      winRate: totalSignals > 0 ? winCount / totalSignals : 0,
      avgNetPnl: totalSignals > 0 ? pnlSum / totalSignals : 0,
      avgGateScore: totalSignals > 0 ? scoreSum / totalSignals : 0,
    };
  }

  /**
   * Validate signal context at capture time.
   */
  private validateSignalContext(ctx: ISignalContext): void {
    if (!ctx.userId || !ctx.exchange || !ctx.symbol) {
      throw new OutcomeTrackingError('INVALID_CONTEXT', 'userId, exchange, and symbol are required');
    }
    if (ctx.gateScore < 0 || ctx.gateScore > 10) {
      throw new OutcomeTrackingError('INVALID_GATE_SCORE', `gateScore must be 0-10, got ${ctx.gateScore}`);
    }
    if (ctx.decisionConfidence < 0 || ctx.decisionConfidence > 1) {
      throw new OutcomeTrackingError('INVALID_CONFIDENCE', `decisionConfidence must be 0-1, got ${ctx.decisionConfidence}`);
    }

    // Validate evidence scores have all L3 keys
    // Clamp each score to [0, 1] — upstream may produce slightly out-of-range values
    const requiredKeys: (keyof EvidenceScores)[] = ['rsi', 'macd', 'volume', 'sr_proximity', 'pattern', 'tf_alignment'];
    const clampedScores: Record<string, number> = {};
    for (const key of requiredKeys) {
      const val = (ctx.evidenceScores as unknown as Record<string, unknown>)[key];
      if (typeof val !== 'number') {
        throw new OutcomeTrackingError(
          'INVALID_EVIDENCE_SCORE',
          `evidenceScores.${key} must be number, got ${val}`,
        );
      }
      clampedScores[key] = Math.max(0, Math.min(1, val));
    }
    // Replace context scores with clamped versions for downstream use
    (ctx as any).evidenceScores = clampedScores;
  }
}

