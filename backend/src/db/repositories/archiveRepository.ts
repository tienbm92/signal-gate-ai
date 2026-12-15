import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';

// Archive rules: batch INSERT + DELETE in a single transaction
const ARCHIVE_RULES = [
  { source: 'predictions', target: 'predictions_archive', days: 30 },
  { source: 'position_state_log', target: 'position_state_log_archive', days: 90 },
  { source: 'trade_details', target: 'trade_details_archive', days: 90 },
  { source: 'audit_logs', target: 'audit_logs_archive', days: 90 },
  { source: 'llm_usage_logs', target: 'llm_usage_archive', days: 180 },
  { source: 'cycle_summaries', target: 'cycle_summaries_archive', days: 180 },
  { source: 'balance_snapshots', target: 'market_data_archive', days: 180 },
];

export class ArchiveRepository {
  constructor(private db: NodePgDatabase) {}

  async archiveTable(
    sourceTable: string,
    targetTable: string,
    olderThanDays: number
  ): Promise<number> {
    const cutoffDate = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000).toISOString();

    // Count rows to archive
    const countResult = await this.db.execute(
      sql`SELECT COUNT(*) FROM ${sql.identifier(sourceTable)} WHERE created_at < ${cutoffDate}`
    );
    const count = Number((countResult as any).rows[0]?.count ?? 0);
    if (count === 0) return 0;

    // Transactional archive: INSERT + DELETE
    await this.db.transaction(async (tx) => {
      // Step 1: Copy to archive
      await tx.execute(sql`
        INSERT INTO ${sql.identifier(targetTable)}
        SELECT *, NOW() as archived_at
        FROM ${sql.identifier(sourceTable)}
        WHERE created_at < ${cutoffDate}
      `);

      // Step 2: Delete from source
      await tx.execute(sql`
        DELETE FROM ${sql.identifier(sourceTable)}
        WHERE created_at < ${cutoffDate}
      `);
    });

    return count;
  }

  async archiveBalanceSnapshots(olderThanDays: number): Promise<number> {
    // Aggregate: daily avg before archiving
    const cutoffDate = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000).toISOString();

    await this.db.transaction(async (tx) => {
      // Aggregate daily data into archive
      await tx.execute(sql`
        INSERT INTO market_data_archive
        (user_id, exchange, total_balance_usdt, available_usdt, unrealized_pnl_usdt,
         peak_balance_usdt, drawdown_from_peak_pct, snapshot_type, created_at, archived_at)
        SELECT
          user_id, exchange,
          AVG(total_balance_usdt) as total_balance_usdt,
          AVG(available_usdt) as available_usdt,
          AVG(unrealized_pnl_usdt) as unrealized_pnl_usdt,
          AVG(peak_balance_usdt) as peak_balance_usdt,
          AVG(drawdown_from_peak_pct) as drawdown_from_peak_pct,
          'daily' as snapshot_type,
          MIN(created_at) as created_at,
          NOW() as archived_at
        FROM balance_snapshots
        WHERE created_at < ${cutoffDate}
        GROUP BY user_id, exchange, DATE(created_at)
      `);

      // Delete raw rows
      await tx.execute(sql`
        DELETE FROM balance_snapshots WHERE created_at < ${cutoffDate}
      `);
    });

    return 0; // aggregated
  }

  async archiveCycleSummaries(olderThanDays: number): Promise<number> {
    const cutoffDate = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000).toISOString();

    await this.db.transaction(async (tx) => {
      await tx.execute(sql`
        INSERT INTO cycle_summaries_archive
        (user_id, exchange, cycle_number, symbols_evaluated, symbols_qualified,
         predictions_created, entries_executed, positions_managed, config_version,
         llm_calls, llm_cost_usd, started_at, archived_at)
        SELECT
          user_id, exchange,
          MAX(cycle_number) as cycle_number,
          SUM(symbols_evaluated) as symbols_evaluated,
          SUM(symbols_qualified) as symbols_qualified,
          SUM(predictions_created) as predictions_created,
          SUM(entries_executed) as entries_executed,
          SUM(positions_managed) as positions_managed,
          MAX(config_version) as config_version,
          SUM(llm_calls) as llm_calls,
          SUM(llm_cost_usd) as llm_cost_usd,
          MIN(started_at) as started_at,
          NOW() as archived_at
        FROM cycle_summaries
        WHERE started_at < ${cutoffDate}
        GROUP BY user_id, exchange, DATE(started_at)
      `);

      await tx.execute(sql`
        DELETE FROM cycle_summaries WHERE started_at < ${cutoffDate}
      `);
    });

    return 0;
  }

  async archiveLlmUsage(olderThanDays: number): Promise<number> {
    const cutoffDate = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000).toISOString();

    await this.db.transaction(async (tx) => {
      await tx.execute(sql`
        INSERT INTO llm_usage_archive
        (user_id, cycle_number, model, provider, prompt_tokens, completion_tokens,
         latency_ms, cost_usd, success, error, created_at, archived_at)
        SELECT
          user_id, cycle_number, model, provider,
          SUM(prompt_tokens) as prompt_tokens,
          SUM(completion_tokens) as completion_tokens,
          AVG(latency_ms) as latency_ms,
          SUM(cost_usd) as cost_usd,
          BOOL_AND(success) as success,
          MAX(error) as error,
          MIN(created_at) as created_at,
          NOW() as archived_at
        FROM llm_usage_logs
        WHERE created_at < ${cutoffDate}
        GROUP BY user_id, cycle_number, model, provider, DATE(created_at)
      `);

      await tx.execute(sql`
        DELETE FROM llm_usage_logs WHERE created_at < ${cutoffDate}
      `);
    });

    return 0;
  }

  async runAllArchives(): Promise<Map<string, number>> {
    const results = new Map<string, number>();

    for (const rule of ARCHIVE_RULES) {
      try {
        const count = await this.archiveTable(rule.source, rule.target, rule.days);
        results.set(rule.source, count);
      } catch (err) {
        results.set(rule.source, -1);
        console.error(`Archive failed for ${rule.source}:`, err);
      }
    }

    // Special aggregate archives
    try {
      await this.archiveBalanceSnapshots(180);
      results.set('balance_snapshots', 0);
    } catch (err) {
      results.set('balance_snapshots', -1);
    }

    try {
      await this.archiveCycleSummaries(180);
      results.set('cycle_summaries', 0);
    } catch (err) {
      results.set('cycle_summaries', -1);
    }

    try {
      await this.archiveLlmUsage(180);
      results.set('llm_usage_logs', 0);
    } catch (err) {
      results.set('llm_usage_logs', -1);
    }

    return results;
  }
}
