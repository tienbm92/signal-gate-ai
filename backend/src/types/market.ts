/**
 * Market types — Định nghĩa các interfaces cho market data
 */

import type { NewsItem } from './data';

/** Dữ liệu indicators đã tính */
export interface IndicatorData {
    rsi: number;
    ema50: number;
    ema200: number;
    macd: {
        line: number;
        signal: number;
        histogram: number;
    };
    adx: number;
    volumeRatio: number;
    bbWidth: number;
    bbUpper: number;
    bbLower: number;
    bbMiddle: number;
    stochastic?: {
        k: number;
        d: number;
    };
    atrPercent?: number;
}

/** Market context (funding, OI, BTC correlation) */
export interface MarketContext {
    fundingRate: number;
    openInterestChange1h: number;
    btcCorrelation4h: number;
    orderbookImbalance: number;
}

/** Multi-timeframe indicator snapshot — cho AI xem nhiều TF cùng lúc */
export interface TimeframeSnapshot {
    timeframe: string;
    rsi: number;
    ema50: number;
    ema200: number;
    macdHistogram: number;
    adx: number;
    volumeRatio: number;
    bbWidth: number;
    trend: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
}

/** Recent price action — 5 candles gần nhất */
export interface RecentCandle {
    time: string;       // HH:mm
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    change: number;     // % change
}

/** Position đang mở */
export interface OpenPosition {
    symbol: string;
    side: 'LONG' | 'SHORT';
    entry: number;
    current: number;
    pnlPct: number;
    durationHours: number;
    quantity: number;
    leverage: number;
    entryContext?: string;
    stopLossPrice?: number;
    takeProfitPrice?: number;
    pnlPeak?: number;
    timestamp?: number;  // Binance position open time (milliseconds)
    breakeven_set?: boolean;  // FIX P41: Track if SL has been moved to breakeven
    // FIX: Notional and margin for leverage calculation
    notional?: number;  // Total position value
    margin?: number;    // Initial margin used
}

/** Kết quả SL Guardian check cho 1 position */
export interface SLGuardResult {
    symbol: string;
    side: 'LONG' | 'SHORT';
    /** SL order tồn tại trên exchange? */
    hasSL: boolean;
    /** Đã recover thành công? (chỉ có khi hasSL=false) */
    recovered?: boolean;
    /** SL price đặt lại (nếu recovered) */
    recoveredPrice?: number;
    /** Lý do fail (nếu recover thất bại) */
    error?: string;
}

/** Filtered Market Brief — output từ Data Filter gửi cho AI */
export interface MarketBrief {
    type: 'NEW_SIGNAL' | 'POSITION_ALERT';
    symbol: string;
    timestamp: string;
    timeframe: string;
    triggersMatched: string[];
    triggersCount: number;
    indicators: IndicatorData;
    marketContext: MarketContext;
    openPositions: OpenPosition[];
    /** Multi-timeframe snapshots — AI xem xu hướng nhiều TF */
    multiTf?: TimeframeSnapshot[];
    /** 5 candles gần nhất primary TF — AI thấy price action */
    recentCandles?: RecentCandle[];
    /** BTC reference — giúp AI đánh giá correlation */
    btcReference?: {
        price: number;
        change1h: number;
        change4h: number;
        change24h?: number;
        rsi: number;
        trend: string;
        /** BTC orderbook imbalance (depth 20) — leading indicator */
        orderbookImbalance?: number;
    };
    /** Entry TF recent candles — cho Orchestrator tinh chỉnh entry (middle mode) */
    entryTfCandles?: {
        timeframe: string;
        candles: RecentCandle[];
    };
    /** Tin tức chung thị trường — cho Sentiment Agent */
    globalNews?: NewsItem[];
    /** Tin tức riêng symbol này — cho Sentiment Agent */
    symbolNews?: NewsItem[];
    /** AI phân tích batch tin tức — DEPRECATED: newsAnalyzer removed */
    newsAnalysis?: any;
    /** Fear & Greed Index (0-100) */
    fearGreedIndex?: number;
    fearGreedLabel?: string;
    /** Performance context — trade history cho AI học hỏi */
    performanceContext?: string;
    /** 🆕 Market regime — bull/bear/sideways detection */
    marketRegime?: {
        regime: 'BULL' | 'BEAR' | 'SIDEWAYS';
        confidence: number; // 0-1
        reasoning: string;
        btcTrend: string;
        fundingBias: 'LONG' | 'SHORT' | 'NEUTRAL';
    };
    /** 🆕 Suggested direction from scanner triggers */
    suggestedDirection?: 'LONG' | 'SHORT';
}

/** Position Alert — khi position cần attention */
export interface PositionAlert extends MarketBrief {
    type: 'POSITION_ALERT';
    position: OpenPosition;
    alertReason: string;
    alertType?: string; // e.g. 'rsi_reversal', 'pnl_drawdown'
}

/** OHLCV candle data */
export interface CandleData {
    timestamp: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
}

/** Orderbook snapshot */
export interface OrderbookData {
    bids: Array<[number, number]>;
    asks: Array<[number, number]>;
    timestamp: number;
}

/** Trigger match result từ scanner */
export interface TriggerResult {
    name: string;
    matched: boolean;
    value?: number;
    threshold?: number;
    description?: string;
}

/** Symbol candidate — từ discoverHotSymbols, chưa qua AI filter */
export interface SymbolCandidate {
    symbol: string;
    priceChangePct: number;     // % thay đổi 24h
    volume24h: number;          // Volume 24h (USD)
    volumeChangePct: number;    // % thay đổi volume so với avg
    fundingRate: number;        // Funding rate hiện tại
    lastPrice: number;          // Giá hiện tại
    reason: string;             // Lý do được chọn (code filter)
}

// ─── SYMBOL FILTER (Layer 0 — code filter, $0 LLM cost) ────

/** Config cho SymbolFilter — ngưỡng lọc theo timeframe */
export interface SymbolFilterConfig {
    minVolumeUsdt: number;      // Khối lượng 24h tối thiểu (USDT)
    maxFundingRate: number;     // Funding rate abs max (vd 0.02 = 2%)
    minAtrPercent: number;      // ATR tối thiểu theo % giá
    maxRsi: number;             // RSI max (tránh quá mua)
    minRsi: number;             // RSI min (tránh quá bán)
    topN: number;               // Số symbols tối đa trả về
}

/** Kết quả lọc từ SymbolFilter */
export interface FilterResult {
    symbols: string[];                          // Danh sách symbols đã lọc + xếp hạng
    scores: Record<string, FilterScore>;        // Chi tiết score từng symbol
    excluded: Record<string, string>;           // Symbols bị loại + lý do
    metadata: {
        totalConsidered: number;
        totalPassed: number;
        totalExcluded: number;
        filterTimeMs: number;
    };
}

/** Score chi tiết cho 1 symbol */
export interface FilterScore {
    symbol: string;
    volumeUsdt: number;
    fundingRate: number;
    atr: number;
    relativeAtr: number;        // ATR / giá (%)
    rsi: number;
    lastPrice: number;
    score: number;              // Tổng điểm 0-100
}
