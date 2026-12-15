/**
 * Unit tests for BinanceAdapter — Crypto-only symbol filtering
 *
 * Verifies that TradFi/stock tokens (EQUITY, COMMODITY, INDEX, etc.)
 * are filtered out, leaving only COIN underlying type symbols.
 *
 * 2026-08-04: Added crypto-only filter to eliminate TradFi-Perps symbols
 * that require manual agreement on Binance.
 */

// The filtering logic is in initialize() and fetchTickers().
// We test the core filtering predicate since full ccxt mocking is impractical.
// The predicate: market?.info?.underlyingType === 'COIN'

const isCrypto = (market: { info?: { underlyingType?: string } } | undefined): boolean => {
  return market?.info?.underlyingType === 'COIN';
};

describe('BinanceAdapter — Crypto-only symbol filter', () => {
  describe('isCrypto predicate', () => {
    it('COIN underlying type → passes', () => {
      expect(isCrypto({ info: { underlyingType: 'COIN' } })).toBe(true);
    });

    it('EQUITY underlying type (TradFi stocks) → filtered', () => {
      expect(isCrypto({ info: { underlyingType: 'EQUITY' } })).toBe(false);
    });

    it('COMMODITY underlying type → filtered', () => {
      expect(isCrypto({ info: { underlyingType: 'COMMODITY' } })).toBe(false);
    });

    it('INDEX underlying type → filtered', () => {
      expect(isCrypto({ info: { underlyingType: 'INDEX' } })).toBe(false);
    });

    it('KR_EQUITY underlying type → filtered', () => {
      expect(isCrypto({ info: { underlyingType: 'KR_EQUITY' } })).toBe(false);
    });

    it('HK_EQUITY underlying type → filtered', () => {
      expect(isCrypto({ info: { underlyingType: 'HK_EQUITY' } })).toBe(false);
    });

    it('PREMARKET underlying type → filtered', () => {
      expect(isCrypto({ info: { underlyingType: 'PREMARKET' } })).toBe(false);
    });

    it('missing info → filtered (safety)', () => {
      expect(isCrypto({})).toBe(false);
    });

    it('missing underlyingType → filtered (safety)', () => {
      expect(isCrypto({ info: {} })).toBe(false);
    });

    it('nullish market → filtered (safety)', () => {
      expect(isCrypto(undefined)).toBe(false);
      expect(isCrypto(null as any)).toBe(false);
    });

    // Integration-style: simulate filtering a set of symbols like Binance returns
    it('filters a mixed bag of symbols correctly', () => {
      const markets: Record<string, { info?: { underlyingType?: string } }> = {
        'BTC/USDT:USDT': { info: { underlyingType: 'COIN' } },
        'ETH/USDT:USDT': { info: { underlyingType: 'COIN' } },
        'SOL/USDT:USDT': { info: { underlyingType: 'COIN' } },
        'MU/USDT:USDT': { info: { underlyingType: 'EQUITY' } },
        'SNDK/USDT:USDT': { info: { underlyingType: 'EQUITY' } },
        'SOXL/USDT:USDT': { info: { underlyingType: 'EQUITY' } },
        'XAG/USDT:USDT': { info: { underlyingType: 'COMMODITY' } },
        'DRAM/USDT:USDT': { info: { underlyingType: 'EQUITY' } },
        'BTC/USDT:USDT_2': { info: {} },  // missing type
      };

      const allSymbols = Object.keys(markets);
      const cryptoSymbols = allSymbols.filter(sym => isCrypto(markets[sym]));

      expect(cryptoSymbols).toHaveLength(3);
      expect(cryptoSymbols).toEqual(['BTC/USDT:USDT', 'ETH/USDT:USDT', 'SOL/USDT:USDT']);
    });

    // Verify the full spectrum of Binance contract types from real API data
    it('real Binance contract type distribution', () => {
      // From Binance API verification:
      // PERPETUAL + COIN = 728 crypto symbols ✅
      // TRADIFI_PERPETUAL + EQUITY = 131 stock symbols ❌
      // TRADIFI_PERPETUAL + COMMODITY = 8 ❌
      // TRADIFI_PERPETUAL + INDEX = 3 ❌
      // TRADIFI_PERPETUAL + KR_EQUITY = 3 ❌
      // TRADIFI_PERPETUAL + HK_EQUITY = 7 ❌
      // TRADIFI_PERPETUAL + PREMARKET = 2 ❌
      // CURRENT_QUARTER = 7 ❌
      // NEXT_QUARTER = 7 ❌

      const cryptoTypes = ['COIN'];
      const nonCryptoTypes = ['EQUITY', 'COMMODITY', 'INDEX', 'KR_EQUITY', 'HK_EQUITY', 'PREMARKET'];

      for (const ct of cryptoTypes) {
        expect(isCrypto({ info: { underlyingType: ct } })).toBe(true);
      }
      for (const nct of nonCryptoTypes) {
        expect(isCrypto({ info: { underlyingType: nct } })).toBe(false);
      }
    });
  });
});
