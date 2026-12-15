import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';
import { logError } from '../observation/logger';

export interface ExchangeConfig {
    name: string;
    testnet: boolean;
    api_key: string;
    api_secret: string;
}

export interface DiscordConfig {
    enabled: boolean;
    webhooks: {
        signals: string;
        discussion: string;
        monitor: string;
        errors: string;
    };
}

export interface TelegramConfig {
    bot_token: string;
}

export interface AiProvidersConfig {
    alibaba_api_key?: string;
}

export interface SecretsConfig {
    exchange?: ExchangeConfig;
    crypto_panic_key?: string;
    discord?: DiscordConfig;
    telegram?: TelegramConfig;
    ai_providers?: AiProvidersConfig;
}

// Memory cache for secrets
let parsedSecrets: SecretsConfig | null = null;

const PROJECT_ROOT = path.resolve(__dirname, '../../../');
const SECRETS_PATH = path.join(PROJECT_ROOT, 'config', 'secrets.yaml');

/**
 * Đọc file YAML cấu hình Secret 1 lần duy nhất vào RAM
 */
export function loadSecrets(): SecretsConfig {
    if (parsedSecrets) {
        return parsedSecrets;
    }

    try {
        if (!fs.existsSync(SECRETS_PATH)) {
            throw new Error(`Không tìm thấy file config/secrets.yaml. Vui lòng tạo file tại: ${SECRETS_PATH}`);
        }

        const fileContent = fs.readFileSync(SECRETS_PATH, 'utf-8');
        parsedSecrets = yaml.load(fileContent) as SecretsConfig;

        return parsedSecrets;
    } catch (err: any) {
        logError(`[SecretsConfig] Lỗi nạp thông tin API Keys: ${err.message}`);
        throw err;
    }
}

/**
 * Helper function để lấy các secret bất kỳ lúc nào trong App
 */
export function getSecrets(): SecretsConfig {
    if (!parsedSecrets) {
        return loadSecrets();
    }
    return parsedSecrets;
}
