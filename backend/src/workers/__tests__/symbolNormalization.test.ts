/**
 * Unit tests for symbol normalization — CRITICAL PATH
 *
 * Root cause of production bug: EntryWorker sets EntryInProgressLock with
 * prediction.symbol (e.g., "NEARUSDT") but ReconcileWorker checks lock with
 * exchange symbol format. If normalizeSymbol() is wrong, isLocked() returns
 * undefined → ReconcileWorker treats position as orphan → force closes.
 *
 * This test file covers 100% of symbol normalization edge cases.
 */

import { normalizeSymbol, normalizeForLock } from '../symbolUtils';
import { EntryInProgressLock } from '../entryInProgressLock';

// ─────────────────────────────────────────────
// 1. EXCHANGE FORMAT → DB FORMAT NORMALIZATION
// ─────────────────────────────────────────────

describe('normalizeSymbol — Exchange Format → DB Format', () => {
  const testCases = [
    // Standard CCXT futures format (most common)
    { input: 'BTC/USDT:USDT', expected: 'BTCUSDT', desc: 'standard CCXT perp' },
    { input: 'ETH/USDT:USDT', expected: 'ETHUSDT', desc: 'standard CCXT perp' },
    { input: 'NEAR/USDT:USDT', expected: 'NEARUSDT', desc: 'standard CCXT perp' },
    { input: 'SOL/USDT:USDT', expected: 'SOLUSDT', desc: 'standard CCXT perp' },

    // Spot-like format (no settlement currency suffix)
    { input: 'BTC/USDT', expected: 'BTCUSDT', desc: 'spot-like format' },
    { input: 'ETH/USDT', expected: 'ETHUSDT', desc: 'spot-like format' },
    { input: 'NEAR/USDT', expected: 'NEARUSDT', desc: 'spot-like format' },

    // Already normalized (DB format passthrough)
    { input: 'BTCUSDT', expected: 'BTCUSDT', desc: 'already normalized' },
    { input: 'ETHUSDT', expected: 'ETHUSDT', desc: 'already normalized' },
    { input: 'NEARUSDT', expected: 'NEARUSDT', desc: 'already normalized' },

    // Lowercase input
    { input: 'btc/usdt:usdt', expected: 'BTCUSDT', desc: 'lowercase → uppercase' },
    { input: 'nearusdt', expected: 'NEARUSDT', desc: 'lowercase → uppercase' },

    // Mixed case
    { input: 'Btc/Usdt:Usdt', expected: 'BTCUSDT', desc: 'mixed case → uppercase' },
  ];

  for (const tc of testCases) {
    test(`${tc.desc}: "${tc.input}" → "${tc.expected}"`, () => {
      expect(normalizeSymbol(tc.input)).toBe(tc.expected);
    });
  }
});

// ─────────────────────────────────────────────
// 2. TOKEN PREFIX HANDLING
// ─────────────────────────────────────────────

describe('normalizeSymbol — Token Prefixes', () => {
  const prefixCases = [
    { input: '1000LUNC/USDT:USDT', expected: '1000LUNCUSDT', desc: '1000LUNC prefix' },
    { input: '1000LUNCUSDT', expected: '1000LUNCUSDT', desc: '1000LUNC passthrough' },
    { input: '1000SHIB/USDT:USDT', expected: '1000SHIBUSDT', desc: '1000SHIB prefix' },

    // Year-based prefixes
    { input: '2020EUR/USDT:USDT', expected: '2020EURUSDT', desc: '2020EUR year prefix' },
    { input: '2022MBS/USDT:USDT', expected: '2022MBSUSDT', desc: '2022MBS year prefix' },

    // Tokens with USDT in name (NOT the pair suffix)
    { input: 'USDT/USDT:USDT', expected: 'USDTUSDT', desc: 'USDT token (edge case)' },
    { input: 'USDTUSDT', expected: 'USDTUSDT', desc: 'USDT token passthrough' },
  ];

  for (const tc of prefixCases) {
    test(`${tc.desc}: "${tc.input}" → "${tc.expected}"`, () => {
      expect(normalizeSymbol(tc.input)).toBe(tc.expected);
    });
  }
});

// ─────────────────────────────────────────────
// 3. REGRESSION TESTS — KNOWN PRODUCTION BUGS
// ─────────────────────────────────────────────

describe('normalizeSymbol — Regression Tests (Production Bugs)', () => {
  test('REGRESSION: NEAR/USDT:USDT must NOT become "NEARUSDTUSDT"', () => {
    // BUG #1: Simple replace(/[:/]/g, '') on "NEAR/USDT:USDT" → "NEARUSDTUSDT"
    const buggyResult = 'NEAR/USDT:USDT'.replace(/[:/]/g, '').toUpperCase();
    expect(buggyResult).toBe('NEARUSDTUSDT'); // Confirm the bug exists in naive approach

    const correctResult = normalizeSymbol('NEAR/USDT:USDT');
    expect(correctResult).toBe('NEARUSDT'); // Must be correct
    expect(correctResult).not.toBe(buggyResult); // Must NOT equal buggy result
  });

  test('REGRESSION: BTC/USDT:USDT must NOT become "BTCUSDTUSDT"', () => {
    const buggyResult = 'BTC/USDT:USDT'.replace(/[:/]/g, '').toUpperCase();
    expect(buggyResult).toBe('BTCUSDTUSDT');

    const correctResult = normalizeSymbol('BTC/USDT:USDT');
    expect(correctResult).toBe('BTCUSDT');
  });

  test('REGRESSION: ETH/USDT must NOT become "ETHUSDTUSDT"', () => {
    const correctResult = normalizeSymbol('ETH/USDT');
    expect(correctResult).toBe('ETHUSDT');
  });

  test('normalizeForLock helper matches normalizeSymbol', () => {
    const symbols = [
      'NEAR/USDT:USDT',
      'BTC/USDT:USDT',
      'ETH/USDT',
      '1000LUNC/USDT:USDT',
      'SOLUSDT',
    ];

    for (const sym of symbols) {
      expect(normalizeForLock(sym)).toBe(normalizeSymbol(sym));
    }
  });
});

// ─────────────────────────────────────────────
// 4. ENTRYINPROGRESSLOCK INTEGRATION
// ─────────────────────────────────────────────

describe('normalizeSymbol + EntryInProgressLock Integration', () => {
  beforeEach(() => {
    EntryInProgressLock.cleanup();
  });

  afterEach(() => {
    EntryInProgressLock.cleanup();
  });

  test('EntryWorker lock + ReconcileWorker check with normalized symbol', () => {
    // EntryWorker: sets lock with prediction.symbol (DB format)
    const predictionSymbol = 'NEARUSDT';
    EntryInProgressLock.set(predictionSymbol, 'SHORT', 'pred-near-123');

    // ReconcileWorker: receives exchange position with different format
    const exchangeSymbol = 'NEAR/USDT:USDT';
    const normalized = normalizeForLock(exchangeSymbol);

    // MUST match
    expect(normalized).toBe(predictionSymbol);
    const lock = EntryInProgressLock.isLocked(normalized, 'SHORT');
    expect(lock).toBeDefined();
    expect(lock!.predictionId).toBe('pred-near-123');
  });

  test('Multiple concurrent entries — all symbols match correctly', () => {
    const entries = [
      { dbSymbol: 'BTCUSDT', exchangeSymbol: 'BTC/USDT:USDT', side: 'LONG' as const, predId: 'pred-1' },
      { dbSymbol: 'NEARUSDT', exchangeSymbol: 'NEAR/USDT:USDT', side: 'SHORT' as const, predId: 'pred-2' },
      { dbSymbol: 'ETHUSDT', exchangeSymbol: 'ETH/USDT', side: 'LONG' as const, predId: 'pred-3' },
      { dbSymbol: '1000LUNCUSDT', exchangeSymbol: '1000LUNC/USDT:USDT', side: 'SHORT' as const, predId: 'pred-4' },
      { dbSymbol: 'SOLUSDT', exchangeSymbol: 'SOLUSDT', side: 'LONG' as const, predId: 'pred-5' },
    ];

    // Set all locks (simulating EntryWorker)
    for (const e of entries) {
      EntryInProgressLock.set(e.dbSymbol, e.side, e.predId);
    }

    // Check all locks (simulating ReconcileWorker)
    for (const e of entries) {
      const normalized = normalizeForLock(e.exchangeSymbol);
      expect(normalized).toBe(e.dbSymbol);

      const lock = EntryInProgressLock.isLocked(normalized, e.side);
      expect(lock).toBeDefined();
      expect(lock!.predictionId).toBe(e.predId);
    }
  });

  test('Cross-side isolation — SHORT lock does not match LONG check', () => {
    // Use unique symbol to avoid pollution from previous tests
    const sym = 'ISOLTEST123USDT';
    EntryInProgressLock.set(sym, 'SHORT', 'pred-short');

    const normalized = normalizeForLock(sym);
    expect(normalized).toBe(sym);

    // Check LONG — should NOT match
    const lockLong = EntryInProgressLock.isLocked(normalized, 'LONG');
    expect(lockLong).toBeUndefined();

    // Check SHORT — should match
    const lockShort = EntryInProgressLock.isLocked(normalized, 'SHORT');
    expect(lockShort).toBeDefined();
    expect(lockShort!.predictionId).toBe('pred-short');
  });
});

// ─────────────────────────────────────────────
// 5. EDGE CASES
// ─────────────────────────────────────────────

describe('normalizeSymbol — Edge Cases', () => {
  test('empty string', () => {
    expect(normalizeSymbol('')).toBe('');
  });

  test('whitespace is stripped by non-alphanumeric removal', () => {
    expect(normalizeSymbol(' BTC/USDT:USDT ')).toBe('BTCUSDT');
  });

  test('already uppercase passthrough', () => {
    expect(normalizeSymbol('BTCUSDT')).toBe('BTCUSDT');
  });

  test('multiple colons (malformed input) — strips all non-alnum', () => {
    expect(normalizeSymbol('BTC/USDT::USDT')).toBe('BTCUSDTUSDT');
  });

  test('no USDT suffix at all', () => {
    expect(normalizeSymbol('BTC')).toBe('BTC');
    expect(normalizeSymbol('BTC/ETH:ETH')).toBe('BTCETHETH');
  });

  test('USDC pairs (not USDT) — strips separators, uppercases', () => {
    expect(normalizeSymbol('BTC/USDC:USDC')).toBe('BTCUSDCUSDC');
  });

  test('symbol with numbers and special chars', () => {
    expect(normalizeSymbol('PEPE/USDT:USDT')).toBe('PEPEUSDT');
    expect(normalizeSymbol('WIF/USDT:USDT')).toBe('WIFUSDT');
    expect(normalizeSymbol('BONK/USDT:USDT')).toBe('BONKUSDT');
  });
});

// ─────────────────────────────────────────────
// 6. COMPREHENSIVE TOKEN COVERAGE
// ─────────────────────────────────────────────

describe('normalizeSymbol — Full Token Coverage', () => {
  const tokens = [
    // Major tokens
    'BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT', 'XRPUSDT',
    'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'DOTUSDT', 'LINKUSDT',

    // Mid-cap tokens
    'NEARUSDT', 'SUIUSDT', 'APTUSDT', 'ARBUSDT', 'OPUSDT',
    'MATICUSDT', 'ATOMUSDT', 'FTMUSDT', 'ALGOUSDT', 'ICPUSDT',

    // Meme tokens
    'PEPEUSDT', 'WIFUSDT', 'BONKUSDT', 'FLOKIUSDT', 'SHIBUSDT',

    // Prefix tokens
    '1000LUNCUSDT', '1000SHIBUSDT',

    // Tokens from current SymbolFilter
    'BILLUSDT', 'VVVUSDT', 'LABUSDT', 'SAGAUSDT', 'HUSDT',
    'GTCUSDT', 'UBUSDT', 'TRUTHUSDT', 'CHIPUSDT', 'DOGSUSDT',
    'CRCLUSDT', 'TONUSDT', 'SAHARAUSDT', 'BUSDT', 'ZECUSDT',
    'USELESSUSDT', 'ONDOUSDT', 'SNDKUSDT', 'INTCUSDT', 'ENAUSDT',
    'MUUSDT', 'CRVUSDT', 'INJUSDT', 'PARTIUSDT', 'LAYERUSDT',
    'XAGUSDT', 'FILUSDT', 'LDOUSDT', 'TAOUSDT',

    // Other common tokens
    'AAVEUSDT', 'UNIUSDT', 'MKRUSDT', 'COMPUSDT', 'SNXUSDT',
    'YFIUSDT', 'SUSHIUSDT', 'CRVUSDT', 'BALUSDT', 'RUNEUSDT',
  ];

  for (const token of tokens) {
    test(`${token}: passthrough`, () => {
      expect(normalizeSymbol(token)).toBe(token);
    });

    test(`${token}: from CCXT format`, () => {
      const ccxtFormat = token.replace('USDT', '/USDT:USDT');
      expect(normalizeSymbol(ccxtFormat)).toBe(token);
    });

    test(`${token}: from spot-like format`, () => {
      const spotFormat = token.replace('USDT', '/USDT');
      expect(normalizeSymbol(spotFormat)).toBe(token);
    });
  }
});
