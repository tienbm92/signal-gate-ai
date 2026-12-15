/**
 * AuditFileWriter — Append-only JSONL writer with daily rotation
 *
 * Writes DecisionAuditRecord to `data/audit/decisions-YYYY-MM-DD.jsonl`
 * One file per day, auto-rotates at midnight.
 * Error-tolerant: logs errors but doesn't throw (audit shouldn't crash pipeline).
 */

import * as fs from 'fs';
import * as path from 'path';
import type { DecisionAuditRecord } from './types';
import { logInfo, logError } from '../observation/logger';

// FIX: Use absolute path relative to backend/ directory, not process.cwd()
// backend/src/audit/auditFileWriter.ts → backend/data/audit/
const AUDIT_DIR = path.resolve(__dirname, '../../data/audit');

export class AuditFileWriter {
  private currentDate: string | null = null;
  private currentStream: fs.WriteStream | null = null;
  private initialized = false;

  constructor(private auditDir: string = AUDIT_DIR) {}

  /**
   * Ensure the audit directory exists and initialize the stream.
   */
  private ensureInitialized(): void {
    if (this.initialized) return;

    try {
      if (!fs.existsSync(this.auditDir)) {
        fs.mkdirSync(this.auditDir, { recursive: true });
      }
      this.initialized = true;
    } catch (err) {
      logError(`[AuditFileWriter] Failed to create audit directory: ${err}`);
    }
  }

  /**
   * Get or create the write stream for the current day.
   * Rotates automatically when date changes.
   */
  private getStream(): fs.WriteStream | null {
    this.ensureInitialized();

    const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD

    if (this.currentDate !== today) {
      // Rotate: close old stream, open new one
      if (this.currentStream) {
        this.currentStream.end();
      }

      const filename = `decisions-${today}.jsonl`;
      const filepath = path.join(this.auditDir, filename);

      try {
        this.currentStream = fs.createWriteStream(filepath, { flags: 'a' });
        this.currentStream.on('error', (err) => {
          logError(`[AuditFileWriter] Stream error: ${err}`);
        });
        this.currentDate = today;
        logInfo(`[AuditFileWriter] Rotated to ${filename}`);
      } catch (err) {
        logError(`[AuditFileWriter] Failed to open stream: ${err}`);
        return null;
      }
    }

    return this.currentStream;
  }

  /**
   * Append a DecisionAuditRecord to the JSONL file.
   * Returns true if written successfully, false otherwise.
   */
  write(record: DecisionAuditRecord): boolean {
    const stream = this.getStream();
    if (!stream) {
      return false;
    }

    try {
      const line = JSON.stringify(record) + '\n';
      stream.write(line);
      return true;
    } catch (err) {
      logError(`[AuditFileWriter] Write failed: ${err}`);
      return false;
    }
  }

  /**
   * Write multiple records in batch.
   */
  writeBatch(records: DecisionAuditRecord[]): number {
    let successCount = 0;
    for (const record of records) {
      if (this.write(record)) {
        successCount++;
      }
    }
    return successCount;
  }

  /**
   * Close the current stream (e.g., on shutdown).
   */
  close(): void {
    if (this.currentStream) {
      this.currentStream.end();
      this.currentStream = null;
      this.currentDate = null;
      logInfo('[AuditFileWriter] Stream closed');
    }
  }

  /**
   * Get the current file path (for debugging).
   */
  getCurrentFilePath(): string | null {
    if (!this.currentDate) return null;
    return path.join(this.auditDir, `decisions-${this.currentDate}.jsonl`);
  }
}

/**
 * Singleton instance for global use.
 * Workers should import and call .write() after finalize().
 */
export const auditFileWriter = new AuditFileWriter();
