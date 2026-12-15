/**
 * Config types — Định nghĩa interfaces cho YAML config files
 */

import type { SymbolFilterConfig } from './market';

// ─── Trade Mode ─────────────────────────────────────────
/** Mức độ trading — ảnh hưởng tới timeframe, filter, cycle delay */
export type TradeMode = 'low' | 'middle' | 'high' | 'veryHigh';

/** Preset config cho mỗi trade mode */
export interface TradeModePreset {
    mode: TradeMode;
    description: string;
    timeframes: {
        primary: string;     // TF chính để scan + tính indicators
        confirm: string;     // TF xác nhận trend
        entry?: string;      // TF để tinh chỉnh entry (chỉ 'middle' mode)
        multiTf: string[];   // TFs bổ sung cho AI context
    };
    cycleDelaySeconds: number;
    symbolFilter: {
        primary: SymbolFilterConfig;
    };
    estimatedTradesPerDay: string;  // Mô tả cho user
}

// ─── App Config ─────────────────────────────────────────

/** Root config — aggregate tất cả configs */
export interface AppConfig {
    system: SystemConfig;
    llm: LLMConfig;
    agents: Record<string, AgentYamlConfig>;
    discussion: DiscussionConfig;
    scanner: ScannerConfig;
    trading: TradingConfig;
    discord: DiscordConfig;
    monitor: MonitorConfig;
    exchange: ExchangeConfig;
    /** @deprecated Không còn dùng — model resolve từ models.yaml qua profile.
     *  Giữ lại để backward compat với code cũ, luôn empty object. */
    agentModelOverrides: Record<string, string>;
    /** Trade mode preset — ảnh hưởng timeframes, filter, cycle delay */
    tradeMode: TradeMode;
    /** Data layer cache + screener config */
    dataLayer: DataLayerConfig;
    /** CryptoPanic API key — news feed cho Sentiment Agent */
    cryptoPanicKey: string;
    /** Telegram config — thu thập tin từ kênh Telegram */
    telegram: TelegramConfig;
    /** LLM Proxy URL — default: http://localhost:3100 */
    llmProxyUrl?: string;
    /** Unified score config — signal, entry, decision, dynamic adjustments.
     *  Loaded from config/score-config.json via scoreConfigLoader. */
    scoreConfig: import('../config/schemas/scoreConfig.js').ScoreConfig;
}

/** Telegram Bot API config cho news collection */
export interface TelegramConfig {
    /** Bot token — lấy từ @BotFather */
    botToken: string;
    /** Danh sách channels để theo dõi (ví dụ: ["@ThuanCapital"]) */
    channels: string[];
    /** Khoảng cách giữa các lần poll (giây) — mặc định 60 */
    pollIntervalSeconds: number;
    /** Bật/tắt — mặc định false khi chưa có bot token */
    enabled: boolean;
}

/** Data Layer config — cache TTL + symbol screener */
export interface DataLayerConfig {
    /** Cache TTL overrides (seconds) — null = dùng default */
    cacheTtl: {
        btcReference: number;
        news: number;
        fearGreed: number;
        fundingRates: number;
        candles: number;
        portfolio: number;
    };
    /** Symbol screener settings */
    screener: {
        maxSymbols: number;
        minVolume24hUsd: number;
        minChangePct: number;
        alwaysInclude: string[];
    };
}

export interface SystemConfig {
    name: string;
    version: string;
    timezone: string;
}

export interface LLMConfig {
    provider: string;
    /** @deprecated Không còn dùng — model config tập trung ở models.yaml */
    premiumModel: string;
    /** @deprecated Không còn dùng — model config tập trung ở models.yaml */
    freeModel: string;
    timeout: number;
    maxRetries: number;
    /** Throttling delay range between agent steps (milliseconds) */
    throttleRangeMs?: { min: number; max: number };
}

/**
 * Semantic profile roles — map sang model cụ thể theo IDE trong models.yaml.
 * Dùng profile name thay vì hardcode model string trong code.
 */
export type ModelProfileId =
    | 'lead_analyst'
    | 'gate_manager'
    | 'orchestrator'
    | 'deep_analyst'
    | 'data_heavy_analyst'
    | 'fast_scout'
    | 'evolution_engine'
    | string; // allow custom profiles

export interface AgentYamlConfig {
    name: string;
    emoji: string;
    model: 'free' | 'premium';
    /** Profile interface — resolve sang model string qua models.yaml.
     *  Ví dụ: 'lead_analyst' → vscode: 'gpt-4.1', antigravity: 'claude-opus-4.6' */
    profile?: ModelProfileId;
    /** Resolved model family string — được set bởi loader.ts dựa vào profile + active_ide */
    modelFamily?: string;
    role: string;
    description?: string;
    /** Provider cho agent: 'kilo_acp' */
    provider?: string;
    /** Which discussion paths this agent participates in */
    paths?: ('BASIC' | 'PREMIUM')[];
}

export interface DiscussionConfig {
    maxRounds: number;
    entryThreshold: number;
    exitThreshold: number;
    noConsensusAction: string;
    round1Parallel: boolean;
    round2Parallel: boolean;
    /** Skip R2 debate khi R1 đồng thuận >= threshold (%, e.g. 85)
     *  Tiết kiệm LLM calls khi team đã agree mạnh ở R1 */
    skipDebateThresholdPct: number;
    /** Consensus tối thiểu để đặt LIMIT order thay vì SKIP (0.0-1.0)
     *  Khi consensus >= limitConsensusThreshold nhưng < entryThreshold → limit order chờ pullback
     *  Default: 0.6 (60%) */
    limitConsensusThreshold: number;
    /** Delay giữa mỗi agent call để chống rate limit (ms)
     *  Default: 2000ms (2 giây) */
    throttleDelayMs: number;
}

export interface ScannerConfig {
    intervalSeconds: number;
    symbols: string[];
    timeframes: {
        primary: string;
        confirm: string;
        entry?: string;      // TF tinh chỉnh entry (mode middle)
        multiTf: string[];   // TFs bổ sung cho AI multi-TF context
    };
    triggers: Record<string, TriggerConfig>;
    minTriggersForSignal: number;
    discovery: DiscoveryConfig;
    /** Heartbeat interval range for market scanning (minutes) */
    heartbeatRangeMinutes?: { min: number; max: number };
}

export interface DiscoveryConfig {
    enabled: boolean;
    baseSymbols: string[];       // Luôn scan (BTC = compass)
    maxSymbols: number;          // Max symbols sau khi merge
    minVolume24hUsd: number;     // Min volume 24h (USD) để xét
    minChangePct: number;        // Min |price change %| để xét
    topCandidates: number;       // Số candidates gửi cho Scout Agent
    /** SymbolFilter config — code filter thay thế AI Scout */
    filter: {
        primary: import('../types/market').SymbolFilterConfig;
        confirm: import('../types/market').SymbolFilterConfig;
    };
}

export interface TriggerConfig {
    enabled: boolean;
    [key: string]: unknown;
}

export interface TradingConfig {
    execution: ExecutionConfig;
    scanner: ScannerOverrideConfig;
}

export interface ExecutionConfig {
    mode: 'manual' | 'semi-auto' | 'full-auto';
    semiAutoRules: {
        autoBelowUsd: number;
        confirmAboveUsd: number;
        maxAutoTradesPerDay: number;
    };
    /** Allow auto execution on MAINNET (dangerous) — must be explicitly enabled */
    allowAutoMainnet?: boolean;
    safety: SafetyConfig;
    preFlight: string[];
}

export interface SafetyConfig {
    maxOpenPositions: number;
    maxPositionPct: number;
    maxLeverage: number;
    /** Leverage tối thiểu — AI sẽ KHÔNG chọn thấp hơn giá trị này */
    minLeverage: number;
    stopLossRequired: boolean;
    dailyLossLimitPct: number;
    maxTradesPerDay: number;
    testnetFirst: boolean;
    /** Margin mode cho futures: 'cross' chia sẻ balance → khó bị liq, 'isolated' giới hạn rủi ro từng position */
    marginMode: 'isolated' | 'cross';
    capital?: CapitalConfig;
    /** Entry price deviation threshold (0.05 = 5%) — chặn limit orders quá lệch vs market */
    maxEntryDeviationPct?: number;
    /** Auto-boost leverage để đạt min notional ($100) — enabled by default */
    dynamicLeverage?: boolean;
    /** Max potential loss from SL × leverage (default 50%) — from entry.risk.max_loss_pct in score-config.json */
    maxLossPct?: number;
}

// ─── Capital Management ─────────────────────────────────

/** Drawdown tier — giảm position size progressive khi rút vốn */
export interface DrawdownTier {
    /** Ngưỡng drawdown (%) từ peak balance */
    drawdownPct: number;
    /** Hệ số nhân position size (0.5 = giảm 50%) */
    positionScale: number;
    /** Hành động: REDUCE = giảm size, STOP = dừng trade */
    action: 'REDUCE' | 'STOP';
}

/** Capital management config — dynamic position sizing + drawdown protection */
export interface CapitalConfig {
    /** Bật/tắt capital management (default: true) */
    enabled: boolean;
    /** Drawdown tiers — progressive reduction khi thua */
    drawdownTiers: DrawdownTier[];
    /** Số lệnh thua liên tiếp tối đa trước khi cooldown (default: 3) */
    maxConsecutiveLosses: number;
    /** Thời gian cooldown sau chuỗi thua (giờ, default: 4) */
    cooldownHours: number;
    /** Risk:Reward tối thiểu để chấp nhận trade (default: 1.5) */
    minRiskReward: number;
    /** Scale position size theo win rate? (default: true) */
    scaleWithWinRate: boolean;
}

export interface ScannerOverrideConfig {
    symbols: string[];
    timeframes: string[];
    cycleDelaySeconds: number;
}

export interface DiscordConfig {
    enabled: boolean;
    webhooks: {
        signals: string;
        discussion: string;
        monitor: string;
        errors: string;
        /** Kênh signal riêng cho bên thứ 3 — chỉ gửi TRADE_READY (compact format) */
        trade_signals: string;
    };
    threadAutoArchive: number;
}

export interface MonitorConfig {
    checkIntervalSeconds: number;
    alertConditions: {
        pnlDrawdown: number;
        pnlTarget: number;
        rsiReversal: boolean;
        volumeDivergence: boolean;
        fundingSpike: number;
    };
}

export interface BudgetConfig {
    dailyPremiumLimit: number;
    monthlyPremiumWarning: number;
    monthlyPremiumHardStop: number;
    gateScoreAutoAdjust: boolean;
}

export interface ExchangeConfig {
    name: string;
    testnet: boolean;
    apiKey: string;
    apiSecret: string;
}
