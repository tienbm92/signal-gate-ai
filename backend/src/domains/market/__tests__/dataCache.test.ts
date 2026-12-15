/**
 * Market Data Cache Tests.
 */

import { MarketDataCacheEngine } from '../dataCache.js';

describe('MarketDataCacheEngine', () => {
  it('cache miss when empty', () => {
    const engine = new MarketDataCacheEngine();
    expect(engine.get('binance')).toBeNull();
  });

  it('cache hit within TTL', () => {
    const engine = new MarketDataCacheEngine();
    engine.set('binance', {
      exchange: 'binance',
      fetchedAt: Date.now(),
      ttl: 300_000,
      klines: {},
      fundingRates: {},
      openInterest: {},
      orderbooks: {},
      fearGreed: { value: 50, label: 'Neutral' },
    });
    const result = engine.get('binance');
    expect(result).not.toBeNull();
    expect(result?.exchange).toBe('binance');
  });

  it('cache miss after TTL', () => {
    const engine = new MarketDataCacheEngine();
    // Manually insert expired entry to test TTL logic
    const expiredData: import('../types.js').MarketDataCache = {
      exchange: 'binance',
      fetchedAt: Date.now() - 2000, // 2 seconds ago
      ttl: 500, // 500ms TTL → expired
      klines: {},
      fundingRates: {},
      openInterest: {},
      orderbooks: {},
      fearGreed: { value: 50, label: 'Neutral' },
    };
    (engine as any).cache.set('binance', expiredData);
    expect(engine.get('binance')).toBeNull();
  });

  it('per-exchange isolation', () => {
    const engine = new MarketDataCacheEngine();
    engine.set('binance', {
      exchange: 'binance',
      fetchedAt: Date.now(),
      ttl: 300_000,
      klines: { BTC: [] },
      fundingRates: {},
      openInterest: {},
      orderbooks: {},
      fearGreed: { value: 50, label: 'Neutral' },
    });
    engine.set('bybit', {
      exchange: 'bybit',
      fetchedAt: Date.now(),
      ttl: 300_000,
      klines: { ETH: [] },
      fundingRates: {},
      openInterest: {},
      orderbooks: {},
      fearGreed: { value: 60, label: 'Greed' },
    });

    const binance = engine.get('binance');
    const bybit = engine.get('bybit');

    expect(binance?.exchange).toBe('binance');
    expect(bybit?.exchange).toBe('bybit');
    expect(binance?.fearGreed.value).toBe(50);
    expect(bybit?.fearGreed.value).toBe(60);
  });

  it('invalidate removes cache entry', () => {
    const engine = new MarketDataCacheEngine();
    engine.set('binance', {
      exchange: 'binance',
      fetchedAt: Date.now(),
      ttl: 300_000,
      klines: {},
      fundingRates: {},
      openInterest: {},
      orderbooks: {},
      fearGreed: { value: 50, label: 'Neutral' },
    });
    expect(engine.get('binance')).not.toBeNull();
    engine.invalidate('binance');
    expect(engine.get('binance')).toBeNull();
  });

  it('clear removes all cache entries', () => {
    const engine = new MarketDataCacheEngine();
    engine.set('binance', {
      exchange: 'binance',
      fetchedAt: Date.now(),
      ttl: 300_000,
      klines: {},
      fundingRates: {},
      openInterest: {},
      orderbooks: {},
      fearGreed: { value: 50, label: 'Neutral' },
    });
    engine.set('bybit', {
      exchange: 'bybit',
      fetchedAt: Date.now(),
      ttl: 300_000,
      klines: {},
      fundingRates: {},
      openInterest: {},
      orderbooks: {},
      fearGreed: { value: 60, label: 'Greed' },
    });
    engine.clear();
    expect(engine.get('binance')).toBeNull();
    expect(engine.get('bybit')).toBeNull();
  });
});
