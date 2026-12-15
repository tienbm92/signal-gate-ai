/**
 * Protective Stop-Loss Configuration — YAML-backed (hot-reload without deploy)
 *
 * Config file: config/protective.yaml
 * After editing YAML: pm2 restart signal-gate → changes take effect.
 *
 * Pattern: mirrors scaleInConfigLoader.ts
 */

import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';

// ─── Interfaces ─────────────────────────────────────────────────────

export interface BreakevenConfig {
  enabled: boolean;
}

export interface TrailingTier {
  pnlThreshold: number;
  distance?: number;
  action?: 'breakeven' | 'trail';
}

export interface TrailingConfig {
  enabled: boolean;
  minMoveIntervalMs: number;
  tiers: TrailingTier[];
}

export interface BreakevenByScoreTier {
  minGateScore: number;
  minPnl: number;
  minTimeMin: number;
}

export interface EmergencyConfig {
  enabled: boolean;
  reverseThreshold: number;
  pnlMinThreshold: number;
}

export interface ProtectiveConfig {
  breakeven: BreakevenConfig;
  trailing: TrailingConfig;
  breakevenByScore: BreakevenByScoreTier[];
  emergency: EmergencyConfig;
}

// ─── Defaults ───────────────────────────────────────────────────────

export const DEFAULT_PROTECTIVE_CONFIG: ProtectiveConfig = {
  breakeven: { enabled: true },
  trailing: {
    enabled: true,
    minMoveIntervalMs: 120_000,
    tiers: [
      { pnlThreshold: 1.0, action: 'breakeven' },
      { pnlThreshold: 3.0, distance: 2.0, action: 'trail' },
      { pnlThreshold: 6.0, distance: 1.5, action: 'trail' },
      { pnlThreshold: 10.0, distance: 1.0, action: 'trail' },
    ],
  },
  breakevenByScore: [
    { minGateScore: 75, minPnl: 0.8, minTimeMin: 5 },
    { minGateScore: 60, minPnl: 1.0, minTimeMin: 5 },
    { minGateScore: 40, minPnl: 1.2, minTimeMin: 5 },
    { minGateScore: 1,  minPnl: 1.5, minTimeMin: 5 },
    { minGateScore: 0,  minPnl: 1.0, minTimeMin: 5 },
  ],
  emergency: {
    enabled: true,
    reverseThreshold: 3.0,
    pnlMinThreshold: 3.0,
  },
};

// ─── Cache ──────────────────────────────────────────────────────────

let cachedConfig: ProtectiveConfig | null = null;
let cacheFileMtime: number | null = null;

function getConfigPath(): string {
  const projectRoot = path.resolve(__dirname, '..', '..', '..');
  const paths = [
    path.join(projectRoot, 'config', 'protective.yaml'),
    path.join(projectRoot, 'backend', 'config', 'protective.yaml'),
  ];
  for (const p of paths) {
    if (fs.existsSync(p)) return p;
  }
  return paths[0];
}

// ─── Loader ─────────────────────────────────────────────────────────

export function loadProtectiveConfig(): ProtectiveConfig {
  const configPath = getConfigPath();

  try {
    const stats = fs.statSync(configPath);
    if (cachedConfig && cacheFileMtime === stats.mtimeMs) {
      return cachedConfig;
    }
    cacheFileMtime = stats.mtimeMs;
  } catch {
    cacheFileMtime = null;
    return { ...DEFAULT_PROTECTIVE_CONFIG };
  }

  try {
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = yaml.load(raw) as any;
    const cfg = parsed?.protective ?? {};

    cachedConfig = {
      breakeven: {
        enabled: cfg.breakeven?.enabled ?? DEFAULT_PROTECTIVE_CONFIG.breakeven.enabled,
      },
      trailing: {
        enabled: cfg.trailing?.enabled ?? DEFAULT_PROTECTIVE_CONFIG.trailing.enabled,
        minMoveIntervalMs: cfg.trailing?.minMoveIntervalMs ?? DEFAULT_PROTECTIVE_CONFIG.trailing.minMoveIntervalMs,
        tiers: (cfg.trailing?.tiers as any[])?.map((t: any) => ({
          pnlThreshold: t.pnlThreshold,
          distance: t.distance,
          action: t.action,
        })) ?? DEFAULT_PROTECTIVE_CONFIG.trailing.tiers,
      },
      breakevenByScore: (cfg.breakevenByScore as any[])?.map((t: any) => ({
        minGateScore: t.minGateScore,
        minPnl: t.minPnl,
        minTimeMin: t.minTimeMin,
      })) ?? DEFAULT_PROTECTIVE_CONFIG.breakevenByScore,
      emergency: {
        enabled: cfg.emergency?.enabled ?? DEFAULT_PROTECTIVE_CONFIG.emergency.enabled,
        reverseThreshold: cfg.emergency?.reverseThreshold ?? DEFAULT_PROTECTIVE_CONFIG.emergency.reverseThreshold,
        pnlMinThreshold: cfg.emergency?.pnlMinThreshold ?? DEFAULT_PROTECTIVE_CONFIG.emergency.pnlMinThreshold,
      },
    };

    return cachedConfig;
  } catch (err) {
    console.warn(`[ProtectiveConfig] Failed to load from ${configPath}, using defaults:`, err);
    return { ...DEFAULT_PROTECTIVE_CONFIG };
  }
}

// ─── Public API ─────────────────────────────────────────────────────

export function getProtectiveConfig(): ProtectiveConfig {
  return loadProtectiveConfig();
}

export function reloadProtectiveConfig(): ProtectiveConfig {
  cachedConfig = null;
  cacheFileMtime = null;
  return loadProtectiveConfig();
}

export function resetProtectiveConfigCache(): void {
  cachedConfig = null;
  cacheFileMtime = null;
}

/** Override config at runtime (for feature flags). Resets on next YAML load. */
export function setProtectiveConfig(config: Partial<ProtectiveConfig>): void {
  const current = loadProtectiveConfig();
  cachedConfig = { ...current, ...config };
}
