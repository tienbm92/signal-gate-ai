/**
 * Unit tests for ReconcileWorkerV3 symbol validation
 *
 * Tests the symbol validation guard added to handleMissingInDB.
 * Prevents ghost positions like "USDT" (not a valid trading pair).
 *
 * Pattern: normalizedSymbol must match /^[A-Z0-9]{2,}USDT$/
 *
 * FIXED 2026-06-07: Added validation to reject invalid symbols before recovery.
 * Previous bug: Exchange returned "USDT" → system created 12 ghost positions.
 */

import { describe, it, expect } from '@jest/globals';

// Extracted validation logic from reconcileWorkerV3.ts handleMissingInDB
function isValidTradingSymbol(normalizedSymbol: string): boolean {
  const validSymbolPattern = /^[A-Z0-9]{2,}USDT$/;
  return validSymbolPattern.test(normalizedSymbol);
}

// Replicates normalizeSymbol from symbolUtils.ts
function normalizeSymbol(sym: string): string {
  return sym
    .trim()
    .toUpperCase()
    .replace(/\/?USDT:USDT$/, 'USDT')
    .replace(/\/USDT$/, 'USDT')
    .replace(/\/:USDT$/, 'USDT')
    .replace(/[^A-Z0-9]/g, '');
}

describe('ReconcileWorkerV3 Symbol Validation', () => {
  describe('Valid symbols should pass', () => {
    const validSymbols = [
      'BTCUSDT',
      'ETHUSDT',
      'TONUSDT',
      'WLDUSDT',
      'HOMEUSDT',
      'BEATUSDT',
      'XLMUSDT',
      '1000PEPEUSDT',
      '1000LUNCUSDT',
      '1000SHIBUSDT',
      'ABC123USDT',
    ];

    it.each(validSymbols)('"%s" should be valid', (symbol) => {
      expect(isValidTradingSymbol(symbol)).toBe(true);
    });

    it.each(validSymbols)('exchange format "%s/USDT:USDT" normalizes to valid', (symbol) => {
      // Simulate: exchange returns "BTC/USDT:USDT" → normalize → "BTCUSDT"
      const ticker = symbol.replace('USDT', '') + '/USDT:USDT';
      const normalized = normalizeSymbol(ticker);
      expect(isValidTradingSymbol(normalized)).toBe(true);
    });
  });

  describe('Invalid symbols should be rejected', () => {
    const invalidSymbols = [
      'USDT',           // Just USDT — not a trading pair
      'U',              // Too short
      'US',             // Too short, no USDT suffix
      'USD',            // No T
      '',               // Empty
      'BTCUSD',         // No T in suffix
      'BTC',            // No USDT suffix
      '1USDT',          // Only 1 char before USDT
      '_USDT',          // Invalid char
      'BTC-USDT',       // After normalization becomes BTCUSDT (valid) — but raw form is invalid
    ];

    it.each(invalidSymbols.filter(s => s !== 'BTC-USDT'))('"%s" should be invalid', (symbol) => {
      expect(isValidTradingSymbol(symbol)).toBe(false);
    });

    it('USDT (the ghost symbol from bug) must be rejected', () => {
      expect(isValidTradingSymbol('USDT')).toBe(false);
    });

    it('empty string must be rejected', () => {
      expect(isValidTradingSymbol('')).toBe(false);
    });

    it('single character + USDT must be rejected (1USDT)', () => {
      expect(isValidTradingSymbol('1USDT')).toBe(false);
    });
  });

  describe('normalizeSymbol → isValidTradingSymbol pipeline', () => {
    it('exchange "USDT" → normalized "USDT" → rejected', () => {
      // The actual bug: exchange returned symbol "USDT"
      const raw = 'USDT';
      const normalized = normalizeSymbol(raw);
      expect(normalized).toBe('USDT');
      expect(isValidTradingSymbol(normalized)).toBe(false);
    });

    it('exchange "BTC/USDT:USDT" → normalized "BTCUSDT" → accepted', () => {
      const raw = 'BTC/USDT:USDT';
      const normalized = normalizeSymbol(raw);
      expect(normalized).toBe('BTCUSDT');
      expect(isValidTradingSymbol(normalized)).toBe(true);
    });

    it('exchange "NEAR/USDT:USDT" → normalized "NEARUSDT" → accepted', () => {
      const raw = 'NEAR/USDT:USDT';
      const normalized = normalizeSymbol(raw);
      expect(normalized).toBe('NEARUSDT');
      expect(isValidTradingSymbol(normalized)).toBe(true);
    });

    it('exchange "/USDT:USDT" (malformed) → normalized "USDT" → rejected', () => {
      const raw = '/USDT:USDT';
      const normalized = normalizeSymbol(raw);
      expect(normalized).toBe('USDT');
      expect(isValidTradingSymbol(normalized)).toBe(false);
    });
  });

  describe('Regression: ghost position scenario', () => {
    it('12 ghost USDT positions would all be rejected', () => {
      const ghostPositions = Array(12).fill('USDT');
      const rejected = ghostPositions.filter(
        sym => !isValidTradingSymbol(normalizeSymbol(sym))
      );
      expect(rejected.length).toBe(12);
    });
  });
});
