import { PatternCounter } from '../patternCounter';

describe('PatternCounter', () => {
  let counter: PatternCounter;

  beforeEach(() => {
    counter = new PatternCounter();
  });

  it('starts with no stats', () => {
    expect(counter.getStats()).toHaveLength(0);
  });

  it('detects and counts patterns from a trade', () => {
    // Trade that triggers QUICK_LOSS: hold < 15min, pnl < 0
    counter.analyzeTrade({
      pnlPct: -2,
      holdTimeMs: 10 * 60 * 1000,
      entryPrice: 100,
      mfrScore: 0.3,
      volumeRatio: 1,
    });

    const stats = counter.getStats();
    expect(stats).toHaveLength(1);
    expect(stats[0].pattern).toBe('quick_loss');
    expect(stats[0].occurrences).toBe(1);
    expect(stats[0].wins).toBe(0);
    expect(stats[0].losses).toBe(1);
    expect(stats[0].winRate).toBe(0);
    expect(stats[0].avgPnl).toBe(-2);
  });

  it('increments occurrences on repeated patterns', () => {
    counter.analyzeTrade({ pnlPct: -1, holdTimeMs: 5 * 60 * 1000, entryPrice: 100, mfrScore: 0.3, volumeRatio: 1 });
    counter.analyzeTrade({ pnlPct: -2, holdTimeMs: 10 * 60 * 1000, entryPrice: 100, mfrScore: 0.3, volumeRatio: 1 });
    counter.analyzeTrade({ pnlPct: -0.5, holdTimeMs: 8 * 60 * 1000, entryPrice: 100, mfrScore: 0.3, volumeRatio: 1 });

    const stats = counter.getStats();
    const quickLoss = stats.find(s => s.pattern === 'quick_loss');
    expect(quickLoss).toBeDefined();
    expect(quickLoss!.occurrences).toBe(3);
    expect(quickLoss!.losses).toBe(3);
  });

  it('calculates winRate correctly', () => {
    // 2 losses (trigger QUICK_LOSS)
    counter.analyzeTrade({ pnlPct: -1, holdTimeMs: 5 * 60 * 1000, entryPrice: 100, mfrScore: 0.3, volumeRatio: 1 });
    counter.analyzeTrade({ pnlPct: -2, holdTimeMs: 10 * 60 * 1000, entryPrice: 100, mfrScore: 0.3, volumeRatio: 1 });
    // 1 more loss (also triggers QUICK_LOSS)
    counter.analyzeTrade({ pnlPct: -0.5, holdTimeMs: 8 * 60 * 1000, entryPrice: 100, mfrScore: 0.3, volumeRatio: 1 });

    const stats = counter.getStats();
    const quickLoss = stats.find(s => s.pattern === 'quick_loss');
    expect(quickLoss).toBeDefined();
    expect(quickLoss!.occurrences).toBe(3);
    expect(quickLoss!.wins).toBe(0);
    expect(quickLoss!.losses).toBe(3);
    expect(quickLoss!.winRate).toBe(0);
  });

  it('activates patterns with winRate > 0.4 and occurrences >= 3', () => {
    // 3 wins, 1 loss → winRate = 0.75, occurrences = 4
    for (let i = 0; i < 3; i++) {
      counter.analyzeTrade({ pnlPct: 3, holdTimeMs: 20 * 60 * 1000, entryPrice: 100, mfrScore: 0.3, volumeRatio: 2.5 });
    }
    counter.analyzeTrade({ pnlPct: -1, holdTimeMs: 20 * 60 * 1000, entryPrice: 100, mfrScore: 0.3, volumeRatio: 2.5 });

    const active = counter.getActivePatterns();
    const volConfirm = active.find(s => s.pattern === 'volume_confirm_win');
    expect(volConfirm).toBeDefined();
    expect(volConfirm!.isActive).toBe(true);
  });

  it('does not activate patterns with too few occurrences', () => {
    counter.analyzeTrade({ pnlPct: 3, holdTimeMs: 20 * 60 * 1000, entryPrice: 100, mfrScore: 0.3, volumeRatio: 2.5 });
    counter.analyzeTrade({ pnlPct: 2, holdTimeMs: 20 * 60 * 1000, entryPrice: 100, mfrScore: 0.3, volumeRatio: 2.5 });

    const active = counter.getActivePatterns();
    expect(active.find(s => s.pattern === 'volume_confirm_win')).toBeUndefined();
  });

  it('loads and restores stats', () => {
    counter.loadStats([{
      pattern: 'quick_loss',
      occurrences: 10,
      wins: 4,
      losses: 6,
      winRate: 0.4,
      avgPnl: -1.5,
      lastSeen: '2026-01-01T00:00:00Z',
      isActive: false,
    }]);

    const stats = counter.getStats();
    expect(stats).toHaveLength(1);
    expect(stats[0].occurrences).toBe(10);
  });

  it('continues counting after loading stats', () => {
    counter.loadStats([{
      pattern: 'quick_loss',
      occurrences: 5,
      wins: 2,
      losses: 3,
      winRate: 0.4,
      avgPnl: -1.0,
      lastSeen: '2026-01-01T00:00:00Z',
      isActive: false,
    }]);

    counter.analyzeTrade({ pnlPct: -1, holdTimeMs: 5 * 60 * 1000, entryPrice: 100, mfrScore: 0.3, volumeRatio: 1 });

    const stats = counter.getStats();
    expect(stats[0].occurrences).toBe(6);
  });

  it('detects multiple patterns from a single trade', () => {
    // This trade triggers QUICK_LOSS, REGIME_MISMATCH (LONG in high risk), and MFR_REJECT_WIN
    counter.analyzeTrade({
      pnlPct: -3,
      holdTimeMs: 10 * 60 * 1000,
      entryPrice: 100,
      mfrScore: 0.8,
      direction: 'LONG',
      volumeRatio: 1,
    });

    const stats = counter.getStats();
    expect(stats).toHaveLength(3);
    expect(stats.map(s => s.pattern)).toContain('quick_loss');
    expect(stats.map(s => s.pattern)).toContain('regime_mismatch');
    expect(stats.map(s => s.pattern)).toContain('mfr_reject_win');
  });
});
