/**
 * Unit tests for EntryWorker symbol normalization fix
 * Bug: replace(/[^A-Z0-9]/g, '') broke CCXT format symbols
 *      "ADA/USDT:USDT" → "ADAUSDTUSDT" (never matched prediction "ADAUSDT")
 * Fix: Use normalizeSymbol() from symbolUtils.ts
 */
import { normalizeSymbol } from '../symbolUtils';

describe('EntryWorker Symbol Normalization Fix', () => {

  describe('normalizeSymbol() — CCXT format → prediction format', () => {

    it('CCXT format "ADA/USDT:USDT" → "ADAUSDT"', () => {
      expect(normalizeSymbol('ADA/USDT:USDT')).toBe('ADAUSDT');
    });

    it('Prediction format "ADAUSDT" stays "ADAUSDT"', () => {
      expect(normalizeSymbol('ADAUSDT')).toBe('ADAUSDT');
    });

    it('Both CCXT and prediction formats produce same result', () => {
      const ccxt = normalizeSymbol('ADA/USDT:USDT');
      const pred = normalizeSymbol('ADAUSDT');
      expect(ccxt).toBe(pred);
      expect(ccxt).toBe('ADAUSDT');
    });

    it('TRIAUSDT variants', () => {
      expect(normalizeSymbol('TRIA/USDT:USDT')).toBe('TRIAUSDT');
      expect(normalizeSymbol('TRIAUSDT')).toBe('TRIAUSDT');
      expect(normalizeSymbol('TRIA/USDT')).toBe('TRIAUSDT');
    });

    it('OPGUSDT variants', () => {
      expect(normalizeSymbol('OPG/USDT:USDT')).toBe('OPGUSDT');
      expect(normalizeSymbol('OPGUSDT')).toBe('OPGUSDT');
    });

    it('Standard tokens (BTC, ETH, SOL)', () => {
      expect(normalizeSymbol('BTC/USDT:USDT')).toBe('BTCUSDT');
      expect(normalizeSymbol('ETH/USDT:USDT')).toBe('ETHUSDT');
      expect(normalizeSymbol('SOL/USDT:USDT')).toBe('SOLUSDT');
      expect(normalizeSymbol('BTCUSDT')).toBe('BTCUSDT');
    });

    it('Single-letter tokens (O, A, Z)', () => {
      expect(normalizeSymbol('O/USDT:USDT')).toBe('OUSDT');
      expect(normalizeSymbol('A/USDT:USDT')).toBe('AUSDT');
      expect(normalizeSymbol('OUSDT')).toBe('OUSDT');
    });

    it('Numeric prefix tokens (1000LUNC, 1000PEPE)', () => {
      expect(normalizeSymbol('1000LUNC/USDT:USDT')).toBe('1000LUNCUSDT');
      expect(normalizeSymbol('1000PEPE/USDT:USDT')).toBe('1000PEPEUSDT');
    });

    it('Symbols from prediction DB format', () => {
      expect(normalizeSymbol('HMSTRUSDT')).toBe('HMSTRUSDT');
      expect(normalizeSymbol('TACUSDT')).toBe('TACUSDT');
    });

    it('Handles whitespace and mixed case', () => {
      expect(normalizeSymbol('  ADA/USDT:USDT  ')).toBe('ADAUSDT');
      expect(normalizeSymbol('ada/usdt:usdt')).toBe('ADAUSDT');
      expect(normalizeSymbol('BtcUsdt')).toBe('BTCUSDT');
    });

    it('Handles "SYMBOL:USDT" format (rare)', () => {
      expect(normalizeSymbol('NEAR:USDT')).toBe('NEARUSDT');
    });
  });

  describe('OLD broken normalization — proves it was wrong', () => {
    const oldNormalize = (sym: string) => sym.replace(/[^A-Z0-9]/g, '');

    it('OLD: "ADA/USDT:USDT" → "ADAUSDTUSDT" (WRONG)', () => {
      expect(oldNormalize('ADA/USDT:USDT')).toBe('ADAUSDTUSDT');
    });

    it('OLD: "ADAUSDT" → "ADAUSDT" (correct by accident)', () => {
      expect(oldNormalize('ADAUSDT')).toBe('ADAUSDT');
    });

    it('OLD: mismatch between CCXT and prediction', () => {
      const ccxt = oldNormalize('ADA/USDT:USDT');
      const pred = oldNormalize('ADAUSDT');
      expect(ccxt).not.toBe(pred); // BUG CONFIRMED — never matches
    });

    it('NEW: match between CCXT and prediction', () => {
      const ccxt = normalizeSymbol('ADA/USDT:USDT');
      const pred = normalizeSymbol('ADAUSDT');
      expect(ccxt).toBe(pred); // FIXED — now matches
      expect(ccxt).toBe('ADAUSDT');
    });

    it('OLD fails for all real trading symbols from today', () => {
      const symbols = ['TRIA/USDT:USDT', 'ADA/USDT:USDT', 'OPG/USDT:USDT'];
      for (const sym of symbols) {
        const old = oldNormalize(sym);
        const base = sym.split('/')[0] + 'USDT';
        expect(old).not.toBe(base); // BUG for every symbol
      }
    });

    it('NEW passes for all real trading symbols from today', () => {
      const symbols = ['TRIA/USDT:USDT', 'ADA/USDT:USDT', 'OPG/USDT:USDT'];
      for (const sym of symbols) {
        const fixed = normalizeSymbol(sym);
        const base = sym.split('/')[0] + 'USDT';
        expect(fixed).toBe(base); // FIXED for every symbol
      }
    });
  });

  describe('Side matching — not affected by this fix', () => {
    it('normalizeSymbol preserves side-agnostic comparison', () => {
      // LONG and SHORT of same symbol normalize identically
      expect(normalizeSymbol('ADA/USDT:USDT')).toBe('ADAUSDT');
      // Side matching is done separately via ep.side === prediction.direction
    });
  });

  describe('Edge cases', () => {
    it('Empty string', () => {
      expect(normalizeSymbol('')).toBe('');
    });

    it('Symbol with no USDT (should not happen but guard)', () => {
      const result = normalizeSymbol('ETH/BTC:USDT');
      expect(result).toBeDefined();
      // Should at minimum strip separators
    });

    it('Only USDT (should still work)', () => {
      expect(normalizeSymbol('USDT')).toBe('USDT');
    });
  });
});
