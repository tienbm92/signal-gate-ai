/**
 * MarketDataStore — Centralized cache layer cho market data
 *
 * Cache-Aside Pattern:
 *   L1: lru-cache (memory, < 1ms)
 *   L2: PostgreSQL (source of truth, ~10ms)
 *   L3: ExchangeAdapter (fetch, 100ms-2s)
 *
 * Flow get():
 *   1. L1 hit + TTL valid → return
 *   2. L1 miss → check dedup lock → join Promise
 *   3. L2 hit + not expired → populate L1 → return
 *   4. L2 miss → fetch from adapter → write L2 (async) → populate L1 → return
 */

import { LRUCache } from 'lru-cache';
import type { ExchangeAdapter } from '../adapters/types';
import { MarketDataRepository, type CacheKey } from '../db/repositories/marketDataRepository';
import { logInfo, logWarn } from '../observation/logger';

const DEFAULT_MAX = 10_000;
const DEFAULT_MAX_SIZE = 50_000_000; // 50MB
const DEFAULT_TTL = 300_000; // 5min

export interface MarketDataOptions {
  timeframe?: string;
  limit?: number;
  ttlMs?: number;
  depth?: number;
  period?: string;
}

export class MarketDataStore {
  private static _instance: MarketDataStore | null = null;

  private l1: LRUCache<string, any>;
  private locks = new Map<string, Promise<any>>();
  private repo: MarketDataRepository;
  private adapter: ExchangeAdapter;
  private evictionTimer: NodeJS.Timeout | null = null;

  private constructor(adapter: ExchangeAdapter, repo: MarketDataRepository) {
    this.adapter = adapter;
    this.repo = repo;
    this.l1 = new LRUCache({
      max: DEFAULT_MAX,
      maxSize: DEFAULT_MAX_SIZE,
      sizeCalculation: (v) => JSON.stringify(v).length,
      ttl: DEFAULT_TTL,
      allowStale: false,
    });
  }

  static init(adapter: ExchangeAdapter, repo: MarketDataRepository): void {
    if (this._instance) {
      logWarn('[MarketDataStore] Already initialized, reusing existing instance');
      return;
    }
    this._instance = new MarketDataStore(adapter, repo);
    logInfo('[MarketDataStore] Initialized');
  }

  static getInstance(): MarketDataStore {
    if (!this._instance) {
      throw new Error(
        '[MarketDataStore] Not initialized. Call MarketDataStore.init(adapter, repo) first.'
      );
    }
    return this._instance;
  }

  static hasInstance(): boolean {
    return this._instance !== null;
  }

  // ─── Core: get() ─────────────────────────────────────────────────────

  async get(type: string, symbol: string, options: MarketDataOptions = {}): Promise<any> {
    const key = this.buildCacheKey(type, symbol, options);
    const ttlMs = options.ttlMs ?? DEFAULT_TTL;

    // Step 1: L1 hit?
    const l1Value = this.l1.get(key);
    if (l1Value !== undefined) {
      logInfo(`[MarketDataStore] L1 HIT ${key}`);
      return l1Value;
    }

    // Step 2: Dedup lock — another request đang fetch?
    const pending = this.locks.get(key);
    if (pending) {
      logInfo(`[MarketDataStore] Dedup join ${key}`);
      return pending;
    }

    // Step 3: L2 (PostgreSQL) hit?
    const cacheKey = this.buildDbKey(type, symbol, options);
    const cached = await this.repo.getCache(cacheKey);
    if (cached && cached.expiresAt > new Date()) {
      logInfo(`[MarketDataStore] L2 HIT ${key}`);
      this.l1.set(key, cached.data, { ttl: ttlMs });
      return cached.data;
    }

    // Step 4: Fetch from exchange → write L2 → populate L1
    logInfo(`[MarketDataStore] MISS ${key} → fetching`);
    const fetchPromise = this.fetchFromExchange(type, symbol, options)
      .then(async (data) => {
        // Populate L1
        this.l1.set(key, data, { ttl: ttlMs });

        // Write L2 (fire-and-forget, don't block return)
        this.repo.upsertCache(cacheKey, data, ttlMs).catch((err) => {
          logWarn(`[MarketDataStore] L2 write failed for ${key}: ${err}`);
        });

        return data;
      })
      .finally(() => {
        this.locks.delete(key);
      });

    this.locks.set(key, fetchPromise);
    return fetchPromise;
  }

  // ─── Invalidate ──────────────────────────────────────────────────────

  invalidate(type: string, symbol: string, options: MarketDataOptions = {}): void {
    const key = this.buildCacheKey(type, symbol, options);
    this.l1.delete(key);
  }

  // ─── Eviction ────────────────────────────────────────────────────────

  startEviction(intervalMs = 60_000): void {
    if (this.evictionTimer) return;
    this.evictionTimer = setInterval(() => {
      this.repo.cleanupExpired().then((count) => {
        if (count > 0) {
          logInfo(`[MarketDataStore] Cleaned up ${count} expired L2 entries`);
        }
      });
    }, intervalMs);
    this.evictionTimer.unref();
  }

  stop(): void {
    if (this.evictionTimer) {
      clearInterval(this.evictionTimer);
      this.evictionTimer = null;
    }
    this.l1.clear();
    this.locks.clear();
  }

  // ─── Stats (for diagnostics) ─────────────────────────────────────────

  stats(): { l1Size: number; l1Memory: number; pendingFetches: number } {
    return {
      l1Size: this.l1.size,
      l1Memory: this.l1.calculatedSize,
      pendingFetches: this.locks.size,
    };
  }

  // ─── Private helpers ─────────────────────────────────────────────────

  private buildCacheKey(type: string, symbol: string, options: MarketDataOptions): string {
    const parts = [type, symbol];
    if (options.timeframe) parts.push(options.timeframe);
    if (options.depth) parts.push(String(options.depth));
    if (options.period) parts.push(options.period);
    return parts.join(':');
  }

  private buildDbKey(type: string, symbol: string, options: MarketDataOptions): CacheKey {
    const dataType = options.timeframe ? `${type}_${options.timeframe}` : type;
    return {
      symbol,
      dataType,
      candleTime: undefined,
    };
  }

  private async fetchFromExchange(
    type: string,
    symbol: string,
    options: MarketDataOptions
  ): Promise<any> {
    switch (type) {
      case 'ohlcv': {
        const { timeframe = '1h', limit = 300 } = options;
        return this.adapter.fetchOHLCV(symbol, timeframe, undefined, limit);
      }
      case 'ticker':
        return this.adapter.fetchTicker(symbol);
      case 'orderbook': {
        const depth = options.depth ?? 10;
        return this.adapter.fetchOrderbook(symbol, depth);
      }
      case 'funding': {
        const data = await this.adapter.fetchFundingRate?.(symbol);
        return data ?? null;
      }
      case 'openInterest': {
        const { period = '5m', limit = 12 } = options;
        return this.adapter.fetchOpenInterestHist?.(symbol, period as any, limit) ?? [];
      }
      default:
        throw new Error(`[MarketDataStore] Unknown data type: ${type}`);
    }
  }
}
