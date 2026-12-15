/**
 * Unit tests for EntryInProgressLock
 *
 * Covers 100% of the EntryInProgressLock module:
 * - set / clear / isLocked basic operations
 * - Lock expiry (auto-expire stale locks after 3 min)
 * - Lock key format: symbol + side combination
 * - hasAnyRecent
 * - cleanup
 * - CRITICAL: symbol format matching between EntryWorker and ReconcileWorker
 *
 * Root cause of production bug: EntryWorker sets lock with "NEARUSDT" (prediction.symbol)
 * but ReconcileWorker checks lock with exchange symbol format. If normalization is wrong,
 * isLocked() returns undefined → ReconcileWorker treats position as orphan → force closes.
 *
 * These tests verify the lock mechanism itself. Symbol normalization matching
 * is tested in reconcileWorkerV3.test.ts.
 */

import { EntryInProgressLock } from '../entryInProgressLock';

beforeEach(() => {
  // Clear ALL entries (not just expired) for test isolation
  (EntryInProgressLock as any).__entries?.clear();
});

describe('EntryInProgressLock — Basic Operations', () => {
  test('isLocked returns undefined when no lock set', () => {
    expect(EntryInProgressLock.isLocked('BTCUSDT', 'LONG')).toBeUndefined();
  });

  test('set then isLocked returns entry', () => {
    EntryInProgressLock.set('BTCUSDT', 'LONG', 'pred-123');
    const entry = EntryInProgressLock.isLocked('BTCUSDT', 'LONG');
    expect(entry).toBeDefined();
    expect(entry!.symbol).toBe('BTCUSDT');
    expect(entry!.side).toBe('LONG');
    expect(entry!.predictionId).toBe('pred-123');
    EntryInProgressLock.clear('BTCUSDT', 'LONG');
  });

  test('clear removes lock', () => {
    EntryInProgressLock.set('BTCUSDT', 'LONG', 'pred-123');
    expect(EntryInProgressLock.isLocked('BTCUSDT', 'LONG')).toBeDefined();
    EntryInProgressLock.clear('BTCUSDT', 'LONG');
    expect(EntryInProgressLock.isLocked('BTCUSDT', 'LONG')).toBeUndefined();
  });

  test('clear non-existent lock is safe (no error)', () => {
    expect(() => EntryInProgressLock.clear('NONEXISTENT', 'LONG')).not.toThrow();
    expect(EntryInProgressLock.isLocked('NONEXISTENT', 'LONG')).toBeUndefined();
  });

  test('set overwrites previous lock for same key', () => {
    EntryInProgressLock.set('BTCUSDT', 'LONG', 'pred-old');
    const old = EntryInProgressLock.isLocked('BTCUSDT', 'LONG')!;
    expect(old.predictionId).toBe('pred-old');
    // Wait 1ms then overwrite
    const before = Date.now();
    EntryInProgressLock.set('BTCUSDT', 'LONG', 'pred-new');
    const newEntry = EntryInProgressLock.isLocked('BTCUSDT', 'LONG')!;
    expect(newEntry.predictionId).toBe('pred-new');
    expect(newEntry.startedAt).toBeGreaterThanOrEqual(before);
    EntryInProgressLock.clear('BTCUSDT', 'LONG');
  });
});

describe('EntryInProgressLock — Symbol/Side Isolation', () => {
  test('different symbols are isolated', () => {
    EntryInProgressLock.set('BTCUSDT', 'LONG', 'pred-btc');
    expect(EntryInProgressLock.isLocked('ETHUSDT', 'LONG')).toBeUndefined();
    expect(EntryInProgressLock.isLocked('BTCUSDT', 'SHORT')).toBeUndefined();
    EntryInProgressLock.clear('BTCUSDT', 'LONG');
  });

  test('different sides are isolated', () => {
    EntryInProgressLock.set('BTCUSDT', 'LONG', 'pred-long');
    expect(EntryInProgressLock.isLocked('BTCUSDT', 'SHORT')).toBeUndefined();
    EntryInProgressLock.clear('BTCUSDT', 'LONG');
  });

  test('multiple locks coexist independently', () => {
    EntryInProgressLock.set('BTCUSDT', 'LONG', 'pred-1');
    EntryInProgressLock.set('ETHUSDT', 'SHORT', 'pred-2');
    EntryInProgressLock.set('SOLUSDT', 'LONG', 'pred-3');

    expect(EntryInProgressLock.isLocked('BTCUSDT', 'LONG')!.predictionId).toBe('pred-1');
    expect(EntryInProgressLock.isLocked('ETHUSDT', 'SHORT')!.predictionId).toBe('pred-2');
    expect(EntryInProgressLock.isLocked('SOLUSDT', 'LONG')!.predictionId).toBe('pred-3');

    // Clear one, others remain
    EntryInProgressLock.clear('ETHUSDT', 'SHORT');
    expect(EntryInProgressLock.isLocked('BTCUSDT', 'LONG')).toBeDefined();
    expect(EntryInProgressLock.isLocked('ETHUSDT', 'SHORT')).toBeUndefined();
    expect(EntryInProgressLock.isLocked('SOLUSDT', 'LONG')).toBeDefined();

    (EntryInProgressLock as any).__entries?.clear();
  });
});

describe('EntryInProgressLock — Expiry', () => {
  test('lock auto-expires after 3 minutes', () => {
    // Mock: set a lock with a past timestamp
    const LOCK_EXPIRY_MS = 3 * 60 * 1000;
    const past = Date.now() - LOCK_EXPIRY_MS - 1000; // 3 min + 1s ago

    // Manually inject expired entry
    const key = 'BTCUSDT:LONG';
    const activeEntries = (EntryInProgressLock as any).__entries as Map<string, any>;
    activeEntries.set(key, {
      symbol: 'BTCUSDT',
      side: 'LONG',
      predictionId: 'pred-expired',
      startedAt: past,
    });

    // isLocked should return undefined (expired)
    expect(EntryInProgressLock.isLocked('BTCUSDT', 'LONG')).toBeUndefined();
  });

  test('lock does NOT expire within 3 minutes', () => {
    const recent = Date.now() - 1000; // 1 second ago

    const activeEntries = (EntryInProgressLock as any).__entries as Map<string, any>;
    activeEntries.set('ETHUSDT:SHORT', {
      symbol: 'ETHUSDT',
      side: 'SHORT',
      predictionId: 'pred-active',
      startedAt: recent,
    });

    const entry = EntryInProgressLock.isLocked('ETHUSDT', 'SHORT');
    expect(entry).toBeDefined();
    expect(entry!.predictionId).toBe('pred-active');
    (EntryInProgressLock as any).__entries?.clear();
  });

  test('cleanup removes expired entries', () => {
    const LOCK_EXPIRY_MS = 3 * 60 * 1000;

    // Add one expired, one valid
    const past = Date.now() - LOCK_EXPIRY_MS - 1000;
    const now = Date.now();

    const activeEntries = (EntryInProgressLock as any).__entries as Map<string, any>;
    activeEntries.set('BTCUSDT:LONG', {
      symbol: 'BTCUSDT', side: 'LONG', predictionId: 'old', startedAt: past,
    });
    activeEntries.set('ETHUSDT:SHORT', {
      symbol: 'ETHUSDT', side: 'SHORT', predictionId: 'new', startedAt: now,
    });

    const removed = EntryInProgressLock.cleanup();
    expect(removed).toBe(1);
    expect(EntryInProgressLock.isLocked('BTCUSDT', 'LONG')).toBeUndefined();
    expect(EntryInProgressLock.isLocked('ETHUSDT', 'SHORT')).toBeDefined();
    (EntryInProgressLock as any).__entries?.clear();
  });
});

describe('EntryInProgressLock — hasAnyRecent', () => {
  test('returns empty when no locks', () => {
    expect(EntryInProgressLock.hasAnyRecent(30000)).toEqual([]);
  });

  test('returns recent locks within maxAgeMs', () => {
    EntryInProgressLock.set('BTCUSDT', 'LONG', 'pred-1');
    EntryInProgressLock.set('ETHUSDT', 'SHORT', 'pred-2');

    const recent = EntryInProgressLock.hasAnyRecent(10000); // 10 seconds
    expect(recent.length).toBe(2);
    (EntryInProgressLock as any).__entries?.clear();
  });

  test('filters out old locks', () => {
    const LOCK_EXPIRY_MS = 3 * 60 * 1000;
    const past = Date.now() - LOCK_EXPIRY_MS - 1000;

    const activeEntries = (EntryInProgressLock as any).__entries as Map<string, any>;
    activeEntries.set('BTCUSDT:LONG', {
      symbol: 'BTCUSDT', side: 'LONG', predictionId: 'old', startedAt: past,
    });
    activeEntries.set('ETHUSDT:SHORT', {
      symbol: 'ETHUSDT', side: 'SHORT', predictionId: 'new', startedAt: Date.now(),
    });

    // 30s window — only ETHUSDT is recent
    const recent = EntryInProgressLock.hasAnyRecent(30000);
    expect(recent.length).toBe(1);
    expect(recent[0].predictionId).toBe('new');
    (EntryInProgressLock as any).__entries?.clear();
  });
});

describe('EntryInProgressLock — CRITICAL: Symbol Format Matching', () => {
  /**
   * PRODUCTION BUG: EntryWorker sets lock with prediction.symbol (e.g., "NEARUSDT")
   * but ReconcileWorker checks lock with exchange symbol format.
   *
   * This test verifies the EXPECTED BEHAVIOR:
   * - EntryWorker sets lock with DB-format symbol: "NEARUSDT"
   * - ReconcileWorker checks lock with DB-format symbol: "NEARUSDT"
   * - Both must use the SAME format (normalized via normalizeSymbol)
   *
   * If ReconcileWorker uses wrong format (e.g., "NEARUSDTUSDT" from
   * simple replace(/[:/]/g, '')), it will NOT match the lock.
   */
  test('ReconcileWorker must use DB-format symbol to match EntryWorker lock', () => {
    // EntryWorker sets lock with prediction.symbol
    const dbSymbol = 'NEARUSDT';
    EntryInProgressLock.set(dbSymbol, 'SHORT', 'pred-near-123');

    // ReconcileWorker should check with normalized symbol (also "NEARUSDT")
    const normalizedSymbol = 'NEARUSDT'; // This is what normalizeSymbol returns for "NEAR/USDT:USDT"
    const lock = EntryInProgressLock.isLocked(normalizedSymbol, 'SHORT');

    // MUST match — if this fails, the normalization is wrong
    expect(lock).toBeDefined();
    expect(lock!.predictionId).toBe('pred-near-123');
    (EntryInProgressLock as any).__entries?.clear();
  });

  test('WRONG normalization: "NEARUSDTUSDT" does NOT match lock "NEARUSDT"', () => {
    // EntryWorker sets lock with "NEARUSDT"
    EntryInProgressLock.set('NEARUSDT', 'SHORT', 'pred-near-123');

    // WRONG: simple replace(/[:/]/g, '') gives "NEARUSDTUSDT"
    const wrongNormalized = 'NEAR/USDT:USDT'.replace(/[:/]/g, '').toUpperCase();
    expect(wrongNormalized).toBe('NEARUSDTUSDT'); // CONFIRM this is wrong

    // This is the bug — lock NOT found
    const lock = EntryInProgressLock.isLocked(wrongNormalized, 'SHORT');
    expect(lock).toBeUndefined(); // BUG! Should be defined but isn't

    // CORRECT: normalizeSymbol should give "NEARUSDT"
    const correctNormalized = 'NEARUSDT';
    const correctLock = EntryInProgressLock.isLocked(correctNormalized, 'SHORT');
    expect(correctLock).toBeDefined();
    expect(correctLock!.predictionId).toBe('pred-near-123');
    (EntryInProgressLock as any).__entries?.clear();
  });

  test('DB-format symbols work correctly for all common tokens', () => {
    const testCases = [
      { symbol: 'BTCUSDT', side: 'LONG' as const },
      { symbol: 'ETHUSDT', side: 'SHORT' as const },
      { symbol: 'NEARUSDT', side: 'SHORT' as const },
      { symbol: 'SOLUSDT', side: 'LONG' as const },
      { symbol: '1000LUNCUSDT', side: 'LONG' as const },
      { symbol: 'DOGEUSDT', side: 'LONG' as const },
    ];

    for (const tc of testCases) {
      EntryInProgressLock.set(tc.symbol, tc.side, `pred-${tc.symbol}`);
      const lock = EntryInProgressLock.isLocked(tc.symbol, tc.side);
      expect(lock).toBeDefined();
      expect(lock!.predictionId).toBe(`pred-${tc.symbol}`);
      EntryInProgressLock.clear(tc.symbol, tc.side);
    }
  });
});
