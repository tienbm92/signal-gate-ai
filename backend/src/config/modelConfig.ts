import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';
import { logError, logWarn } from '../observation/logger';

const MODELS_CONFIG_PATH = path.join(__dirname, '..', '..', '..', 'config', 'models.yaml');

// Fallback: nếu không tìm thấy ở signal-gate-ai/config, thử backend/config
const MODELS_CONFIG_FALLBACK_PATH = path.join(__dirname, '..', 'config', 'models.yaml');

// ─── Interfaces — Role-first: profile → { model, provider } ─────────────────

/**
 * Config cho 1 vai trò (profile).
 * PRIMARY: mỗi role define trực tiếp model + provider sẽ dùng.
 */
export interface ProfileConfig {
    description: string;
    /** Model string truyền vào provider.chat() */
    model: string;
    /** Provider ID routing request tới (kilo_acp) */
    provider: string;
}

/** Provider settings từ models.yaml (endpoint, api key env, timeout...) */
export interface ProviderSettings {
    base_url?: string;
    api_key_env?: string;
    timeout_ms?: number;
    rate_limit?: Record<string, number>;
    [key: string]: unknown;
}

/**
 * Cấu trúc models.yaml — role-first.
 *
 * PRIMARY: profiles[roleId] → { model, provider }
 *   resolve: agentId → profileId → { model, provider }
 */
export interface ModelsConfig {
    /** Role → { model, provider } — PRIMARY CONFIG */
    profiles: Record<string, ProfileConfig>;
    /** agentId → profileId mapping */
    agent_profiles: Record<string, string>;
    /** Provider connection settings (endpoint, api key env, timeout) */
    provider_settings?: Record<string, ProviderSettings>;
    /** @deprecated Cấu trúc cũ provider-first — không còn dùng */
    provider_models?: Record<string, unknown>;
}

/** Kết quả resolve cho 1 agent: model string + provider ID */
export interface AgentResolved {
    model: string;
    provider: string;
    profileId: string;
}

/** @deprecated Giữ compat — dùng ProfileConfig thay thế */
export interface ProviderModelConfig {
    description: string;
    default: string;
    profiles: Record<string, string>;
}

let _cachedConfig: ModelsConfig | null = null;

export function loadModelsConfig(): ModelsConfig {
    if (_cachedConfig) { return _cachedConfig; }
    try {
        // Ưu tiên: signal-gate-ai/config/models.yaml (root config)
        let configPath = MODELS_CONFIG_PATH;
        if (!fs.existsSync(configPath)) {
            // Fallback: backend/config/models.yaml (deprecated)
            configPath = MODELS_CONFIG_FALLBACK_PATH;
        }
        if (!fs.existsSync(configPath)) {
            throw new Error(`[ModelConfig] Không tìm thấy models.yaml tại ${configPath}`);
        }
        const raw = fs.readFileSync(configPath, 'utf-8');
        _cachedConfig = yaml.load(raw) as ModelsConfig;
        return _cachedConfig;
    } catch (err: any) {
        logError(`[ModelConfig] Lỗi nạp models.yaml: ${err.message}`);
        throw err;
    }
}

/** Reset cache — dùng khi test hoặc reload config */
export function resetModelsConfigCache(): void {
    _cachedConfig = null;
}

// ─── PRIMARY API ──────────────────────────────────────────────────────────────

/**
 * PRIMARY: Resolve { model, cli } cho 1 agent theo profile của nó.
 *
 * Luồng: agentId → profileId → { model, cli }
 *
 * Ví dụ:
 *   resolveForAgent('lead')         → { model: 'bailian/qwen3.6-plus',  provider: 'kilo_acp' }
 *   resolveForAgent('momentum')     → { model: 'kilo/stepfun/step-3.5-flash:free', provider: 'kilo_acp' }
 *   resolveForAgent('orchestrator') → { model: 'bailian/glm-5',         provider: 'kilo_acp' }
 *   resolveForAgent('evolution')    → { model: 'kilo/corethink:free',   provider: 'kilo_acp' }
 */
export function resolveForAgent(agentId: string): AgentResolved {
    const config = loadModelsConfig();
    const profileId = config.agent_profiles?.[agentId];
    const profile = profileId ? config.profiles?.[profileId] : undefined;

    if (!profile) {
        logWarn(`[ModelConfig] Không tìm thấy profile cho agent="${agentId}" → fast_scout fallback`);
        const fallback = config.profiles?.['fast_scout'];
        return {
            model: fallback?.model ?? 'kilo/stepfun/step-3.5-flash:free',
            provider: fallback?.provider ?? 'kilo_acp',
            profileId: profileId ?? 'fast_scout',
        };
    }

    return { model: profile.model, provider: profile.provider, profileId: profileId! };
}

/**
 * Resolve theo profileId trực tiếp (khi đã biết profile).
 */
export function resolveByProfile(profileId: string): AgentResolved {
    const config = loadModelsConfig();
    const profile = config.profiles?.[profileId];
    if (!profile) {
        logWarn(`[ModelConfig] Profile "${profileId}" không tồn tại → fast_scout fallback`);
        const fallback = config.profiles?.['fast_scout'];
        return { model: fallback?.model ?? 'kilo/stepfun/step-3.5-flash:free', provider: fallback?.provider ?? 'kilo_acp', profileId };
    }
    return { model: profile.model, provider: profile.provider, profileId };
}

// ─── BACKWARD COMPAT ──────────────────────────────────────────────────────────

/**
 * @deprecated Dùng resolveForAgent() thay thế.
 * providerId param bị bỏ qua — cli lấy từ profile.
 */
export function resolveModelByAgentAndProvider(agentId: string, _providerId?: string): string {
    return resolveForAgent(agentId).model;
}

/**
 * @deprecated Dùng resolveForAgent() thay thế.
 */
export function resolveModelByAgentId(agentId: string): string {
    return resolveForAgent(agentId).model;
}

/**
 * @deprecated Dùng resolveByProfile() thay thế.
 */
export function resolveModelByProfile(profileId: string, _providerId?: string): string {
    return resolveByProfile(profileId).model;
}

// ─── HELPERS ─────────────────────────────────────────────────────────────────

/**
 * Lấy tất cả agent → { profile, model, cli } mapping.
 * Dùng cho /models command để hiển thị config đang chạy.
 */
export function getAllAgentModels(): Record<string, { profile: string; model: string; cli: string /* @deprecated: dùng provider */ }> {
    const config = loadModelsConfig();
    const result: Record<string, { profile: string; model: string; cli: string }> = {};
    for (const [agentId, profileId] of Object.entries(config.agent_profiles || {})) {
        const resolved = resolveForAgent(agentId);
        result[agentId] = { profile: profileId, model: resolved.model, cli: resolved.provider };
    }
    return result;
}

/**
 * Lấy provider settings cho 1 provider ID (base_url, api_key_env, timeout...).
 */
export function getProviderSettings(providerId: string): ProviderSettings {
    const config = loadModelsConfig();
    return (config.provider_settings?.[providerId] ?? {}) as ProviderSettings;
}

// Type alias compat
export type { ModelsConfig as ModelProfiles };

