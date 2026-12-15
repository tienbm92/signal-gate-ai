/**
 * Entry Worker Pipeline Stages — Unit Tests
 *
 * TDD: RED → GREEN → REFACTOR.
 * Each stage tested in isolation — mock only 1 stage + 1 context.
 */

import { MarketDataStage } from '../MarketDataStage';
import { LearningStage } from '../LearningStage';
import { CodeFilterStage } from '../CodeFilterStage';
import { RiskFilterStage } from '../RiskFilterStage';
import { ThesisStage } from '../ThesisStage';
import { EntryZoneStage } from '../EntryZoneStage';

// ═══════════════════════════════════════════════════════════════════════════
// MarketDataStage
// ═══════════════════════════════════════════════════════════════════════════

describe('MarketDataStage', () => {
  it('returns pass=true with mock fetcher', async () => {
    const stage = new MarketDataStage(async () => ({
      btcTrend: 'BULLISH',
      fearGreed: 65,
    }));
    const result = await stage.execute({ prediction: { symbol: 'BTC/USDT' } });

    expect(result.pass).toBe(true);
    expect(result.data?.marketData).toBeDefined();
    expect(result.data?.marketData.btcTrend).toBe('BULLISH');
    expect(result.data?.marketData.fearGreed).toBe(65);
  });

  it('uses default fallback when no fetcher provided', async () => {
    const stage = new MarketDataStage();
    const result = await stage.execute({ prediction: { symbol: 'BTC/USDT' } });

    expect(result.pass).toBe(true);
    expect(result.data?.marketData).toBeDefined();
    expect(result.data?.marketData.btcTrend).toBe('UNKNOWN');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// LearningStage
// ═══════════════════════════════════════════════════════════════════════════

describe('LearningStage', () => {
  it('returns pass=true with learning context', async () => {
    const stage = new LearningStage(async () => ({
      symbolWinRate: 0.6,
      totalTrades: 10,
      recentLessons: ['lesson 1'],
      avoidPatterns: [],
    }));
    const result = await stage.execute({
      prediction: { symbol: 'BTC/USDT' },
    });

    expect(result.pass).toBe(true);
    expect(result.data?.learningData).toBeDefined();
    expect(result.data?.learningData.symbolWinRate).toBe(0.6);
  });

  it('returns pass=true when no symbol (no-op)', async () => {
    const stage = new LearningStage();
    const result = await stage.execute({});

    expect(result.pass).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// CodeFilterStage
// ═══════════════════════════════════════════════════════════════════════════

describe('CodeFilterStage', () => {
  it('returns pass=false when no prediction', async () => {
    const stage = new CodeFilterStage();
    const result = await stage.execute({});

    expect(result.pass).toBe(false);
    expect(result.reason).toContain('No prediction');
  });

  it('fails when score is too low', async () => {
    const stage = new CodeFilterStage();
    const result = await stage.execute({
      prediction: { symbol: 'BTC/USDT', direction: 'LONG' },
      entryScore: {
        totalScore: 10,
        hasSupportResistance: false,
        hasRsiSignal: false,
        hasPattern: false,
        hasVolume: false,
        srScore: 0,
        rsiScore: 0,
        patternScore: 0,
        volumeScore: 0,
        emaBounceScore: 0,
        breakdown: { atSR: false, rsiOversold: false, patternName: 'none', volumeRatio: 0 },
      },
      currentPrice: 50000,
    });

    expect(result.pass).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// RiskFilterStage
// ═══════════════════════════════════════════════════════════════════════════

describe('RiskFilterStage', () => {
  it('passes with normal risk parameters', async () => {
    const stage = new RiskFilterStage();
    const result = await stage.execute({
      volume24hUsd: 5_000_000,
      atrPercent: 2.0,
      positionSizePct: 5,
      dailyPnl: 0,
      openPositions: 1,
    });

    expect(result.pass).toBeDefined();
    expect(result.data?.tier2).toBeDefined();
    expect(result.data?.tier2.riskLevel).toBeDefined();
  });

  it('result includes risk factors', async () => {
    const stage = new RiskFilterStage();
    const result = await stage.execute({
      volume24hUsd: 100_000,
      atrPercent: 15,
      positionSizePct: 30,
      dailyPnl: -5000,
      openPositions: 10,
    });

    expect(result.data?.tier2).toBeDefined();
    expect(result.data?.tier2.factors).toBeDefined();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// ThesisStage
// ═══════════════════════════════════════════════════════════════════════════

describe('ThesisStage', () => {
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

  it('passes with valid thesis and BTC RSI', async () => {
    const stage = new ThesisStage(mockFetchCandles);
    const result = await stage.execute({
      prediction: {
        symbol: 'BTC/USDT',
        direction: 'LONG',
        numeric_confidence: 0.7,
        thesis_ttl: '120',
        created_at: new Date().toISOString(),
        invalidation_level: 45000,
        entry_zone_high: 51000,
        entry_zone_low: 49000,
        mfr_score: 0.3,
      },
      currentPrice: 50000,
    });

    expect(result.pass).toBeDefined();
    expect(result.data?.edgeResult).toBeDefined();
  }, 15000);

  it('fails on TTL expiry', async () => {
    const stage = new ThesisStage(mockFetchCandles);
    // 3 hours ago — uses ISO string without Z suffix (matches DB format)
    const pastDate = new Date(Date.now() - 3600000 * 3).toISOString();
    const result = await stage.execute({
      prediction: {
        symbol: 'BTC/USDT',
        direction: 'LONG',
        numeric_confidence: 0.7,
        thesis_ttl: '60',
        created_at: pastDate,
        invalidation_level: 45000,
      },
      currentPrice: 50000,
    });

    expect(result.pass).toBe(false);
    expect(result.reason).toContain('TTL expired');
  });

  it('fails on invalidation broken', async () => {
    const stage = new ThesisStage(mockFetchCandles);
    const result = await stage.execute({
      prediction: {
        symbol: 'BTC/USDT',
        direction: 'LONG',
        numeric_confidence: 0.7,
        thesis_ttl: '120',
        created_at: new Date().toISOString(),
        invalidation_level: 51000,
      },
      currentPrice: 50000,
    });

    expect(result.pass).toBe(false);
    expect(result.reason).toContain('Invalidation');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// EntryZoneStage
// ═══════════════════════════════════════════════════════════════════════════

describe('EntryZoneStage', () => {
  const mockFetchCandles = async (_symbol: string, _tf: string, _limit: number) => {
    return Array.from({ length: 100 }, (_, i) => ({
      close: 50000 + Math.sin(i / 10) * 1000,
      timestamp: Date.now() - (100 - i) * 3600000,
      open: 50000,
      high: 51000,
      low: 49000,
      volume: 1000,
    }));
  };

  it('passes when zone is already tight', async () => {
    const stage = new EntryZoneStage(mockFetchCandles);
    const result = await stage.execute({
      prediction: {
        symbol: 'BTC/USDT',
        direction: 'LONG',
        thesis_ttl: '120',
        created_at: new Date().toISOString(),
        entry_zone_high: 50100,
        entry_zone_low: 49900,
        timeframe: '1h',
      },
      currentPrice: 50000,
    });

    expect(result.pass).toBe(true);
  }, 15000);

  it('passes when no prediction (no-op)', async () => {
    const stage = new EntryZoneStage(mockFetchCandles);
    const result = await stage.execute({});

    expect(result.pass).toBe(true);
  });
});