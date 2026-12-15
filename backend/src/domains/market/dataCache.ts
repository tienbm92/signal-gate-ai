/**
 * Shared Market Data Cache Engine.
 *
 * Per-exchange, TTL-based in-memory cache for market data.
 * Will migrate to Redis/DB in later phases.
 *
 * Source: docs/architecture/domains/market.md
 */

import type { MarketDataCache } from './types.js';

export class MarketDataCacheEngine {
  private cache = new Map<string, MarketDataCache>();

  get(exchange: string): MarketDataCache | null {
    const cached = this.cache.get(exchange);
    if (!cached) return null;
    if (Date.now() - cached.fetchedAt > cached.ttl) {
      this.cache.delete(exchange);
      return null;
    }
    return cached;
  }

  set(exchange: string, data: Omit<MarketDataCache, 'fetchedAt'>): void {
    this.cache.set(exchange, { ...data, fetchedAt: Date.now() });
  }

  invalidate(exchange: string): void {
    this.cache.delete(exchange);
  }

  clear(): void {
    this.cache.clear();
  }
}
