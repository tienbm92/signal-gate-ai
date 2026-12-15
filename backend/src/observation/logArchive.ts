/**
 * Log Archive Manager
 *
 * - Moves old compressed logs to archive/ folder
 * - Deletes archives older than retention period
 * - Prevents disk space overflow
 * - Runs on startup + can be called manually
 *
 * Retention:
 *   - Compressed logs (.gz) in logs/: 14 days → move to archive/
 *   - Archive files: 90 days → delete
 *   - Current day's log: never touched
 */

import * as fs from 'fs';
import * as path from 'path';

const LOG_DIR = path.resolve(__dirname, '../../logs');
const ARCHIVE_DIR = path.resolve(__dirname, '../../logs/archive');
const COMPRESSED_RETENTION_DAYS = 14;
const ARCHIVE_RETENTION_DAYS = 90;

export class LogArchiveManager {
  /** Run archive maintenance: move old .gz to archive, delete expired archives */
  static runMaintenance(): { moved: number; deleted: number; freedBytes: number } {
    let moved = 0;
    let deleted = 0;
    let freedBytes = 0;

    // Ensure archive dir exists
    if (!fs.existsSync(ARCHIVE_DIR)) {
      fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
    }

    const now = Date.now();
    const compressCutoff = now - COMPRESSED_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    const archiveCutoff = now - ARCHIVE_RETENTION_DAYS * 24 * 60 * 60 * 1000;

    // 1. Move old .gz files from logs/ to archive/
    try {
      const files = fs.readdirSync(LOG_DIR);
      for (const file of files) {
        if (!file.endsWith('.gz')) continue;

        const filePath = path.join(LOG_DIR, file);
        const stat = fs.statSync(filePath);
        if (stat.mtimeMs < compressCutoff) {
          const dest = path.join(ARCHIVE_DIR, file);
          fs.renameSync(filePath, dest);
          moved++;
        }
      }
    } catch {
      // Ignore readdir errors
    }

    // 2. Delete expired archive files
    try {
      const archiveFiles = fs.readdirSync(ARCHIVE_DIR);
      for (const file of archiveFiles) {
        const filePath = path.join(ARCHIVE_DIR, file);
        const stat = fs.statSync(filePath);
        if (stat.mtimeMs < archiveCutoff) {
          freedBytes += stat.size;
          fs.unlinkSync(filePath);
          deleted++;
        }
      }
    } catch {
      // Ignore readdir errors
    }

    return { moved, deleted, freedBytes };
  }

  /** Get current disk usage of logs directory */
  static getDiskUsage(): { totalMB: number; logDirMB: number; archiveMB: number; fileCount: number } {
    let logDirMB = 0;
    let archiveMB = 0;
    let fileCount = 0;

    try {
      const files = fs.readdirSync(LOG_DIR);
      for (const file of files) {
        const filePath = path.join(LOG_DIR, file);
        const stat = fs.statSync(filePath);
        if (stat.isFile()) {
          logDirMB += stat.size;
          fileCount++;
        }
      }
    } catch { /* ignore */ }

    try {
      const archiveFiles = fs.readdirSync(ARCHIVE_DIR);
      for (const file of archiveFiles) {
        const filePath = path.join(ARCHIVE_DIR, file);
        const stat = fs.statSync(filePath);
        if (stat.isFile()) {
          archiveMB += stat.size;
          fileCount++;
        }
      }
    } catch { /* ignore */ }

    return {
      totalMB: Math.round((logDirMB + archiveMB) / (1024 * 1024) * 100) / 100,
      logDirMB: Math.round(logDirMB / (1024 * 1024) * 100) / 100,
      archiveMB: Math.round(archiveMB / (1024 * 1024) * 100) / 100,
      fileCount,
    };
  }
}
