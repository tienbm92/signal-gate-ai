/**
 * Score Config Loader — Đọc, validate, cache unified score config.
 * Source: docs/plans/score-config-unification.md
 * Pattern: Singleton cache + hot-reload support
 */

import * as fs from 'fs';
import * as path from 'path';
import { validateScoreConfig, type ScoreConfig } from './schemas/scoreConfig.js';
export type { ScoreConfig } from './schemas/scoreConfig.js';

// ─── Module-level cache ──────────────────────────────────────────────────

let cachedConfig: ScoreConfig | null = null;
let cachedPath: string | null = null;

// ─── Core Loader ─────────────────────────────────────────────────────────

/**
 * Load unified score config from JSON file.
 * Validates via Zod schema, caches result.
 * @param configDir — absolute path tới config directory (default: project root + 'config')
 * @returns ScoreConfig đã validated
 * @throws Error nếu file không tồn tại hoặc validation fail
 */
export function loadScoreConfig(configDir?: string): ScoreConfig {
    const dir = configDir || resolveDefaultConfigDir();
    const filePath = path.join(dir, 'score-config.json');

    // Hit cache — same path, same result
    if (cachedConfig !== null && cachedPath === filePath) {
        return cachedConfig;
    }

    // Read file
    let raw: string;
    try {
        raw = fs.readFileSync(filePath, 'utf8');
    } catch {
        throw new Error(`[ScoreConfig] Cannot read ${filePath} — file not found or unreadable`);
    }

    // Parse JSON
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        throw new Error(`[ScoreConfig] Invalid JSON in ${filePath}`);
    }

    // Validate via Zod schema
    const result = validateScoreConfig(parsed);
    if (!result.success) {
        const err = result as { success: false; errors: string[] };
        throw new Error(`[ScoreConfig] Validation failed:\n${err.errors.join('\n')}`);
    }

    // Cache & return
    cachedPath = filePath;
    cachedConfig = result.data;
    console.log(`[ScoreConfig] Loaded v${result.data.version} from ${filePath}`);
    console.log(`[ScoreConfig] Evidence: ${result.data.signal.evidence.filter(e => e.enabled).length} enabled, minScore=${result.data.signal.minScore}`);

    return result.data;
}

/**
 * Get cached score config. Loads on first call if not cached.
 * @param configDir — dùng cho lần load đầu tiên
 * @returns ScoreConfig đã validated
 */
export function getScoreConfig(configDir?: string): ScoreConfig {
    if (cachedConfig === null) {
        return loadScoreConfig(configDir);
    }
    return cachedConfig;
}

/**
 * Force reload config from disk — bypass cache.
 * Dùng cho hot-reload khi user thay đổi file.
 * @param configDir
 * @returns ScoreConfig mới
 */
export function reloadScoreConfig(configDir?: string): ScoreConfig {
    cachedConfig = null;
    cachedPath = null;
    return loadScoreConfig(configDir);
}

/**
 * Check nếu config đã được load vào cache.
 */
export function isScoreConfigLoaded(): boolean {
    return cachedConfig !== null;
}

/**
 * Reset cache — dùng cho testing.
 */
export function resetScoreConfigCache(): void {
    cachedConfig = null;
    cachedPath = null;
}

// ─── Internal Helpers ────────────────────────────────────────────────────

/**
 * Resolve default config directory — dự đoán từ project structure.
 * Uses __dirname of compiled module for reliable resolution regardless of process.cwd().
 * Fallback: process.cwd() variants for edge cases.
 */
function resolveDefaultConfigDir(): string {
    // __dirname when running from backend/dist/config/ → go up 3 levels → project root → config/
    const moduleBased = path.resolve(__dirname, '../../../config');
    try {
        if (fs.existsSync(path.join(moduleBased, 'score-config.json'))) {
            return moduleBased;
        }
    } catch { /* continue */ }

    // Fallbacks: process.cwd() variants
    const candidates = [
        path.join(process.cwd(), 'config'),
        path.join(process.cwd(), '..', 'config'),
    ];

    for (const dir of candidates) {
        try {
            const testPath = path.join(dir, 'score-config.json');
            if (fs.existsSync(testPath)) {
                return dir;
            }
        } catch {
            // continue
        }
    }

    // Final fallback
    return moduleBased;
}
