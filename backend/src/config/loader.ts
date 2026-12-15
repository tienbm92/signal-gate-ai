/**
 * Config Loader — Đọc và parse YAML config files
 */

import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';
import type {
    AppConfig, SystemConfig, LLMConfig, AgentYamlConfig,
    DiscussionConfig, ScannerConfig, TradingConfig, DiscordConfig,
    MonitorConfig, SafetyConfig, TriggerConfig, ExchangeConfig, DiscoveryConfig,
    TradeMode, TelegramConfig, CapitalConfig, DrawdownTier,
} from '../types/config';
import { getTradePreset } from './tradeModePresets';
import { DEFAULT_CAPITAL_CONFIG } from '../safety/capitalManager';
import { resolveForAgent, resetModelsConfigCache } from './modelConfig';
import { loadScoreConfig, type ScoreConfig } from './scoreConfigLoader.js';

/** Default safety config — luôn có fallback an toàn */
const DEFAULT_SAFETY: SafetyConfig = {
    maxOpenPositions: 3,
    maxPositionPct: 5,
    maxLeverage: 9999,
    minLeverage: 1,
    stopLossRequired: true,
    dailyLossLimitPct: 3,
    maxTradesPerDay: 10,
    testnetFirst: true,
    marginMode: 'cross',
    capital: { ...DEFAULT_CAPITAL_CONFIG },
    dynamicLeverage: true,
};

/**
 * Load tất cả config files từ config/ directory
 * @param configDir — absolute path tới config directory
 */
export function loadAllConfigs(configDir: string): AppConfig {
    const agentsRaw = loadYaml(path.join(configDir, 'agents.yaml'));
    const tradingRaw = loadYaml(path.join(configDir, 'trading.yaml'));
    const scannerRaw = loadYaml(path.join(configDir, 'scanner.yaml'));
    const discordRaw = loadYaml(path.join(configDir, 'discord.yaml'));
    const monitorRaw = loadYaml(path.join(configDir, 'monitor.yaml'));
    const mySettings = loadYaml(path.join(configDir, 'my-settings.yaml'));

    // secrets.yaml luôn nằm cùng cấp với my-settings.yaml trong thư mục config của dự án
    const secretsPath = path.join(configDir, 'secrets.yaml');
    const secrets = loadYaml(secretsPath); // Chứa api keys

    // Reset models config cache — đảm bảo đọc lại models.yaml mới nhất
    resetModelsConfigCache();

    // Base config từ AI-first YAML files
    const config: AppConfig = {
        system: parseSystem(agentsRaw),
        llm: parseLLM(agentsRaw),
        agents: parseAgents(agentsRaw),
        discussion: parseDiscussion(agentsRaw),
        scanner: parseScanner(scannerRaw),
        trading: parseTrading(tradingRaw),
        discord: parseDiscord(discordRaw),
        monitor: parseMonitor(monitorRaw),
        exchange: parseExchange(mySettings),
        agentModelOverrides: {}, // deprecated — giữ lại để backward compat
        tradeMode: 'middle',
        dataLayer: {
            cacheTtl: {
                btcReference: 300,
                news: 600,
                fearGreed: 14400,
                fundingRates: 900,
                candles: 60,
                portfolio: 30,
            },
            screener: {
                maxSymbols: 10,
                minVolume24hUsd: 20_000_000,
                minChangePct: 1.5,
                alwaysInclude: ['BTCUSDT'],
            },
        },
        cryptoPanicKey: '',
        telegram: {
            botToken: '',
            channels: ['@ThuanCapital'],
            pollIntervalSeconds: 60,
            enabled: false,
        },
        llmProxyUrl: (mySettings.llm_proxy_url as string) || 'http://localhost:3100',
        // Load unified score config (signal + entry + decision + dynamicAdjustments)
        scoreConfig: loadScoreConfig(configDir),
    };

    // Merge human overrides từ my-settings.yaml
    applyMySettings(config, mySettings);

    // Resolve modelFamily từ models.yaml profile system (sau khi applyMySettings để đè nếu cần)
    resolveAgentModelFamilies(config);

    // [CRITICAL] Áp dụng secrets trực tiếp vào config cuối cùng (không qua my-settings)
    if (Object.keys(secrets).length > 0) {
        applySecrets(config, secrets);
    }

    return config;
}

function loadYaml(filePath: string): Record<string, unknown> {
    try {
        const content = fs.readFileSync(filePath, 'utf8');
        return (yaml.load(content) as Record<string, unknown>) || {};
    } catch {
        // Đã sửa để không log lỗi khi không có file secrets
        if (!filePath.endsWith('secrets.yaml')) {
            console.warn(`[Config] Cannot load ${filePath}, using defaults`);
        }
        return {};
    }
}

/**
 * Áp dụng các thông tin nhạy cảm vào config cuối cùng
 */
function applySecrets(config: AppConfig, secrets: Record<string, unknown>) {
    // Merge exchange configs
    if (secrets.exchange) {
        const ex = secrets.exchange as any;
        if (ex.api_key) config.exchange.apiKey = ex.api_key;
        if (ex.api_secret) config.exchange.apiSecret = ex.api_secret;
        if (ex.testnet !== undefined) config.exchange.testnet = ex.testnet;
    }
    // Merge crypto_panic_key
    if (secrets.crypto_panic_key) {
        config.cryptoPanicKey = secrets.crypto_panic_key as string;
    }
    // Merge discord webhooks
    if (secrets.discord) {
        const disc = secrets.discord as any;
        const webhooks = disc.webhooks || {};
        if (webhooks.signals) config.discord.webhooks.signals = webhooks.signals;
        if (webhooks.discussion) config.discord.webhooks.discussion = webhooks.discussion;
        if (webhooks.monitor) config.discord.webhooks.monitor = webhooks.monitor;
        if (webhooks.errors) config.discord.webhooks.errors = webhooks.errors;
        if (webhooks.trade_signals) config.discord.webhooks.trade_signals = webhooks.trade_signals;
        if (disc.enabled !== undefined) config.discord.enabled = disc.enabled;
    }
    // Merge telegram bot configs
    if (secrets.telegram) {
        const tg = secrets.telegram as any;
        if (tg.bot_token) config.telegram.botToken = tg.bot_token;
        if (tg.enabled !== undefined) config.telegram.enabled = tg.enabled;
    }
    // Inject AI provider keys vào process.env để các providers đọc được
    if (secrets.ai_providers) {
        const ai = secrets.ai_providers as any;
        if (ai.alibaba_api_key) {
            process.env['ALIBABA_API_KEY'] = ai.alibaba_api_key;
            process.env['DASHSCOPE_API_KEY'] = ai.alibaba_api_key;
        }
    }
}

function parseSystem(raw: Record<string, unknown>): SystemConfig {
    const sys = (raw.system as Record<string, unknown>) || {};
    return {
        name: (sys.name as string) || 'Signal Gate AI',
        version: (sys.version as string) || '0.1.0',
        timezone: (sys.timezone as string) || 'Asia/Ho_Chi_Minh',
    };
}

function parseLLM(raw: Record<string, unknown>): LLMConfig {
    const llm = (raw.llm as Record<string, unknown>) || {};
    return {
        provider: (llm.provider as string) || 'vscode_lm',
        // deprecated fields — giữ lại để backward compat, không dùng cho routing
        premiumModel: (llm.premium_model as string) || 'gpt-4.1',
        freeModel: (llm.free_model as string) || 'gpt-5-mini',
        timeout: (llm.timeout as number) || 30,
        maxRetries: (llm.max_retries as number) || 3,
    };
}

function parseAgents(raw: Record<string, unknown>): Record<string, AgentYamlConfig> {
    const agents = (raw.agents as Record<string, Record<string, unknown>>) || {};
    const result: Record<string, AgentYamlConfig> = {};
    for (const [key, val] of Object.entries(agents)) {
        result[key] = {
            name: (val.name as string) || key,
            emoji: (val.emoji as string) || '🤖',
            model: (val.model as 'free' | 'premium') || 'free',
            // profile — semantic role interface, được resolve sang model string bởi resolveAgentModelFamilies()
            profile: val.profile as string | undefined,
            // modelFamily — sẽ được set sau bởi resolveAgentModelFamilies()
            modelFamily: val.model_family as string | undefined,
            role: (val.role as string) || '',
            description: val.description as string | undefined,
            provider: val.provider as string | undefined,
            paths: val.paths as ('BASIC' | 'PREMIUM')[] | undefined,
        };
    }
    return result;
}

function parseDiscussion(raw: Record<string, unknown>): DiscussionConfig {
    const disc = (raw.discussion as Record<string, unknown>) || {};
    return {
        maxRounds: (disc.max_rounds as number) || 2,
        entryThreshold: (disc.entry_threshold as number) || 0.8,
        exitThreshold: (disc.exit_threshold as number) || 0.6,
        noConsensusAction: (disc.no_consensus_action as string) || 'SKIP',
        round1Parallel: (disc.round1_parallel as boolean) ?? false,  // ✅ Default false — chống rate limit
        round2Parallel: (disc.round2_parallel as boolean) ?? false,
        skipDebateThresholdPct: (disc.skip_debate_threshold_pct as number) || 85,
        limitConsensusThreshold: (disc.limit_consensus_threshold as number) || 0.6,
        throttleDelayMs: (disc.throttle_delay_ms as number) || 2000,  // Delay giữa mỗi agent call
    };
}

function parseScanner(raw: Record<string, unknown>): ScannerConfig {
    const sc = (raw.scanner as Record<string, unknown>) || {};
    const tf = (sc.timeframes as Record<string, string>) || {};
    return {
        intervalSeconds: (sc.interval_seconds as number) || 300,
        symbols: (sc.symbols as string[]) || ['ETHUSDT', 'BTCUSDT', 'SOLUSDT'],
        timeframes: {
            primary: tf.primary || '4h',
            confirm: tf.confirm || '1d',
            multiTf: ['15m', '1h'],
        },
        triggers: parseTriggers(sc.triggers as Record<string, Record<string, unknown>> | undefined),
        minTriggersForSignal: (sc.min_triggers_for_signal as number) || 2,
        discovery: parseDiscovery(sc.discovery as Record<string, unknown> | undefined),
    };
}

function parseTrading(raw: Record<string, unknown>): TradingConfig {
    const exec = (raw.execution as Record<string, unknown>) || {};
    const semi = (exec.semi_auto_rules as Record<string, unknown>) || {};
    const safety = (exec.safety as Record<string, unknown>) || {};
    return {
        execution: {
            mode: (exec.mode as 'manual' | 'semi-auto' | 'full-auto') || 'manual',
            semiAutoRules: {
                autoBelowUsd: (semi.auto_below_usd as number) || 50,
                confirmAboveUsd: (semi.confirm_above_usd as number) || 50,
                maxAutoTradesPerDay: (semi.max_auto_trades_per_day as number) || 10,
            },
            safety: {
                ...DEFAULT_SAFETY,
                maxOpenPositions: (safety.max_open_positions as number) || DEFAULT_SAFETY.maxOpenPositions,
                maxPositionPct: (safety.max_position_pct as number) || DEFAULT_SAFETY.maxPositionPct,
                minLeverage: (safety.min_leverage as number) || DEFAULT_SAFETY.minLeverage,
                maxLeverage: (safety.max_leverage as number) || DEFAULT_SAFETY.maxLeverage,
                stopLossRequired: (safety.stop_loss_required as boolean) ?? DEFAULT_SAFETY.stopLossRequired,
                dailyLossLimitPct: (safety.daily_loss_limit_pct as number) || DEFAULT_SAFETY.dailyLossLimitPct,
                maxTradesPerDay: (safety.max_trades_per_day as number) || DEFAULT_SAFETY.maxTradesPerDay,
                testnetFirst: (safety.testnet_first as boolean) ?? DEFAULT_SAFETY.testnetFirst,
                marginMode: (['isolated', 'cross'].includes(safety.margin_mode as string)
                    ? safety.margin_mode as 'isolated' | 'cross'
                    : DEFAULT_SAFETY.marginMode),
            },
            preFlight: (exec.pre_flight as string[]) || [],
        },
        scanner: {
            symbols: [],
            timeframes: [],
            cycleDelaySeconds: 60,
        },
    };
}

function parseDiscord(raw: Record<string, unknown>): DiscordConfig {
    const webhooks = (raw.webhooks as Record<string, string>) || {};
    return {
        enabled: (raw.enabled as boolean) ?? false,
        webhooks: {
            signals: webhooks.signals || '',
            discussion: webhooks.discussion || '',
            monitor: webhooks.monitor || '',
            errors: webhooks.errors || '',
            trade_signals: webhooks.trade_signals || '',
        },
        threadAutoArchive: (raw.thread_auto_archive as number) || 1440,
    };
}

function parseTriggers(raw: Record<string, Record<string, unknown>> | undefined): Record<string, TriggerConfig> {
    if (!raw) { return {}; }
    const result: Record<string, TriggerConfig> = {};
    for (const [key, val] of Object.entries(raw)) {
        result[key] = { enabled: (val.enabled as boolean) ?? true, ...val };
    }
    return result;
}

function parseMonitor(raw: Record<string, unknown>): MonitorConfig {
    const pm = (raw.position_monitor as Record<string, unknown>) || {};
    const alerts = (pm.alert_conditions as Record<string, unknown>) || {};
    return {
        checkIntervalSeconds: (pm.check_interval_seconds as number) || 60,
        alertConditions: {
            pnlDrawdown: (alerts.pnl_drawdown as number) || 1.5,
            pnlTarget: (alerts.pnl_target as number) || 3.0,
            rsiReversal: (alerts.rsi_reversal as boolean) ?? true,
            volumeDivergence: (alerts.volume_divergence as boolean) ?? true,
            fundingSpike: (alerts.funding_spike as number) || 0.1,
        },
    };
}

function parseExchange(raw: Record<string, unknown>): ExchangeConfig {
    const ex = (raw.exchange as Record<string, unknown>) || {};
    return {
        name: (ex.name as string) || 'binance',
        testnet: (ex.testnet as boolean) ?? true,
        apiKey: (ex.api_key as string) || '',
        apiSecret: (ex.api_secret as string) || '',
    };
}

function parseDiscovery(raw: Record<string, unknown> | undefined): DiscoveryConfig {
    const defaultFilter = {
        primary: { minVolumeUsdt: 20_000_000, maxFundingRate: 0.02, minAtrPercent: 0.03, maxRsi: 90, minRsi: 10, topN: 20 },
        confirm: { minVolumeUsdt: 10_000_000, maxFundingRate: 0.02, minAtrPercent: 0.02, maxRsi: 80, minRsi: 20, topN: 10 },
    };

    if (!raw) {
        return {
            enabled: false,
            baseSymbols: ['BTCUSDT'],
            maxSymbols: 8,
            minVolume24hUsd: 50_000_000,
            minChangePct: 2,
            topCandidates: 15,
            filter: defaultFilter,
        };
    }

    const filterRaw = (raw.filter as Record<string, Record<string, unknown>>) || {};
    const primary = filterRaw.primary || {};
    const confirm = filterRaw.confirm || {};

    return {
        enabled: (raw.enabled as boolean) ?? false,
        baseSymbols: (raw.base_symbols as string[]) || ['BTCUSDT'],
        maxSymbols: (raw.max_symbols as number) || 8,
        minVolume24hUsd: (raw.min_volume_24h_usd as number) || 50_000_000,
        minChangePct: (raw.min_change_pct as number) || 2,
        topCandidates: (raw.top_candidates as number) || 15,
        filter: {
            primary: {
                minVolumeUsdt: (primary.min_volume_usdt as number) || defaultFilter.primary.minVolumeUsdt,
                maxFundingRate: (primary.max_funding_rate as number) || defaultFilter.primary.maxFundingRate,
                minAtrPercent: (primary.min_atr_percent as number) || defaultFilter.primary.minAtrPercent,
                maxRsi: (primary.max_rsi as number) || defaultFilter.primary.maxRsi,
                minRsi: (primary.min_rsi as number) || defaultFilter.primary.minRsi,
                topN: (primary.top_n as number) || defaultFilter.primary.topN,
            },
            confirm: {
                minVolumeUsdt: (confirm.min_volume_usdt as number) || defaultFilter.confirm.minVolumeUsdt,
                maxFundingRate: (confirm.max_funding_rate as number) || defaultFilter.confirm.maxFundingRate,
                minAtrPercent: (confirm.min_atr_percent as number) || defaultFilter.confirm.minAtrPercent,
                maxRsi: (confirm.max_rsi as number) || defaultFilter.confirm.maxRsi,
                minRsi: (confirm.min_rsi as number) || defaultFilter.confirm.minRsi,
                topN: (confirm.top_n as number) || defaultFilter.confirm.topN,
            },
        },
    };
}

/** Merge human overrides từ my-settings.yaml vào config */
function applyMySettings(config: AppConfig, my: Record<string, unknown>): void {
    // ── Trade Mode Preset (áp dụng TRƯỚC, manual overrides đè sau) ──
    const tradeMode = my.trade_mode as TradeMode | undefined;
    if (tradeMode) {
        const preset = getTradePreset(tradeMode);
        config.tradeMode = tradeMode;
        config.scanner.timeframes.primary = preset.timeframes.primary;
        config.scanner.timeframes.confirm = preset.timeframes.confirm;
        config.scanner.timeframes.entry = preset.timeframes.entry;
        config.scanner.timeframes.multiTf = [...preset.timeframes.multiTf];
        config.trading.scanner.cycleDelaySeconds = preset.cycleDelaySeconds;
    }

    // Symbols
    if (Array.isArray(my.symbols)) {
        config.scanner.symbols = my.symbols as string[];
    }

    // Timeframes (manual override đè preset nếu có)
    const tf = my.timeframes as Record<string, unknown> | undefined;
    if (tf) {
        if (tf.primary) { config.scanner.timeframes.primary = tf.primary as string; }
        if (tf.confirm) { config.scanner.timeframes.confirm = tf.confirm as string; }
        if (tf.entry) { config.scanner.timeframes.entry = tf.entry as string; }
        if (Array.isArray(tf.multi_tf)) { config.scanner.timeframes.multiTf = tf.multi_tf as string[]; }
    }

    // Execution mode
    if (my.execution_mode) {
        config.trading.execution.mode = my.execution_mode as 'manual' | 'semi-auto' | 'full-auto';
    }

    // Safety
    const safety = my.safety as Record<string, unknown> | undefined;
    if (safety) {
        const s = config.trading.execution.safety;
        if (safety.max_open_positions != null) { s.maxOpenPositions = safety.max_open_positions as number; }
        if (safety.max_position_pct != null) { s.maxPositionPct = safety.max_position_pct as number; }
        if (safety.max_leverage != null) { s.maxLeverage = safety.max_leverage as number; }
        if (safety.min_leverage != null) { s.minLeverage = safety.min_leverage as number; }
        if (safety.daily_loss_limit_pct != null) { s.dailyLossLimitPct = safety.daily_loss_limit_pct as number; }
        if (safety.max_trades_per_day != null) { s.maxTradesPerDay = safety.max_trades_per_day as number; }
        if (safety.stop_loss_required != null) { s.stopLossRequired = safety.stop_loss_required as boolean; }
        if (safety.testnet_first != null) { s.testnetFirst = safety.testnet_first as boolean; }
        if (safety.margin_mode != null && ['isolated', 'cross'].includes(safety.margin_mode as string)) {
            s.marginMode = safety.margin_mode as 'isolated' | 'cross';
        }
        if (safety.dynamic_leverage != null) { s.dynamicLeverage = safety.dynamic_leverage as boolean; }
        // Capital management overrides
        const cap = safety.capital as Record<string, unknown> | undefined;
        if (cap) {
            if (!s.capital) { s.capital = { ...DEFAULT_CAPITAL_CONFIG }; }
            if (cap.enabled != null) { s.capital.enabled = cap.enabled as boolean; }
            if (cap.max_consecutive_losses != null) { s.capital.maxConsecutiveLosses = cap.max_consecutive_losses as number; }
            if (cap.cooldown_hours != null) { s.capital.cooldownHours = cap.cooldown_hours as number; }
            if (cap.min_risk_reward != null) { s.capital.minRiskReward = cap.min_risk_reward as number; }
            if (cap.scale_with_win_rate != null) { s.capital.scaleWithWinRate = cap.scale_with_win_rate as boolean; }
            if (Array.isArray(cap.drawdown_tiers)) {
                s.capital.drawdownTiers = (cap.drawdown_tiers as Array<Record<string, unknown>>).map(t => ({
                    drawdownPct: (t.drawdown_pct as number) || 5,
                    positionScale: (t.position_scale as number) || 0.5,
                    action: (t.action as 'REDUCE' | 'STOP') || 'REDUCE',
                }));
            }
        }
    }

    // Discord
    const discord = my.discord as Record<string, unknown> | undefined;
    if (discord) {
        if (discord.enabled != null) { config.discord.enabled = discord.enabled as boolean; }
        const webhooks = discord.webhooks as Record<string, string> | undefined;
        if (webhooks) {
            if (webhooks.signals) { config.discord.webhooks.signals = webhooks.signals; }
            if (webhooks.discussion) { config.discord.webhooks.discussion = webhooks.discussion; }
            if (webhooks.monitor) { config.discord.webhooks.monitor = webhooks.monitor; }
            if (webhooks.errors) { config.discord.webhooks.errors = webhooks.errors; }
            if (webhooks.trade_signals) { config.discord.webhooks.trade_signals = webhooks.trade_signals; }
        }
    }

    // Cycle delay (continuous loop)
    if (my.scan_interval_seconds != null) {
        config.scanner.intervalSeconds = my.scan_interval_seconds as number;
        config.trading.scanner.cycleDelaySeconds = my.scan_interval_seconds as number;
    }
    if (my.min_triggers_for_signal != null) {
        config.scanner.minTriggersForSignal = my.min_triggers_for_signal as number;
    }

    // Randomized intervals
    const hbRange = my.heartbeat_range_minutes as Record<string, number> | undefined;
    if (hbRange && hbRange.min != null && hbRange.max != null) {
        config.scanner.heartbeatRangeMinutes = { min: hbRange.min, max: hbRange.max };
    }

    const tRange = my.throttle_range_ms as Record<string, number> | undefined;
    if (tRange && tRange.min != null && tRange.max != null) {
        config.llm.throttleRangeMs = { min: tRange.min, max: tRange.max };
    }

    // Discovery overrides
    const disc = my.discovery as Record<string, unknown> | undefined;
    if (disc) {
        const d = config.scanner.discovery;
        if (disc.enabled != null) { d.enabled = disc.enabled as boolean; }
        if (Array.isArray(disc.base_symbols)) { d.baseSymbols = disc.base_symbols as string[]; }
        if (disc.max_symbols != null) { d.maxSymbols = disc.max_symbols as number; }
        if (disc.min_volume_24h_usd != null) { d.minVolume24hUsd = disc.min_volume_24h_usd as number; }
        if (disc.min_change_pct != null) { d.minChangePct = disc.min_change_pct as number; }
    }

    // Allow auto mainnet execution
    if (my.allow_auto_mainnet != null) {
        config.trading.execution.allowAutoMainnet = my.allow_auto_mainnet as boolean;
    }

    // Agent model overrides từ my-settings.yaml — DEPRECATED
    // Nếu user chưa migrate, vẫn hỗ trợ để không break config cũ
    // Ưu tiên: my-settings.agent_models (nếu có) > models.yaml profile system
    const agentModels = my.agent_models as Record<string, string> | undefined;
    if (agentModels) {
        config.agentModelOverrides = { ...agentModels };
        // Ghi đè modelFamily từ my-settings (backward compat)
        for (const [key, family] of Object.entries(agentModels)) {
            if (config.agents[key]) {
                config.agents[key].modelFamily = family;
            }
        }
    }

    // Data Layer overrides
    const dl = my.data_layer as Record<string, unknown> | undefined;
    if (dl) {
        const cacheTtl = dl.cache_ttl as Record<string, number> | undefined;
        if (cacheTtl) {
            const ct = config.dataLayer.cacheTtl;
            if (cacheTtl.btc_reference != null) { ct.btcReference = cacheTtl.btc_reference; }
            if (cacheTtl.news != null) { ct.news = cacheTtl.news; }
            if (cacheTtl.fear_greed != null) { ct.fearGreed = cacheTtl.fear_greed; }
            if (cacheTtl.funding_rates != null) { ct.fundingRates = cacheTtl.funding_rates; }
            if (cacheTtl.candles != null) { ct.candles = cacheTtl.candles; }
            if (cacheTtl.portfolio != null) { ct.portfolio = cacheTtl.portfolio; }
        }
        const screener = dl.screener as Record<string, unknown> | undefined;
        if (screener) {
            const s = config.dataLayer.screener;
            if (screener.max_symbols != null) { s.maxSymbols = screener.max_symbols as number; }
            if (screener.min_volume_24h_usd != null) { s.minVolume24hUsd = screener.min_volume_24h_usd as number; }
            if (screener.min_change_pct != null) { s.minChangePct = screener.min_change_pct as number; }
            if (Array.isArray(screener.always_include)) { s.alwaysInclude = screener.always_include as string[]; }
        }
    }

    // CryptoPanic API key
    const cpKey = my.crypto_panic_key as string | undefined;
    if (cpKey && cpKey.trim().length > 0) {
        config.cryptoPanicKey = cpKey.trim();
    }

    // Telegram config — web scraping, bot_token optional (chỉ dùng verify)
    const tg = my.telegram as Record<string, unknown> | undefined;
    if (tg) {
        if (tg.bot_token && typeof tg.bot_token === 'string' && tg.bot_token.trim().length > 0) {
            config.telegram.botToken = tg.bot_token.trim();
        }
        if (Array.isArray(tg.channels) && tg.channels.length > 0) {
            config.telegram.channels = tg.channels as string[];
            config.telegram.enabled = true; // Auto-enable khi có channels
        }
        if (tg.poll_interval_seconds != null) {
            config.telegram.pollIntervalSeconds = tg.poll_interval_seconds as number;
        }
        if (tg.enabled != null) {
            config.telegram.enabled = tg.enabled as boolean;
        }
    }

}

/**
 * Resolve modelFamily cho tất cả agents từ models.yaml profile system.
 * Chạy SAU applyMySettings để my-settings có thể override nếu vẫn còn agent_models.
 * Chỉ set modelFamily nếu chưa được set bởi applyMySettings (ưu tiên backward compat).
 */
function resolveAgentModelFamilies(config: AppConfig): void {
    for (const [agentId, agentCfg] of Object.entries(config.agents)) {
        // Nếu đã được set bởi my-settings (backward compat) → bỏ qua
        if (agentCfg.modelFamily) { continue; }
        // Resolve từ models.yaml: (agentId) → profile → { model, provider }
        const resolved = resolveForAgent(agentId);
        if (resolved.model) {
            agentCfg.modelFamily = resolved.model;
        }
        // Nếu agent chưa có provider → set từ profile (quan trọng: không override manual config)
        if (!agentCfg.provider && resolved.provider) {
            agentCfg.provider = resolved.provider;
        }
    }
}

