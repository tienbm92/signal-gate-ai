/**
 * Domain config loader with Zod validation.
 *
 * Usage:
 *   const loader = new DomainConfigLoader(configDir);
 *   const market = loader.load('market');
 *   const preset = loader.loadPreset('conservative');
 *   loader.validate('signal', rawData);
 */

import * as fs from 'fs';
import * as path from 'path';
import { z } from 'zod';
import {
    MFRConfigSchema,
    DirectionConfigSchema,
    SignalConfigSchema,
    DecisionConfigSchema,
    EntryConfigSchema,
    PositionConfigSchema,
    LearningConfigSchema,
    MarketDataCacheConfigSchema,
} from './schemas';
import { PRESETS, PresetName } from './presets';

// ─── Schema Registry ──────────────────────────────────────────────────────

const DOMAIN_SCHEMAS: Record<string, z.ZodType> = {
    mfr: MFRConfigSchema,
    direction: DirectionConfigSchema,
    signal: SignalConfigSchema,
    decision: DecisionConfigSchema,
    entry: EntryConfigSchema,
    position: PositionConfigSchema,
    learning: LearningConfigSchema,
    marketDataCache: MarketDataCacheConfigSchema,
};

// Map domain name to schema key (e.g., 'market' -> { mfr, direction, marketDataCache })
const DOMAIN_FILES: Record<string, string[]> = {
    market: ['mfr', 'direction', 'marketDataCache'],
    signal: ['signal'],
    decision: ['decision'],
    entry: ['entry'],
    position: ['position'],
    learning: ['learning'],
};

// ─── Result Types ─────────────────────────────────────────────────────────

export type ValidationResult<T = unknown> =
    | { success: true; data: T }
    | { success: false; error: string; details?: unknown };

export interface ConfigLoadResult<T> {
    success: true;
    data: T;
    source: 'file' | 'preset' | 'default';
}

export type ConfigLoadError = {
    success: false;
    error: string;
    details?: unknown;
};

// ─── Domain Config Loader ─────────────────────────────────────────────────

export class DomainConfigLoader {
    private configDir: string;

    constructor(configDir: string) {
        this.configDir = configDir;
    }

    /**
     * Validate raw data against a domain schema using Zod.
     */
    validate(schemaKey: string, data: unknown): ValidationResult {
        const schema = DOMAIN_SCHEMAS[schemaKey];
        if (!schema) {
            return { success: false, error: `Unknown schema: ${schemaKey}` };
        }

        const result = schema.safeParse(data);
        if (!result.success) {
            return {
                success: false,
                error: `Validation failed for '${schemaKey}'`,
                details: result.error.issues,
            };
        }

        return { success: true, data: result.data };
    }

    /**
     * Load a domain config from JSON file.
     * Falls back to preset if file doesn't exist.
     */
    load(domain: string): ConfigLoadResult<Record<string, unknown>> | ConfigLoadError {
        const schemaKeys = DOMAIN_FILES[domain];
        if (!schemaKeys) {
            return { success: false, error: `Unknown domain: ${domain}` };
        }

        const result: Record<string, unknown> = {};
        let source: 'file' | 'preset' = 'preset';

        for (const schemaKey of schemaKeys) {
            const filePath = path.join(this.configDir, `${schemaKey}.json`);

            if (fs.existsSync(filePath)) {
                try {
                    const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
                    const validated = this.validate(schemaKey, raw);
                    if (validated.success === false) {
                        return { success: false, error: validated.error, details: validated.details };
                    }
                    result[schemaKey] = validated.data;
                    source = 'file';
                } catch (err: unknown) {
                    return {
                        success: false,
                        error: `Failed to parse ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
                    };
                }
            } else {
                // Fallback to preset
                const presetData = this.getPresetData(schemaKey);
                if (presetData) {
                    const validated = this.validate(schemaKey, presetData);
                    if (validated.success === false) {
                        return { success: false, error: validated.error, details: validated.details };
                    }
                    result[schemaKey] = validated.data;
                } else {
                    return {
                        success: false,
                        error: `No config file or preset for '${schemaKey}'`,
                    };
                }
            }
        }

        return { success: true, data: result, source };
    }

    /**
     * Load a full preset config for all domains.
     */
    loadPreset(preset: PresetName): ConfigLoadResult<typeof PRESETS['balanced']> | ConfigLoadError {
        const presetData = PRESETS[preset];
        if (!presetData) {
            return { success: false, error: `Unknown preset: ${preset}` };
        }

        // Validate each domain
        for (const [domain, schemaKeys] of Object.entries(DOMAIN_FILES)) {
            for (const schemaKey of schemaKeys) {
                const data = (presetData as any)[schemaKey];
                if (data !== undefined) {
                    const validated = this.validate(schemaKey, data);
                    if (validated.success === false) {
                        return {
                            success: false,
                            error: `Preset '${preset}' validation failed for '${schemaKey}': ${validated.error}`,
                            details: validated.details,
                        };
                    }
                }
            }
        }

        return { success: true, data: presetData, source: 'preset' };
    }

    /**
     * Save a validated config to a JSON file.
     */
    save(schemaKey: string, data: unknown): void {
        const validated = this.validate(schemaKey, data);
        if (validated.success === false) {
            throw new Error(validated.error);
        }

        const filePath = path.join(this.configDir, `${schemaKey}.json`);
        fs.writeFileSync(filePath, JSON.stringify(validated.data, null, 2), 'utf-8');
    }

    /**
     * Get preset data for a specific schema key.
     */
    private getPresetData(schemaKey: string): unknown {
        // Use balanced preset as default
        const preset = PRESETS.balanced;
        return (preset as any)[schemaKey];
    }
}

// ─── Convenience Export ───────────────────────────────────────────────────

/**
 * Create a loader pointing to the project config directory.
 */
export function createLoader(configDir: string = path.resolve(__dirname, '../../../../config')) {
    return new DomainConfigLoader(configDir);
}
