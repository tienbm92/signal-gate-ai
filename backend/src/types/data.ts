/**
 * Data Layer Types — Kiến trúc 3 lớp: Global → Symbol → DataPackage
 *
 * Global Context: Dữ liệu chung cho ALL symbols (BTC, macro, news, sentiment)
 * Symbol Context: Dữ liệu riêng per-symbol (candles, indicators, funding, OI)
 * DataPackage: Gộp global + symbols + portfolio → input cho AI Team
 *
 * Cache: Mỗi data source có TTL riêng + event trigger refresh
 */

import type { IndicatorData, MarketContext, TimeframeSnapshot, RecentCandle, OpenPosition } from './market';

// ═══════════════════════════════════════════════════════════
// CACHE CONFIG
// ═══════════════════════════════════════════════════════════

/** Cấu hình cache cho 1 data source */
export interface CachePolicy {
    /** Max tuổi data (seconds) — hết TTL = stale, cần fetch lại */
    ttlSeconds: number;
    /** Khoảng cách tối thiểu giữa 2 lần fetch (rate limit safe) */
    minIntervalSeconds: number;
    /** Mô tả (for logging) */
    label: string;
}

/** Toàn bộ cache policy cho hệ thống */
export interface DataCachePolicies {
    /** BTC price, trend, dominance */
    btcReference: CachePolicy;
    /** Macro news, crypto news tổng hợp */
    news: CachePolicy;
    /** Fear & Greed Index */
    fearGreed: CachePolicy;
    /** Sector performance (DeFi, L2, AI, ...) */
    sectorPerformance: CachePolicy;
    /** Funding rates (per symbol nhưng policy chung) */
    fundingRates: CachePolicy;
    /** OHLCV candles */
    candles: CachePolicy;
    /** Open Interest */
    openInterest: CachePolicy;
    /** Portfolio state (positions, balance) */
    portfolio: CachePolicy;
}

/** Default cache policies */
export const DEFAULT_CACHE_POLICIES: DataCachePolicies = {
    btcReference:       { ttlSeconds: 300,  minIntervalSeconds: 60,  label: 'BTC Reference' },
    news:               { ttlSeconds: 600,  minIntervalSeconds: 120, label: 'News Feed' },
    fearGreed:          { ttlSeconds: 14400, minIntervalSeconds: 3600, label: 'Fear & Greed' },  // 4h TTL
    sectorPerformance:  { ttlSeconds: 3600, minIntervalSeconds: 600, label: 'Sector Performance' },
    fundingRates:       { ttlSeconds: 900,  minIntervalSeconds: 300, label: 'Funding Rates' },   // 15m TTL
    candles:            { ttlSeconds: 60,   minIntervalSeconds: 10,  label: 'Candles' },
    openInterest:       { ttlSeconds: 300,  minIntervalSeconds: 60,  label: 'Open Interest' },
    portfolio:          { ttlSeconds: 30,   minIntervalSeconds: 10,  label: 'Portfolio State' },
};

// ═══════════════════════════════════════════════════════════
// GLOBAL CONTEXT — Dữ liệu chung cho tất cả symbols
// ═══════════════════════════════════════════════════════════

/** BTC reference — compass cho toàn thị trường */
export interface BtcReference {
    price: number;
    change1h: number;
    change4h: number;
    change24h: number;
    rsi: number;
    trend: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    dominance?: number;
    fetchedAt: number;   // timestamp ms
}

/** News item — 1 tin tức */
export interface NewsItem {
    title: string;
    source: string;
    /** global = ảnh hưởng toàn thị trường, symbol = riêng coin */
    scope: 'global' | 'symbol';
    /** Symbols liên quan (nếu scope=symbol) */
    symbols?: string[];
    sentiment: 'bullish' | 'bearish' | 'neutral';
    /** Mức ảnh hưởng dự kiến */
    impact: 'high' | 'medium' | 'low';
    publishedAt: string;     // ISO string
    url?: string;
}

/** Market sentiment tổng hợp */
export interface MarketSentiment {
    fearGreedIndex: number;      // 0-100
    fearGreedLabel: string;      // "Extreme Fear" | "Fear" | "Neutral" | "Greed" | "Extreme Greed"
    /** Funding rate trung bình toàn sàn — gauge long/short bias */
    avgFundingRate?: number;
    fetchedAt: number;
}

/** Thông tin sector performance */
export interface SectorPerformance {
    name: string;           // "DeFi", "L2", "AI", "Meme", ...
    change24h: number;      // % change
    topGainer?: string;     // Symbol đứng đầu sector
}

/** GLOBAL CONTEXT — shared cho tất cả symbols trong 1 cycle */
export interface GlobalContext {
    btc: BtcReference;
    sentiment: MarketSentiment;
    news: NewsItem[];
    sectors?: SectorPerformance[];
    /** Timestamp khi GlobalContext được assemble */
    assembledAt: number;
}

// ═══════════════════════════════════════════════════════════
// SYMBOL CONTEXT — Dữ liệu riêng cho 1 symbol
// ═══════════════════════════════════════════════════════════

/** Full technical data cho 1 symbol */
export interface SymbolTechnicals {
    /** Primary TF indicators (đầy đủ) */
    primary: {
        timeframe: string;
        indicators: IndicatorData;
        recentCandles: RecentCandle[];
    };
    /** Multi-TF snapshots (summary) */
    multiTf: TimeframeSnapshot[];
    /** Entry TF data (optional, khi cần tinh chỉnh entry) */
    entryTf?: {
        timeframe: string;
        candles: RecentCandle[];
    };
}

/** Market microstructure cho 1 symbol */
export interface SymbolMarketData {
    fundingRate: number;
    openInterestChange1h: number;
    /** Volume 24h USD */
    volume24h: number;
    /** Volume so với avg 7 ngày */
    volumeRatio: number;
    /** Price change 24h % */
    priceChange24h: number;
    /** Orderbook imbalance (-1 to +1, positive = buy pressure) */
    orderbookImbalance: number;
}

/** News riêng cho symbol */
export interface SymbolNews {
    items: NewsItem[];
    /** Overall sentiment cho symbol này dựa trên news */
    overallSentiment: 'bullish' | 'bearish' | 'neutral';
}

/** SYMBOL CONTEXT — data riêng cho 1 symbol */
export interface SymbolContext {
    symbol: string;
    technicals: SymbolTechnicals;
    marketData: SymbolMarketData;
    news: SymbolNews;
    /** Position đang mở (nếu có) */
    openPosition?: OpenPosition;
    /** Timestamp khi SymbolContext được assemble */
    assembledAt: number;
}

// ═══════════════════════════════════════════════════════════
// DATA PACKAGE — Input cho AI Team
// ═══════════════════════════════════════════════════════════

/** Portfolio state — tổng quan tài khoản */
export interface PortfolioState {
    balance: number;
    availableMargin: number;
    openPositions: OpenPosition[];
    todayPnlPct: number;
    todayTradeCount: number;
    fetchedAt: number;
}

/** DATA PACKAGE — gộp tất cả → input cho AI Team mỗi cycle */
export interface DataPackage {
    /** Dữ liệu chung toàn thị trường */
    global: GlobalContext;
    /** Dữ liệu riêng cho từng symbol được chọn phân tích */
    symbols: SymbolContext[];
    /** Trạng thái portfolio */
    portfolio: PortfolioState;
    /** Performance history — AI học từ trades trước */
    recentPerformance?: {
        totalTrades: number;
        winRate: number;
        avgPnlPct: number;
        bestStrategy?: string;
        worstStrategy?: string;
    };
    /** Package metadata */
    metadata: {
        assembledAt: number;
        symbolCount: number;
        dataFreshness: Record<string, number>;   // source → age in seconds
    };
}

// ═══════════════════════════════════════════════════════════
// CACHE ENTRY — Generic wrapper cho cached data
// ═══════════════════════════════════════════════════════════

/** Cache entry — wrap data + metadata */
export interface CacheEntry<T> {
    data: T;
    fetchedAt: number;       // timestamp ms khi fetch
    policy: CachePolicy;
}
