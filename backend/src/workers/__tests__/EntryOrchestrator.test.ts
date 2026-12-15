/**
 * EntryOrchestrator — Unit Tests
 *
 * Tests pipeline assembly, prediction processing, and stage wiring.
 * Mock all dependencies — no real API calls.
 */

import { EntryOrchestrator } from '../EntryOrchestrator';
import type { PredictionInput } from '../EntryOrchestrator';

// ── Mock deps ───────────────────────────────────────────────────────────────

const mockFetchCandles = async (_symbol: string, _tf: string, _limit: number) => {
  return Array.from({ length: 50 }, (_, i) => ({
    close: 50000 + i * 100,
    timestamp: Date.now() - (50 - i) * 3600000,
    open: 50000 + i * 100,
    high: 50100 + i * 100,
    low: 49900 + i * 100,
    volume: 1000,
  }));
};

const mockFetchMarketTrendContext = async () => ({
  btcTrend: 'BULLISH' as const,
  fearGreed: 65,
});

const mockFetchLearningContext = async (_symbol: string) => ({
  symbolWinRate: 0.6,
  totalTrades: 10,
  recentLessons: ['test lesson'],
  avoidPatterns: [],
});

// ── Helper ──────────────────────────────────────────────────────────────────

const validPrediction: PredictionInput = {
  symbol: 'BTC/USDT',
  direction: 'LONG',
  numeric_confidence: 0.7,
  thesis_ttl: '120',
  created_at: new Date().toISOString(),
  invalidation_level: 45000,
  entry_zone_high: 51000,
  entry_zone_low: 49000,
  mfr_score: 0.3,
  timeframe: '1h',
};

const validEntryScore = {
  totalScore: 55,
  hasSupportResistance: true,
  hasRsiSignal: false,
  hasPattern: false,
  hasVolume: false,
  srScore: 15,
  rsiScore: 10,
  patternScore: 0,
  volumeScore: 0,
  emaBounceScore: 0,
  breakdown: { atSR: true, rsiOversold: false, patternName: 'none', volumeRatio: 0 },
};

// ── Tests ───────────────────────────────────────────────────────────────────

describe('EntryOrchestrator', () => {
  const deps = {
    fetchCandles: mockFetchCandles,
    fetchMarketTrendContext: mockFetchMarketTrendContext,
    fetchLearningContext: mockFetchLearningContext,
  };

  it('returns a result with market context', async () => {
    const orchestrator = new EntryOrchestrator(deps);
    const result = await orchestrator.processPrediction(
      validPrediction,
      50000,
      validEntryScore,
    );

    expect(result).toBeDefined();
    expect(result.marketContext).toBeDefined();
    expect(result.marketContext!.btcTrend).toBe('BULLISH');
    expect(result.marketContext!.fearGreed).toBe(65);
  }, 15000);

  it('returns learning context', async () => {
    const orchestrator = new EntryOrchestrator(deps);
    const result = await orchestrator.processPrediction(
      validPrediction,
      50000,
      validEntryScore,
    );

    expect(result).toBeDefined();
    expect(result.learningContext).toBeDefined();
    expect(result.learningContext!.symbolWinRate).toBe(0.6);
  }, 15000);

  it('returns edgeResult', async () => {
    const orchestrator = new EntryOrchestrator(deps);
    const result = await orchestrator.processPrediction(
      validPrediction,
      50000,
      validEntryScore,
    );

    expect(result).toBeDefined();
    expect(result.edgeResult).toBeDefined();
  }, 15000);

  it('fails with low entry score', async () => {
    const orchestrator = new EntryOrchestrator(deps);
    const result = await orchestrator.processPrediction(
      validPrediction,
      50000,
      { ...validEntryScore, totalScore: 10 },
    );

    // Should fail at CodeFilter (Tier 1)
    expect(result.shouldEnter).toBe(false);
  });

  it('fails on TTL expiry', async () => {
    const orchestrator = new EntryOrchestrator(deps);
    const pastDate = new Date(Date.now() - 3600000 * 3).toISOString();
    const result = await orchestrator.processPrediction(
      { ...validPrediction, thesis_ttl: '60', created_at: pastDate },
      50000,
      validEntryScore,
    );

    expect(result.shouldEnter).toBe(false);
    expect(result.reason).toContain('TTL expired');
  });
});