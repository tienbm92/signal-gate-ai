/**
 * Shared in-memory lock to prevent ReconcileWorker from force-closing
 * positions that EntryWorker is in the process of creating.
 *
 * EntryWorker: set() before placeMarketOrder, clear() after DB save.
 * ReconcileWorker: isLocked() before force-close — skip if locked.
 */

interface EntryInProgress {
  symbol: string;
  side: "LONG" | "SHORT";
  predictionId: string;
  startedAt: number;
}

const activeEntries = new Map<string, EntryInProgress>();

/** Lock expiry: 3 minutes. Covers normal entry time (~30-60s) with generous buffer. */
const LOCK_EXPIRY_MS = 3 * 60 * 1000;

export const EntryInProgressLock = {
  /** Test-only: access to internal state for unit testing */
  __entries: activeEntries,

  set(symbol: string, side: "LONG" | "SHORT", predictionId: string) {
    activeEntries.set(`${symbol}:${side}`, { symbol, side, predictionId, startedAt: Date.now() });
  },

  clear(symbol: string, side: "LONG" | "SHORT") {
    activeEntries.delete(`${symbol}:${side}`);
  },

  isLocked(symbol: string, side: "LONG" | "SHORT"): EntryInProgress | undefined {
    const key = `${symbol}:${side}`;
    const entry = activeEntries.get(key);
    if (!entry) return undefined;

    // Auto-expire stale locks (process restart, crash, or EntryWorker failure)
    if (Date.now() - entry.startedAt > LOCK_EXPIRY_MS) {
      activeEntries.delete(key);
      return undefined;
    }

    return entry;
  },

  hasAnyRecent(maxAgeMs = 30_000): EntryInProgress[] {
    const now = Date.now();
    return [...activeEntries.values()].filter((e) => now - e.startedAt < maxAgeMs);
  },

  /** Clean up all expired entries — call periodically or on startup */
  cleanup(): number {
    const now = Date.now();
    let removed = 0;
    for (const [key, entry] of activeEntries) {
      if (now - entry.startedAt > LOCK_EXPIRY_MS) {
        activeEntries.delete(key);
        removed++;
      }
    }
    return removed;
  },
};
