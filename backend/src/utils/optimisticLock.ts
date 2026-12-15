/**
 * Optimistic Locking Utility
 *
 * Helper functions for handling race conditions between V2 Workers
 * Related docs: docs/architecture/v2/v2-worker-concurrency.md
 */

import { logWarn, logError } from '../observation/logger';

/**
 * Optimistic Lock Error — thrown when version mismatch detected
 */
export class OptimisticLockError extends Error {
  constructor(
    public readonly tableName: string,
    public readonly recordId: string,
    public readonly expectedVersion: number,
  ) {
    super(`OptimisticLock: Conflict on ${tableName}[${recordId}] at version ${expectedVersion}`);
    this.name = 'OptimisticLockError';
  }
}

/**
 * Retry config for optimistic locking
 */
export interface OptimisticLockConfig {
  maxRetries: number;
  baseDelayMs: number;
  backoffMultiplier: number;
}

const DEFAULT_CONFIG: OptimisticLockConfig = {
  maxRetries: 3,
  baseDelayMs: 100,
  backoffMultiplier: 2, // 100ms → 200ms → 400ms
};

/**
 * Execute update with optimistic locking and retry logic
 *
 * @param tableName - Name of table (for logging)
 * @param recordId - ID of record to update
 * @param expectedVersion - Current version expected
 * @param updateFn - Function that performs the UPDATE, returns number of affected rows
 * @param config - Retry config (optional)
 * @returns Promise resolving to new version number
 * @throws OptimisticLockError if max retries exceeded
 */
export async function updateWithOptimisticLock<T>(
  tableName: string,
  recordId: string,
  expectedVersion: number,
  updateFn: () => Promise<number>,
  config: OptimisticLockConfig = DEFAULT_CONFIG,
): Promise<{ newVersion: number }> {
  let attempts = 0;

  while (attempts < config.maxRetries) {
    try {
      // Attempt update
      const affectedRows = await updateFn();

      if (affectedRows === 0) {
        // Version mismatch — another worker updated this record
        attempts++;

        if (attempts < config.maxRetries) {
          // FIX P31: Exponential backoff with jitter to avoid collision cascade
          const jitter = Math.random() * 0.3 - 0.15; // ±15% jitter
          const delayMs = (config.baseDelayMs * Math.pow(config.backoffMultiplier, attempts - 1)) * (1 + jitter);
          logWarn(
            `[OptimisticLock] Conflict on ${tableName}[${recordId}] — ` +
            `retry ${attempts}/${config.maxRetries} after ${delayMs.toFixed(0)}ms`,
          );
          await sleep(delayMs);
        } else {
          throw new OptimisticLockError(tableName, recordId, expectedVersion);
        }
      } else {
        // Success — record updated
        return { newVersion: expectedVersion + 1 };
      }
    } catch (error) {
      if (error instanceof OptimisticLockError) {
        throw error; // Re-throw
      }
      // Other errors — re-throw immediately
      throw error;
    }
  }

  // Should not reach here, but TypeScript needs it
  throw new OptimisticLockError(tableName, recordId, expectedVersion);
}

/**
 * Sleep helper
 */
function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Check if error is optimistic lock conflict
 */
export function isOptimisticLockError(error: unknown): error is OptimisticLockError {
  return error instanceof OptimisticLockError;
}
