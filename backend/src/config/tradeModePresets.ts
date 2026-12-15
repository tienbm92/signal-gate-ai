/**
 * Trade Mode Presets — Config sẵn cho từng mức độ trading
 *
 * ┌────────────┬─────────┬─────────┬───────┬─────────┬──────────────┬──────────┐
 * │ Mode       │ Primary │ Confirm │ Entry │ Delay   │ Trades/ngày  │ Risk     │
 * ├────────────┼─────────┼─────────┼───────┼─────────┼──────────────┼──────────┤
 * │ low        │ 4h      │ 1d      │ —     │ 120s    │ 1-2          │ 🟢 Thấp  │
 * │ middle     │ 4h      │ 1d      │ 15m   │ 60s     │ 1-3          │ 🟢 Thấp  │
 * │ high       │ 15m     │ 4h      │ —     │ 30s     │ 3-8          │ 🟡 TB    │
 * │ veryHigh   │ 15m     │ 1h      │ —     │ 15s     │ 10-30        │ 🔴 Cao   │
 * └────────────┴─────────┴─────────┴───────┴─────────┴──────────────┴──────────┘
 */

import type { TradeMode, TradeModePreset } from '../types/config';

/**
 * LOW — Swing conservative
 * Scan 4h, confirm 1d. Ít tín hiệu, chất lượng cao.
 * Phù hợp: mới bắt đầu, muốn ít rủi ro
 */
const LOW: TradeModePreset = {
    mode: 'low',
    description: 'Swing conservative — 4h/1d, ít signal, chất lượng cao',
    timeframes: {
        primary: '4h',
        confirm: '1d',
        multiTf: ['15m', '1h'],
    },
    cycleDelaySeconds: 120,
    symbolFilter: {
        primary: {
            minVolumeUsdt: 30_000_000,
            maxFundingRate: 0.02,
            minAtrPercent: 0.03,
            maxRsi: 85,
            minRsi: 15,
            topN: 15,
        },
    },
    estimatedTradesPerDay: '1-2',
};

/**
 * MIDDLE — Swing + 15m entry refinement (RECOMMEND)
 * Scan 4h, confirm 1d, dùng 15m để chọn entry tối ưu.
 * Team phân tích trên 4h → Orchestrator dùng 15m recent candles để timing entry.
 * Phù hợp: đã quen system, muốn entry chính xác hơn
 */
const MIDDLE: TradeModePreset = {
    mode: 'middle',
    description: 'Swing + 15m entry — 4h/1d analysis, 15m tinh chỉnh entry',
    timeframes: {
        primary: '4h',
        confirm: '1d',
        entry: '15m',
        multiTf: ['15m', '1h'],
    },
    cycleDelaySeconds: 60,
    symbolFilter: {
        primary: {
            minVolumeUsdt: 20_000_000,
            maxFundingRate: 0.02,
            minAtrPercent: 0.03,
            maxRsi: 90,
            minRsi: 10,
            topN: 20,
        },
    },
    estimatedTradesPerDay: '1-3',
};

/**
 * HIGH — Active intraday (15m/4h)
 * Scan 15m, confirm 4h. Nhiều signal hơn, cần monitor.
 * ⚠️ ATR% threshold thấp hơn (1.5%) vì 15m biến động nhỏ.
 * Phù hợp: trader có kinh nghiệm, ngồi theo dõi
 */
const HIGH: TradeModePreset = {
    mode: 'high',
    description: 'Active intraday — 15m/4h, nhiều signal, cần monitor',
    timeframes: {
        primary: '15m',
        confirm: '4h',
        multiTf: ['1h', '1d'],
    },
    cycleDelaySeconds: 30,
    symbolFilter: {
        primary: {
            minVolumeUsdt: 20_000_000,
            maxFundingRate: 0.02,
            minAtrPercent: 0.015,   // 15m ATR% nhỏ hơn 4h
            maxRsi: 90,
            minRsi: 10,
            topN: 15,
        },
    },
    estimatedTradesPerDay: '3-8',
};

/**
 * VERY HIGH — Aggressive scalp (15m/1h)
 * Scan 15m, confirm 1h. Rất nhiều signal, fee cao.
 * ⚠️⚠️ NGUY HIỂM khi full-auto mainnet — noise cực nhiều.
 * ⚠️ Budget LLM sẽ bùng nổ (150+ calls/ngày).
 * Phù hợp: chỉ dùng testnet hoặc manual mode
 */
const VERY_HIGH: TradeModePreset = {
    mode: 'veryHigh',
    description: 'Scalp aggressive — 15m/1h, rất nhiều signal, ⚠️ rủi ro cao',
    timeframes: {
        primary: '15m',
        confirm: '1h',
        multiTf: ['4h', '1d'],
    },
    cycleDelaySeconds: 15,
    symbolFilter: {
        primary: {
            minVolumeUsdt: 20_000_000,
            maxFundingRate: 0.03,
            minAtrPercent: 0.01,    // 15m ngắn, chấp nhận ATR% thấp
            maxRsi: 95,
            minRsi: 5,
            topN: 10,
        },
    },
    estimatedTradesPerDay: '10-30',
};

/** Map trade mode → preset */
export const TRADE_MODE_PRESETS: Record<TradeMode, TradeModePreset> = {
    low: LOW,
    middle: MIDDLE,
    high: HIGH,
    veryHigh: VERY_HIGH,
};

/** Get preset by mode (fallback to middle) */
export function getTradePreset(mode: TradeMode | string): TradeModePreset {
    return TRADE_MODE_PRESETS[mode as TradeMode] ?? MIDDLE;
}
