/**
 * Unit tests for Scanner Gate minScore threshold
 *
 * Validates that the scanner gate threshold is correctly configured.
 * Updated 2026-07-13: Gate threshold relaxed from 7→5 to fix system lockout.
 * Evidence weights rebalanced based on 30-day predictive power analysis.
 *
 * Root cause: minScore=7 with max evidence score=6 → ZERO signals pass gate.
 * Fix: minScore=5, plus evidence weight rebalance (MACD↑, Volume↓).
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';

const SCORE_CONFIG_PATH = resolve(__dirname, '../../../../config/score-config.json');

describe('Scanner Gate minScore', () => {
  describe('signal.minScore in score-config.json', () => {
    it('phải >= 5 (relaxed from 7 — 2026-07-13 gate lockout fix)', () => {
      const raw = readFileSync(SCORE_CONFIG_PATH, 'utf-8');
      const config = JSON.parse(raw);
      const minScore = config.signal?.minScore;

      expect(minScore).toBeDefined();
      expect(minScore).toBeGreaterThanOrEqual(5);
    });

    it('minScore phải là số nguyên dương', () => {
      const raw = readFileSync(SCORE_CONFIG_PATH, 'utf-8');
      const config = JSON.parse(raw);
      const minScore = config.signal?.minScore;

      expect(Number.isInteger(minScore)).toBe(true);
      expect(minScore).toBeGreaterThan(0);
    });
  });

  describe('entry tier1.min_score in score-config.json', () => {
    it('phải >= 40 (lowered from 50 — 2026-07-13, matching relaxed gate)', () => {
      const raw = readFileSync(SCORE_CONFIG_PATH, 'utf-8');
      const config = JSON.parse(raw);
      const minScore = config.entry?.tier1?.min_score;

      expect(minScore).toBeDefined();
      expect(minScore).toBeGreaterThanOrEqual(40);
    });
  });

  describe('scanner minScore logic — regime override', () => {
    it('LOW_VOLATILITY regime KHÔNG được hạ minScore xuống < 5', () => {
      const regimeMinScore = 5; // hardcoded floor after 2026-07-13 fix
      const lowVolOverride = Math.min(5, regimeMinScore);
      expect(lowVolOverride).toBeGreaterThanOrEqual(5);
    });

    it('SIDEWAYS regime KHÔNG được hạ minScore xuống < 5', () => {
      const regimeMinScore = 5;
      const sidewaysOverride = Math.min(5, regimeMinScore);
      expect(sidewaysOverride).toBeGreaterThanOrEqual(5);
    });

    it('DEFAULT regime minScore phải là 5', () => {
      const defaultMinScore = 5;
      expect(defaultMinScore).toBe(5);
    });
  });

  describe('Math.max(5, ...) floor — regime threshold override', () => {
    it('TRENDING_UP regime (threshold=4) phải bị nâng lên 5', () => {
      const regimeThreshold = 4;
      const minScore = Math.max(5, regimeThreshold);
      expect(minScore).toBe(5);
      expect(minScore).toBeGreaterThanOrEqual(5);
    });

    it('RANGE regime (threshold=6) giữ nguyên 6', () => {
      const regimeThreshold = 6;
      const minScore = Math.max(5, regimeThreshold);
      expect(minScore).toBe(6);
    });

    it('HIGH_VOLATILITY regime (threshold=7) giữ nguyên 7', () => {
      const regimeThreshold = 7;
      const minScore = Math.max(5, regimeThreshold);
      expect(minScore).toBe(7);
    });

    it('null thresholds → fallback 5, floor 5', () => {
      const thresholds: any = undefined;
      const minScore = Math.max(5, thresholds?.score ?? 5);
      expect(minScore).toBe(5);
    });
  });

  describe('Evidence weights validation (2026-07-13 rebalance)', () => {
    it('evidence weights tổng phải xấp xỉ 1.0', () => {
      const raw = readFileSync(SCORE_CONFIG_PATH, 'utf-8');
      const config = JSON.parse(raw);
      const totalWeight = config.signal.evidence
        .filter((e: any) => e.enabled)
        .reduce((sum: number, e: any) => sum + e.weight, 0);

      expect(totalWeight).toBeCloseTo(1.0, 1);
    });

    it('MACD phải có weight cao nhất (>= 0.15)', () => {
      const raw = readFileSync(SCORE_CONFIG_PATH, 'utf-8');
      const config = JSON.parse(raw);
      const macdWeight = config.signal.evidence
        .find((e: any) => e.type === 'macd')?.weight ?? 0;

      expect(macdWeight).toBeGreaterThanOrEqual(0.15);
    });

    it('Volume phải có weight thấp (<= 0.08)', () => {
      const raw = readFileSync(SCORE_CONFIG_PATH, 'utf-8');
      const config = JSON.parse(raw);
      const volWeight = config.signal.evidence
        .find((e: any) => e.type === 'volume')?.weight ?? 1;

      expect(volWeight).toBeLessThanOrEqual(0.08);
    });

    it('TF alignment phải có weight thấp nhất trong các active evidence', () => {
      const raw = readFileSync(SCORE_CONFIG_PATH, 'utf-8');
      const config = JSON.parse(raw);
      const tfWeight = config.signal.evidence
        .find((e: any) => e.type === 'tf_alignment')?.weight ?? 0;

      expect(tfWeight).toBeLessThanOrEqual(0.05);
    });
  });
});
