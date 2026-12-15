/**
 * AuditService — Singleton managing DecisionAuditCollector + persistence
 *
 * Workers import `auditService` to:
 * 1. Get the shared collector (push partial data from each layer)
 * 2. Finalize records (assembles all layers → persist to DB + JSONL)
 *
 * Lifecycle:
 * - Scanner pushes Gate + Decision data
 * - EntryWorker pushes Entry + Edge data, finalizes record
 * - Finalized records are written to DB (queryable) + JSONL (backup/replay)
 */

import { DecisionAuditCollector } from './decisionAuditCollector';
import { auditFileWriter } from './auditFileWriter';
import type { DecisionAuditRecord } from './types';
import { logError } from '../observation/logger';

const DEFAULT_USER_ID = 'default';
const DEFAULT_EXCHANGE = 'binance';

class AuditService {
  private collector: DecisionAuditCollector;
  private userId: string;
  private exchange: string;
  private initialized = false;

  constructor() {
    this.userId = DEFAULT_USER_ID;
    this.exchange = DEFAULT_EXCHANGE;
    this.collector = new DecisionAuditCollector(this.userId, this.exchange);
  }

  /**
   * Initialize with DB repository.
   * Call from bootstrapV3 after DB connection is ready.
   */
  initialize(userId?: string, exchange?: string): void {
    if (userId) this.userId = userId;
    if (exchange) this.exchange = exchange;
    this.collector = new DecisionAuditCollector(this.userId, this.exchange);
    this.initialized = true;
  }

  /**
   * Get the shared collector instance.
   * Workers call this to push partial data and finalize records.
   */
  getCollector(): DecisionAuditCollector {
    return this.collector;
  }

  /**
   * Persist a finalized audit record to DB + JSONL.
   * Errors are logged but don't throw (audit shouldn't block pipeline).
   */
  async persist(record: DecisionAuditRecord): Promise<void> {
    // JSONL backup (always try first, doesn't need DB)
    try {
      auditFileWriter.write(record);
    } catch (err) {
      logError(`[AuditService] JSONL write failed for ${record.symbol}: ${err}`);
    }

    // DB persist (needs repository — skip if not initialized)
    if (!this.initialized) {
      return;
    }

    try {
      // Lazy import to avoid circular deps
      const { DecisionAuditRepository } = await import('../db/repositories/decisionAuditRepository');
      const { getDb } = await import('../db/connection');
      const repo = new DecisionAuditRepository(getDb());
      await repo.create(record);
    } catch (err) {
      logError(`[AuditService] DB persist failed for ${record.symbol}: ${err}`);
    }
  }

  /**
   * Shutdown: flush pending records, close file writer.
   */
  shutdown(): void {
    this.collector.clearPending();
    auditFileWriter.close();
  }
}

/**
 * Global singleton — imported by workers.
 */
export const auditService = new AuditService();
