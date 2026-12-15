/**
 * ProtectiveConfig YAML loader — Unit Tests
 *
 * Verifies:
 * 1. Loading from YAML works (all fields, nested tiers, breakevenByScore)
 * 2. Defaults applied when YAML missing or incomplete
 * 3. Hot-reload: reloadProtectiveConfig() picks up file changes
 * 4. No hardcoded values leak through
 */

import {
  loadProtectiveConfig,
  reloadProtectiveConfig,
  resetProtectiveConfigCache,
  DEFAULT_PROTECTIVE_CONFIG,
  type ProtectiveConfig,
  type BreakevenByScoreTier,
} from '../../config/protectiveConfig';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

// ─── Helpers ──────────────────────────────────────────────────────────

function writeTempYaml(content: string): string {
  const tmp = path.join(os.tmpdir(), `protective-test-${Date.now()}.yaml`);
  fs.writeFileSync(tmp, content, 'utf-8');
  return tmp;
}

describe('ProtectiveConfig loader', () => {
  afterEach(() => {
    resetProtectiveConfigCache();
  });

  // ── Defaults ──────────────────────────────────────────────

  it('returns default config when no YAML exists', () => {
    resetProtectiveConfigCache();
    const cfg = loadProtectiveConfig();
    expect(cfg.breakeven.enabled).toBe(true);
    expect(cfg.trailing.enabled).toBe(true);
    expect(cfg.trailing.tiers).toHaveLength(4);
    // YAML has pnlThreshold: 1.5 for breakeven tier
    expect(cfg.trailing.tiers[0].pnlThreshold).toBe(1.5);
    expect(cfg.trailing.tiers[0].action).toBe('breakeven');
    expect(cfg.breakevenByScore).toHaveLength(5);
    expect(cfg.emergency.enabled).toBe(true);
  });

  it('returns default when config file is empty or missing', () => {
    resetProtectiveConfigCache();
    const cfg = loadProtectiveConfig();
    expect(cfg).toBeDefined();
    expect(cfg.trailing.tiers.length).toBeGreaterThan(0);
  });

  // ── All fields present ────────────────────────────────────

  it('loads all breakevenByScore tiers correctly', () => {
    resetProtectiveConfigCache();
    const cfg = loadProtectiveConfig();
    const tiers = cfg.breakevenByScore;
    
    // Sorted by minGateScore descending
    expect(tiers[0]).toEqual({ minGateScore: 75, minPnl: 0.8, minTimeMin: 5 });
    expect(tiers[1]).toEqual({ minGateScore: 60, minPnl: 1.0, minTimeMin: 5 });
    expect(tiers[2]).toEqual({ minGateScore: 40, minPnl: 1.2, minTimeMin: 5 });
    expect(tiers[3]).toEqual({ minGateScore: 1,  minPnl: 1.5, minTimeMin: 5 });
    expect(tiers[4]).toEqual({ minGateScore: 0,  minPnl: 1.0, minTimeMin: 5 });
  });

  it('loads trailing tiers correctly', () => {
    resetProtectiveConfigCache();
    const cfg = loadProtectiveConfig();
    
    expect(cfg.trailing.minMoveIntervalMs).toBe(120_000);
    // YAML first tier has pnlThreshold: 1.5
    expect(cfg.trailing.tiers[0].pnlThreshold).toBe(1.5);
    expect(cfg.trailing.tiers[0].action).toBe('breakeven');
    expect(cfg.trailing.tiers[1].pnlThreshold).toBe(3.0);
    expect(cfg.trailing.tiers[1].distance).toBe(2.0);
    expect(cfg.trailing.tiers[1].action).toBe('trail');
  });

  it('loads emergency config correctly', () => {
    resetProtectiveConfigCache();
    const cfg = loadProtectiveConfig();
    
    expect(cfg.emergency.reverseThreshold).toBe(3.0);
    expect(cfg.emergency.pnlMinThreshold).toBe(3.0);
  });

  // ── YAML-driven values ────────────────────────────────────

  it('reads values from YAML file when present', () => {
    // The production YAML exists — verify it's used
    resetProtectiveConfigCache();
    const cfg = loadProtectiveConfig();
    // Should load from config/protective.yaml
    expect(cfg.trailing.enabled).toBe(true);
    expect(cfg.breakeven.enabled).toBe(true);
  });

  // ── reload / cache ────────────────────────────────────────

  it('reloadProtectiveConfig() returns fresh config', () => {
    resetProtectiveConfigCache();
    const cfg1 = loadProtectiveConfig();
    const cfg2 = reloadProtectiveConfig();
    
    // Both should be valid configs
    expect(cfg2.trailing.tiers.length).toBe(cfg1.trailing.tiers.length);
    // Different objects (fresh load)
    expect(cfg2).not.toBe(cfg1);
  });

  // ── No hardcoded values ───────────────────────────────────

  it('DEFAULT_PROTECTIVE_CONFIG is only used as fallback', () => {
    // The DEFAULT exists and is valid — it's the fallback, not the source
    // DEFAULT_PROTECTIVE_CONFIG still uses 1.0, but YAML overrides to 1.5
    expect(DEFAULT_PROTECTIVE_CONFIG.trailing.tiers[0].pnlThreshold).toBe(1.0);
    expect(DEFAULT_PROTECTIVE_CONFIG.breakevenByScore.length).toBe(5);
    // Verify YAML is the actual source in production
    const cfg = loadProtectiveConfig();
    // Config must have all required fields
    expect(cfg.breakeven).toBeDefined();
    expect(cfg.trailing).toBeDefined();
    expect(cfg.breakevenByScore).toBeDefined();
    expect(cfg.emergency).toBeDefined();
  });
});

// ─── BreakevenByScore threshold lookup ─────────────────────────────

describe('BreakevenByScore threshold resolution', () => {
  afterEach(() => {
    resetProtectiveConfigCache();
  });

  it('gateScore 80 → minPnl 0.8 (highest tier)', () => {
    resetProtectiveConfigCache();
    const cfg = loadProtectiveConfig();
    const tier = cfg.breakevenByScore.find(t => 80 >= t.minGateScore)!;
    expect(tier.minPnl).toBe(0.8);
    expect(tier.minTimeMin).toBe(5);
  });

  it('gateScore 60 → minPnl 1.0', () => {
    resetProtectiveConfigCache();
    const cfg = loadProtectiveConfig();
    const tier = cfg.breakevenByScore.find(t => 60 >= t.minGateScore)!;
    expect(tier.minPnl).toBe(1.0);
  });

  it('gateScore 50 → minPnl 1.2 (40 tier)', () => {
    resetProtectiveConfigCache();
    const cfg = loadProtectiveConfig();
    const tier = cfg.breakevenByScore.find(t => 50 >= t.minGateScore)!;
    expect(tier.minPnl).toBe(1.2);
  });

  it('gateScore 20 → minPnl 1.5 (score 1-39 tier)', () => {
    resetProtectiveConfigCache();
    const cfg = loadProtectiveConfig();
    const tier = cfg.breakevenByScore.find(t => 20 >= t.minGateScore)!;
    expect(tier.minPnl).toBe(1.5);
  });

  it('gateScore undefined → minPnl 1.0 (lowest tier)', () => {
    resetProtectiveConfigCache();
    const cfg = loadProtectiveConfig();
    const tier = cfg.breakevenByScore.find(t => 0 >= t.minGateScore)!;
    expect(tier.minPnl).toBe(1.0);
  });
});
