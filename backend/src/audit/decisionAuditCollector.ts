/**
 * DecisionAuditCollector — Aggregates audit data from all 4 pipeline layers
 *
 * Pattern: Each layer pushes partial data keyed by symbol+cycleId.
 * When finalize() is called, the full record is assembled and persisted.
 * Thread-safe for concurrent symbols (separate keys per symbol).
 *
 * Usage:
 *   collector.pushGateData('BTCUSDT', cycleId, gateData)
 *   collector.pushDecisionData('BTCUSDT', cycleId, decisionData)
 *   collector.pushEntryData('BTCUSDT', cycleId, entryData)
 *   collector.pushEdgeData('BTCUSDT', cycleId, edgeData)
 *   collector.finalize('BTCUSDT', cycleId, finalData)
 */

import { randomUUID } from 'crypto';
import type {
  DecisionAuditRecord,
  GateAuditData,
  DecisionAuditData,
  EntryAuditData,
  EdgeAuditData,
  FinalAuditData,
  EngineComparisonData,
} from './types';
import { logInfo, logError } from '../observation/logger';

interface AuditKey {
  symbol: string;
  cycleId: number;
}

function keyString(symbol: string, cycleId: number): string {
  return `${symbol}::${cycleId}`;
}

export class DecisionAuditCollector {
  private records = new Map<string, DecisionAuditRecord>();
  private userId: string;
  private exchange: string;

  constructor(userId: string, exchange: string) {
    this.userId = userId;
    this.exchange = exchange;
  }

  /**
   * Get or create a partial record for this symbol+cycle.
   */
  private getOrCreate(symbol: string, cycleId: number): DecisionAuditRecord {
    const key = keyString(symbol, cycleId);
    let record = this.records.get(key);
    if (!record) {
      record = {
        schemaVersion: 1,
        id: randomUUID(),
        symbol,
        timestamp: new Date().toISOString(),
        cycleId,
        userId: this.userId,
        exchange: this.exchange,
      };
      this.records.set(key, record);
    }
    return record;
  }

  /**
   * Push Layer 1 — Gate scoring data
   */
  pushGateData(symbol: string, cycleId: number, data: GateAuditData): void {
    const record = this.getOrCreate(symbol, cycleId);
    record.gate = data;
  }

  /**
   * Push Layer 2 — Decision tree data
   */
  pushDecisionData(symbol: string, cycleId: number, data: DecisionAuditData): void {
    const record = this.getOrCreate(symbol, cycleId);
    record.decision = data;
  }

  /**
   * Push Layer 3 — Entry tier data
   */
  pushEntryData(symbol: string, cycleId: number, data: EntryAuditData): void {
    const record = this.getOrCreate(symbol, cycleId);
    record.entry = data;
  }

  /**
   * Push Layer 4 — Edge evaluation data
   */
  pushEdgeData(symbol: string, cycleId: number, data: EdgeAuditData): void {
    const record = this.getOrCreate(symbol, cycleId);
    record.edge = data;
  }

  /**
   * Push scoring engine comparison (Phase 3 bridge)
   */
  pushEngineComparison(symbol: string, cycleId: number, data: EngineComparisonData): void {
    const record = this.getOrCreate(symbol, cycleId);
    record.engineComparison = data;
  }

  /**
   * Finalize the audit record — called at end of pipeline for this symbol.
   * Returns the complete record for persistence.
   * Falls back to symbol-only match if cycleId doesn't match (handles scanner/entry worker cycle desync).
   */
  finalize(symbol: string, cycleId: number, finalData: FinalAuditData): DecisionAuditRecord | null {
    const key = keyString(symbol, cycleId);
    let record = this.records.get(key);
    if (!record) {
      // Fallback: match by symbol only (scanner and entry worker may use different cycleIds)
      for (const [k, v] of this.records) {
        if (v.symbol === symbol) {
          record = v;
          this.records.delete(k);
          break;
        }
      }
      if (!record) {
        logError(`[AuditCollector] finalize called for unknown key: ${key} (symbol fallback also failed)`);
        return null;
      }
    } else {
      this.records.delete(key);
    }
    record.final = finalData;
    return record;
  }

  /**
   * Finalize for skipped symbols — only gate data available.
   * Called when symbol is rejected at gate or decision tree.
   */
  finalizeSkipped(symbol: string, cycleId: number, reason: string): DecisionAuditRecord | null {
    const key = keyString(symbol, cycleId);
    const record = this.records.get(key);
    if (!record) {
      // No gate data at all — symbol was filtered before audit started
      return null;
    }
    record.final = {
      shouldEnter: false,
      direction: 'SKIP',
      confidence: 'LOW',
      targetPrice: 0,
      invalidationLevel: 0,
      reason,
    };
    this.records.delete(key);
    return record;
  }

  /**
   * Get current partial record (for debugging)
   */
  peek(symbol: string, cycleId: number): DecisionAuditRecord | undefined {
    return this.records.get(keyString(symbol, cycleId));
  }

  /**
   * Get count of in-flight records
   */
  get pendingCount(): number {
    return this.records.size;
  }

  /**
   * Clear all pending records (e.g., on shutdown)
   */
  clearPending(): void {
    const count = this.records.size;
    this.records.clear();
    if (count > 0) {
      logInfo(`[AuditCollector] Cleared ${count} pending audit records`);
    }
  }
}
