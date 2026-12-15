/**
 * Position Size Loader — Đọc, cache YAML config cho dynamic position sizing.
 * Pattern: Singleton cache + hot-reload support (giống scoreConfigLoader)
 */

import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';

// ─── Types ──────────────────────────────────────────────────────────────

export interface SymbolGroup {
  name: string;
  symbols?: string[];
  minPct: number;
  maxPct: number;
  basePct: number;
}

export interface MultiplierTier {
  min: number;
  multiplier: number;
}

export interface DynamicMultipliers {
  gateScore: MultiplierTier[];
  symbolWinRate: MultiplierTier[];
}

export interface PositionSizeConfig {
  defaults: {
    minPositionPct: number;
    maxPositionPct: number;
    basePct: number;
  };
  symbolGroups: SymbolGroup[];
  dynamicMultipliers: DynamicMultipliers;
  clampToRange: boolean;
}

// ─── Defaults (khi file config không tồn tại) ────────────────────────────

const DEFAULT_CONFIG: PositionSizeConfig = {
  defaults: {
    minPositionPct: 5,
    maxPositionPct: 15,
    basePct: 5, // conservative default = hiện tại
  },
  symbolGroups: [
    {
      name: 'default',
      minPct: 5,
      maxPct: 15,
      basePct: 5,
    },
  ],
  dynamicMultipliers: {
    gateScore: [
      { min: 0, multiplier: 1.0 }, // no dynamic adjustment by default
    ],
    symbolWinRate: [
      { min: 0, multiplier: 1.0 }, // no dynamic adjustment by default
    ],
  },
  clampToRange: true,
};

// ─── Module-level cache ──────────────────────────────────────────────────

let cachedConfig: PositionSizeConfig | null = null;
let cachedPath: string | null = null;

// ─── Core Loader ─────────────────────────────────────────────────────────

/**
 * Load position sizing config from YAML file.
 * @param configDir — absolute path tới config directory
 * @returns PositionSizeConfig đã validated
 */
export function loadPositionSizeConfig(configDir: string): PositionSizeConfig {
  const filePath = path.join(configDir, 'position-sizing.yaml');

  // Hit cache — same path, same result
  if (cachedConfig !== null && cachedPath === filePath) {
    return cachedConfig;
  }

  // Read file — return defaults if not found
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch {
    console.warn(`[PositionSizer] Config file not found at ${filePath} — using defaults`);
    cachedPath = filePath;
    cachedConfig = { ...DEFAULT_CONFIG };
    return cachedConfig;
  }

  // Parse YAML
  let parsed: unknown;
  try {
    parsed = yaml.load(raw);
  } catch (err) {
    console.error(`[PositionSizer] Invalid YAML in ${filePath}:`, err);
    throw new Error(`[PositionSizer] Invalid YAML in ${filePath}`);
  }

  // Validate and normalize
  const config = validateAndNormalize(parsed);

  // Cache & return
  cachedPath = filePath;
  cachedConfig = config;
  console.log(`[PositionSizer] Loaded config from ${filePath}`);
  console.log(`[PositionSizer] ${config.symbolGroups.length} symbol groups, defaults: base=${config.defaults.basePct}%`);

  return config;
}

/**
 * Get cached config. Loads on first call if not cached.
 */
export function getPositionSizeConfig(configDir?: string): PositionSizeConfig {
  if (cachedConfig === null) {
    if (!configDir) {
      // Use __dirname for reliable path resolution regardless of process.cwd()
      // From dist/config/positionSizeLoader.js -> ../../config
      configDir = path.resolve(__dirname, '../../config');
    }
    return loadPositionSizeConfig(configDir);
  }
  return cachedConfig;
}

/**
 * Force reload config from disk — bypass cache.
 * Dùng cho hot-reload khi user thay đổi file.
 */
export function reloadPositionSizeConfig(configDir: string): PositionSizeConfig {
  cachedConfig = null;
  cachedPath = null;
  return loadPositionSizeConfig(configDir);
}

/**
 * Reset cache — dùng cho testing.
 */
export function resetPositionSizeConfig(): void {
  cachedConfig = null;
  cachedPath = null;
}

// ─── Validation & Normalization ─────────────────────────────────────────

function validateAndNormalize(raw: unknown): PositionSizeConfig {
  const obj = (raw && typeof raw === 'object') ? raw as Record<string, unknown> : {};

  // Defaults
  const defaultsRaw = (obj.defaults && typeof obj.defaults === 'object')
    ? obj.defaults as Record<string, unknown>
    : {};
  const defaults = {
    minPositionPct: toNumber(defaultsRaw.minPositionPct, DEFAULT_CONFIG.defaults.minPositionPct),
    maxPositionPct: toNumber(defaultsRaw.maxPositionPct, DEFAULT_CONFIG.defaults.maxPositionPct),
    basePct: toNumber(defaultsRaw.basePct, DEFAULT_CONFIG.defaults.basePct),
  };

  // Symbol groups
  const groupsRaw = Array.isArray(obj.symbolGroups) ? obj.symbolGroups : [];
  const symbolGroups: SymbolGroup[] = groupsRaw.map((g: unknown, i: number) => {
    const group = (g && typeof g === 'object') ? g as Record<string, unknown> : {};
    return {
      name: String(group.name ?? `group_${i}`),
      symbols: Array.isArray(group.symbols) ? group.symbols.map(String) : undefined,
      minPct: toNumber(group.minPct, defaults.minPositionPct),
      maxPct: toNumber(group.maxPct, defaults.maxPositionPct),
      basePct: toNumber(group.basePct, defaults.basePct),
    };
  });

  // If no groups defined, use default
  if (symbolGroups.length === 0) {
    symbolGroups.push(...DEFAULT_CONFIG.symbolGroups);
  }

  // Dynamic multipliers
  const dmRaw = (obj.dynamicMultipliers && typeof obj.dynamicMultipliers === 'object')
    ? obj.dynamicMultipliers as Record<string, unknown>
    : {};

  const gateScore = parseMultiplierTiers(dmRaw.gateScore, DEFAULT_CONFIG.dynamicMultipliers.gateScore);
  const symbolWinRate = parseMultiplierTiers(dmRaw.symbolWinRate, DEFAULT_CONFIG.dynamicMultipliers.symbolWinRate);

  // Sort DESC by min (highest threshold first for matching)
  gateScore.sort((a, b) => b.min - a.min);
  symbolWinRate.sort((a, b) => b.min - a.min);

  // Clamp
  const clampToRange = obj.clampToRange !== false; // default true

  return {
    defaults,
    symbolGroups,
    dynamicMultipliers: { gateScore, symbolWinRate },
    clampToRange,
  };
}

function parseMultiplierTiers(raw: unknown, fallback: MultiplierTier[]): MultiplierTier[] {
  if (!Array.isArray(raw)) return fallback;
  return raw.map((t: unknown) => {
    const tier = (t && typeof t === 'object') ? t as Record<string, unknown> : {};
    return {
      min: toNumber(tier.min, 0),
      multiplier: toNumber(tier.multiplier, 1.0),
    };
  });
}

function toNumber(val: unknown, fallback: number): number {
  if (val === undefined || val === null) return fallback;
  const n = Number(val);
  return isNaN(n) ? fallback : n;
}
