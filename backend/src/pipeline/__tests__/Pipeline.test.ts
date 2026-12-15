/**
 * Pipeline — Unit Tests
 *
 * TDD: RED → GREEN → REFACTOR.
 * Tests short-circuit, data merging, empty pipeline, async stages.
 * Each test mocks only 1 stage + 1 context — no heavy dependencies.
 */

import { Pipeline } from '../Pipeline';
import type { PipelineStage, PipelineContext, StageResult } from '../types';

// ═══════════════════════════════════════════════════════════════════════════
// Mock Stage Factory
// ═══════════════════════════════════════════════════════════════════════════

interface TestContext extends Record<string, unknown> {
  trace: string[];
  value?: number;
}

function makeStage(
  name: string,
  pass: boolean,
  reason?: string,
  data?: Record<string, unknown>,
): PipelineStage<TestContext> {
  return {
    name,
    execute: jest.fn().mockResolvedValue({
      pass,
      reason: reason ?? (pass ? `${name}: ok` : `${name}: fail`),
      data,
    }),
  };
}

function makeAsyncStage(
  name: string,
  pass: boolean,
  delayMs: number,
  data?: Record<string, unknown>,
): PipelineStage<TestContext> {
  return {
    name,
    execute: jest.fn().mockImplementation(async () => {
      await new Promise(r => setTimeout(r, delayMs));
      return {
        pass,
        reason: pass ? `${name}: ok` : `${name}: fail`,
        data,
      };
    }),
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// Tests
// ═══════════════════════════════════════════════════════════════════════════

describe('Pipeline', () => {
  // ── Constructor ────────────────────────────────────────────────────────

  describe('constructor', () => {
    it('creates pipeline with given stages', () => {
      const stages = [makeStage('s1', true), makeStage('s2', true)];
      const pipeline = new Pipeline(stages);

      expect(pipeline.stageCount).toBe(2);
    });

    it('creates empty pipeline', () => {
      const pipeline = new Pipeline([]);

      expect(pipeline.stageCount).toBe(0);
    });
  });

  // ── run() — Happy Path ─────────────────────────────────────────────────

  describe('run — all stages pass', () => {
    it('returns passed=true when all stages pass', async () => {
      const s1 = makeStage('marketData', true);
      const s2 = makeStage('riskFilter', true);
      const pipeline = new Pipeline([s1, s2]);
      const ctx: TestContext = { trace: [] };

      const result = await pipeline.run(ctx);

      expect(result.passed).toBe(true);
      expect(result.failedAt).toBeUndefined();
      expect(result.reason).toBeUndefined();
      expect(s1.execute).toHaveBeenCalledTimes(1);
      expect(s2.execute).toHaveBeenCalledTimes(1);
    });

    it('passes context to every stage', async () => {
      const s1 = makeStage('s1', true);
      const s2 = makeStage('s2', true);
      const pipeline = new Pipeline([s1, s2]);
      const ctx: TestContext = { trace: [] };

      await pipeline.run(ctx);

      expect(s1.execute).toHaveBeenCalledWith(ctx);
      expect(s2.execute).toHaveBeenCalledWith(ctx);
    });
  });

  // ── run() — Short-Circuit ──────────────────────────────────────────────

  describe('run — short-circuit', () => {
    it('stops at first failing stage', async () => {
      const s1 = makeStage('s1', true);
      const s2 = makeStage('s2', false, 'risk too high');
      const s3 = makeStage('s3', true);
      const pipeline = new Pipeline([s1, s2, s3]);
      const ctx: TestContext = { trace: [] };

      const result = await pipeline.run(ctx);

      expect(result.passed).toBe(false);
      expect(result.failedAt).toBe('s2');
      expect(result.reason).toBe('risk too high');
      expect(s1.execute).toHaveBeenCalledTimes(1);
      expect(s2.execute).toHaveBeenCalledTimes(1);
      expect(s3.execute).not.toHaveBeenCalled();
    });

    it('fails at first stage if it fails', async () => {
      const s1 = makeStage('s1', false, 'market closed');
      const s2 = makeStage('s2', true);
      const pipeline = new Pipeline([s1, s2]);
      const ctx: TestContext = { trace: [] };

      const result = await pipeline.run(ctx);

      expect(result.passed).toBe(false);
      expect(result.failedAt).toBe('s1');
      expect(result.reason).toBe('market closed');
      expect(s2.execute).not.toHaveBeenCalled();
    });
  });

  // ── run() — Data Merging ───────────────────────────────────────────────

  describe('run — data merging', () => {
    it('merges stage data into context for downstream stages', async () => {
      const s1 = makeStage('marketData', true, 'ok', { btcTrend: 'BULLISH', fearGreed: 65 });
      const s2: PipelineStage<TestContext> = {
        name: 'riskFilter',
        execute: jest.fn().mockImplementation(async (ctx: PipelineContext<TestContext>) => {
          // Verify downstream stage sees merged data
          return {
            pass: true,
            reason: 'risk ok',
            data: { riskScore: ctx.fearGreed as number > 50 ? 5 : 15 },
          };
        }),
      };
      const pipeline = new Pipeline([s1, s2]);
      const ctx: TestContext = { trace: [] };

      const result = await pipeline.run(ctx);

      expect(result.passed).toBe(true);
      // After run, ctx should have merged data
      expect(ctx.btcTrend).toBe('BULLISH');
      expect(ctx.fearGreed).toBe(65);
    });

    it('downstream stage receives merged upstream data', async () => {
      const s1 = makeStage('s1', true, 'ok', { value: 42 });
      let capturedValue: number | undefined;
      const s2: PipelineStage<TestContext> = {
        name: 's2',
        execute: jest.fn().mockImplementation(async (ctx: PipelineContext<TestContext>) => {
          capturedValue = ctx.value as number | undefined;
          return { pass: true, reason: 's2: ok' };
        }),
      };
      const pipeline = new Pipeline([s1, s2]);
      const ctx: TestContext = { trace: [] };

      await pipeline.run(ctx);

      expect(capturedValue).toBe(42);
    });

    it('handles stage with no data gracefully', async () => {
      const s1 = makeStage('s1', true, 'ok'); // no data
      const s2 = makeStage('s2', true, 'ok');
      const pipeline = new Pipeline([s1, s2]);
      const ctx: TestContext = { trace: [] };

      const result = await pipeline.run(ctx);

      expect(result.passed).toBe(true);
    });
  });

  // ── run() — Empty Pipeline ─────────────────────────────────────────────

  describe('run — empty pipeline', () => {
    it('returns passed=true for empty pipeline', async () => {
      const pipeline = new Pipeline([]);
      const ctx: TestContext = { trace: [] };

      const result = await pipeline.run(ctx);

      expect(result.passed).toBe(true);
      expect(result.failedAt).toBeUndefined();
    });
  });

  // ── run() — Async Stages ───────────────────────────────────────────────

  describe('run — async stages', () => {
    it('awaits all async stages', async () => {
      const s1 = makeAsyncStage('s1', true, 10);
      const s2 = makeAsyncStage('s2', true, 10);
      const pipeline = new Pipeline([s1, s2]);
      const ctx: TestContext = { trace: [] };

      const result = await pipeline.run(ctx);

      expect(result.passed).toBe(true);
      expect(s1.execute).toHaveBeenCalledTimes(1);
      expect(s2.execute).toHaveBeenCalledTimes(1);
    });

    it('short-circuits on async stage failure', async () => {
      const s1 = makeAsyncStage('s1', true, 10);
      const s2 = makeAsyncStage('s2', false, 10);
      const s3 = makeAsyncStage('s3', true, 10);
      const pipeline = new Pipeline([s1, s2, s3]);
      const ctx: TestContext = { trace: [] };

      const result = await pipeline.run(ctx);

      expect(result.passed).toBe(false);
      expect(result.failedAt).toBe('s2');
      expect(s3.execute).not.toHaveBeenCalled();
    });
  });

  // ── stageCount ─────────────────────────────────────────────────────────

  describe('stageCount', () => {
    it('returns correct count for single stage', () => {
      const pipeline = new Pipeline([makeStage('only', true)]);
      expect(pipeline.stageCount).toBe(1);
    });

    it('returns 0 for empty', () => {
      const pipeline = new Pipeline([]);
      expect(pipeline.stageCount).toBe(0);
    });
  });

  // ── Edge Cases ─────────────────────────────────────────────────────────

  describe('edge cases', () => {
    it('preserves context reference after multiple merges', async () => {
      const s1 = makeStage('s1', true, 'ok', { a: 1 });
      const s2 = makeStage('s2', true, 'ok', { b: 2 });
      const s3 = makeStage('s3', true, 'ok', { c: 3 });
      const pipeline = new Pipeline([s1, s2, s3]);
      const ctx: TestContext = { trace: [] };

      await pipeline.run(ctx);

      expect(ctx.a).toBe(1);
      expect(ctx.b).toBe(2);
      expect(ctx.c).toBe(3);
    });

    it('later stage data overrides earlier stage data', async () => {
      const s1 = makeStage('s1', true, 'ok', { value: 1 });
      const s2 = makeStage('s2', true, 'ok', { value: 2 });
      const pipeline = new Pipeline([s1, s2]);
      const ctx: TestContext = { trace: [] };

      await pipeline.run(ctx);

      expect(ctx.value).toBe(2); // s2 overrides s1
    });
  });
});