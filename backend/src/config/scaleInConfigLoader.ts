/**
 * Scale-In Config Loader — Đọc, cache YAML config cho ScaleInEngine.
 * Pattern: Singleton cache + hot-reload support (giống scoreConfigLoader, positionSizeLoader)
 */

import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';

// ─── Types ──────────────────────────────────────────────────────────────

export interface ScaleInConfig {
  enabled: boolean;
  dryRun: boolean;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  metricsEnabled: boolean;

  scaleIn: {
    enabled: boolean;
    pnlThreshold: number;
    minEdgeRetention: number;
    minReScoreAdjust: number;
    maxScales: number;
    minAgeMinutes: number;
    maxTotalMarginPct: number;
    ratios: number[];
  };

  partialExit: {
    enabled: boolean;
    rescoreDecayThreshold: number;
    rescoreDecayConsecutive: number;
    rescoreDecayExitRatio: number;
    drawdownExitPct: number;
    drawdownExitRatio: number;
    minEdgeRetention: number;
    minEdgeExitRatio: number;
  };

  trailSl: {
    enabled: boolean;
    activationPct: number;
    distancePct: number;
  };

  safety: {
    maxScaleInLossStreak: number;
    scaleInBlockDurationMinutes: number;
    cooldownAfterPartialExitMinutes: number;
    globalLossThreshold: number;
    globalBlockDurationMinutes: number;
  };
}

// ─── Defaults ───────────────────────────────────────────────────────────

export const DEFAULT_SCALE_IN_CONFIG: ScaleInConfig = {
  enabled: true,              // Default enabled for tests; production YAML overrides to false
  dryRun: true,               // Default dry-run for safety; production can override
  logLevel: 'info',
  metricsEnabled: true,

  scaleIn: {
    enabled: true,
    pnlThreshold: 3.0,
    minEdgeRetention: 0.50,
    minReScoreAdjust: -1,
    maxScales: 2,
    minAgeMinutes: 3,
    maxTotalMarginPct: 15,
    ratios: [0.50, 0.30],
  },

  partialExit: {
    enabled: true,
    rescoreDecayThreshold: -2,
    rescoreDecayConsecutive: 2,
    rescoreDecayExitRatio: 0.30,
    drawdownExitPct: 5.0,
    drawdownExitRatio: 0.50,
    minEdgeRetention: 0.35,
    minEdgeExitRatio: 0.40,
  },

  trailSl: {
    enabled: true,
    activationPct: 5.0,
    distancePct: 2.0,
  },

  safety: {
    maxScaleInLossStreak: 3,
    scaleInBlockDurationMinutes: 120,
    cooldownAfterPartialExitMinutes: 15,
    globalLossThreshold: 5,
    globalBlockDurationMinutes: 60,
  },
};

// ─── Cache ──────────────────────────────────────────────────────────────

let cachedConfig: ScaleInConfig | null = null;
let cacheFileMtime: number | null = null;

function getConfigPath(): string {
  // Check project-root config/ first, then backend/config/, then fallback
  const projectRoot = path.resolve(__dirname, '..', '..', '..');
  const paths = [
    path.join(projectRoot, 'config', 'scale-in.yaml'),
    path.join(projectRoot, 'backend', 'config', 'scale-in.yaml'),
  ];
  for (const p of paths) {
    if (fs.existsSync(p)) return p;
  }
  // Return primary path even if it doesn't exist (will fall back to defaults)
  return paths[0];
}

export function loadScaleInConfig(): ScaleInConfig {
  const configPath = getConfigPath();

  try {
    const stats = fs.statSync(configPath);
    if (cachedConfig && cacheFileMtime === stats.mtimeMs) {
      return cachedConfig;
    }
    cacheFileMtime = stats.mtimeMs;
  } catch {
    // File doesn't exist — use defaults without caching (allow future hot-reload)
    cacheFileMtime = null;
    return { ...DEFAULT_SCALE_IN_CONFIG };
  }

  try {
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = yaml.load(raw) as any;
    const cfg = parsed?.scaleInEngine ?? {};

    cachedConfig = {
      enabled: cfg.enabled ?? DEFAULT_SCALE_IN_CONFIG.enabled,
      dryRun: cfg.dryRun ?? DEFAULT_SCALE_IN_CONFIG.dryRun,
      logLevel: cfg.logLevel ?? DEFAULT_SCALE_IN_CONFIG.logLevel,
      metricsEnabled: cfg.metricsEnabled ?? DEFAULT_SCALE_IN_CONFIG.metricsEnabled,

      scaleIn: {
        enabled: cfg.scaleIn?.enabled ?? DEFAULT_SCALE_IN_CONFIG.scaleIn.enabled,
        pnlThreshold: cfg.scaleIn?.pnlThreshold ?? DEFAULT_SCALE_IN_CONFIG.scaleIn.pnlThreshold,
        minEdgeRetention: cfg.scaleIn?.minEdgeRetention ?? DEFAULT_SCALE_IN_CONFIG.scaleIn.minEdgeRetention,
        minReScoreAdjust: cfg.scaleIn?.minReScoreAdjust ?? DEFAULT_SCALE_IN_CONFIG.scaleIn.minReScoreAdjust,
        maxScales: cfg.scaleIn?.maxScales ?? DEFAULT_SCALE_IN_CONFIG.scaleIn.maxScales,
        minAgeMinutes: cfg.scaleIn?.minAgeMinutes ?? DEFAULT_SCALE_IN_CONFIG.scaleIn.minAgeMinutes,
        maxTotalMarginPct: cfg.scaleIn?.maxTotalMarginPct ?? DEFAULT_SCALE_IN_CONFIG.scaleIn.maxTotalMarginPct,
        ratios: cfg.scaleIn?.ratios ?? DEFAULT_SCALE_IN_CONFIG.scaleIn.ratios,
      },

      partialExit: {
        enabled: cfg.partialExit?.enabled ?? DEFAULT_SCALE_IN_CONFIG.partialExit.enabled,
        rescoreDecayThreshold: cfg.partialExit?.rescoreDecayThreshold ?? DEFAULT_SCALE_IN_CONFIG.partialExit.rescoreDecayThreshold,
        rescoreDecayConsecutive: cfg.partialExit?.rescoreDecayConsecutive ?? DEFAULT_SCALE_IN_CONFIG.partialExit.rescoreDecayConsecutive,
        rescoreDecayExitRatio: cfg.partialExit?.rescoreDecayExitRatio ?? DEFAULT_SCALE_IN_CONFIG.partialExit.rescoreDecayExitRatio,
        drawdownExitPct: cfg.partialExit?.drawdownExitPct ?? DEFAULT_SCALE_IN_CONFIG.partialExit.drawdownExitPct,
        drawdownExitRatio: cfg.partialExit?.drawdownExitRatio ?? DEFAULT_SCALE_IN_CONFIG.partialExit.drawdownExitRatio,
        minEdgeRetention: cfg.partialExit?.minEdgeRetention ?? DEFAULT_SCALE_IN_CONFIG.partialExit.minEdgeRetention,
        minEdgeExitRatio: cfg.partialExit?.minEdgeExitRatio ?? DEFAULT_SCALE_IN_CONFIG.partialExit.minEdgeExitRatio,
      },

      trailSl: {
        enabled: cfg.trailSl?.enabled ?? DEFAULT_SCALE_IN_CONFIG.trailSl.enabled,
        activationPct: cfg.trailSl?.activationPct ?? DEFAULT_SCALE_IN_CONFIG.trailSl.activationPct,
        distancePct: cfg.trailSl?.distancePct ?? DEFAULT_SCALE_IN_CONFIG.trailSl.distancePct,
      },

      safety: {
        maxScaleInLossStreak: cfg.safety?.maxScaleInLossStreak ?? DEFAULT_SCALE_IN_CONFIG.safety.maxScaleInLossStreak,
        scaleInBlockDurationMinutes: cfg.safety?.scaleInBlockDurationMinutes ?? DEFAULT_SCALE_IN_CONFIG.safety.scaleInBlockDurationMinutes,
        cooldownAfterPartialExitMinutes: cfg.safety?.cooldownAfterPartialExitMinutes ?? DEFAULT_SCALE_IN_CONFIG.safety.cooldownAfterPartialExitMinutes,
        globalLossThreshold: cfg.safety?.globalLossThreshold ?? DEFAULT_SCALE_IN_CONFIG.safety.globalLossThreshold,
        globalBlockDurationMinutes: cfg.safety?.globalBlockDurationMinutes ?? DEFAULT_SCALE_IN_CONFIG.safety.globalBlockDurationMinutes,
      },
    };

    return cachedConfig;
  } catch (err) {
    console.warn(`[ScaleInConfig] Failed to load config from ${configPath}, using defaults:`, err);
    return { ...DEFAULT_SCALE_IN_CONFIG };
  }
}

/**
 * Force reload config — bypass cache.
 */
export function reloadScaleInConfig(): ScaleInConfig {
  cachedConfig = null;
  cacheFileMtime = null;
  return loadScaleInConfig();
}

/**
 * Reset cache (for tests).
 */
export function resetScaleInConfigCache(): void {
  cachedConfig = null;
  cacheFileMtime = null;
}
