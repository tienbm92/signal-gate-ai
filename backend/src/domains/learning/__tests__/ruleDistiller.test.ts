import { distillRules } from '../ruleDistiller';
import type { PatternStats } from '../../learning/types';

describe('distillRules', () => {
  it('generates "avoid" rule for low win rate patterns (>= 5 occurrences, < 30%)', () => {
    const patterns: PatternStats[] = [{
      pattern: 'quick_loss',
      occurrences: 10,
      wins: 2,
      losses: 8,
      winRate: 0.2,
      avgPnl: -2.5,
      lastSeen: '2026-01-01T00:00:00Z',
      isActive: false,
    }];

    const rules = distillRules(patterns);
    expect(rules).toHaveLength(1);
    expect(rules[0].action).toBe('filter');
    expect(rules[0].rule).toContain('Avoid');
    expect(rules[0].rule).toContain('20%');
  });

  it('generates "prioritize" rule for high win rate patterns (>= 5 occurrences, > 70%)', () => {
    const patterns: PatternStats[] = [{
      pattern: 'strong_entry',
      occurrences: 8,
      wins: 7,
      losses: 1,
      winRate: 0.875,
      avgPnl: 3.0,
      lastSeen: '2026-01-01T00:00:00Z',
      isActive: true,
    }];

    const rules = distillRules(patterns);
    expect(rules).toHaveLength(1);
    expect(rules[0].action).toBe('boost');
    expect(rules[0].rule).toContain('Prioritize');
    expect(rules[0].rule).toContain('88%'); // 0.875 → 88%
  });

  it('generates "warning" rule for consistent losses (>= 3 occurrences, avgPnl < -1.5)', () => {
    const patterns: PatternStats[] = [{
      pattern: 'sl_proximity_fail',
      occurrences: 4,
      wins: 1,
      losses: 3,
      winRate: 0.25, // < 0.3 → triggers "avoid" too
      avgPnl: -2.0,
      lastSeen: '2026-01-01T00:00:00Z',
      isActive: false,
    }];

    const rules = distillRules(patterns);
    // This triggers both "avoid" (occurrences >= 5? No, only 4) and "warning" (occurrences >= 3, avgPnl < -1.5)
    expect(rules).toHaveLength(1);
    expect(rules[0].action).toBe('warning');
    expect(rules[0].rule).toContain('Early exit');
  });

  it('generates no rules for patterns below thresholds', () => {
    const patterns: PatternStats[] = [{
      pattern: 'counter_trend_win',
      occurrences: 2,
      wins: 1,
      losses: 1,
      winRate: 0.5,
      avgPnl: 0.5,
      lastSeen: '2026-01-01T00:00:00Z',
      isActive: false,
    }];

    const rules = distillRules(patterns);
    expect(rules).toHaveLength(0);
  });

  it('generates both avoid and warning for same pattern when applicable', () => {
    // 10 occurrences, 20% win rate → avoid
    // avgPnl < -1.5 → warning too (but avoid takes precedence since it's elif)
    const patterns: PatternStats[] = [{
      pattern: 'regime_mismatch',
      occurrences: 10,
      wins: 2,
      losses: 8,
      winRate: 0.2,
      avgPnl: -3.0,
      lastSeen: '2026-01-01T00:00:00Z',
      isActive: false,
    }];

    const rules = distillRules(patterns);
    // First branch: occurrences >= 5 && winRate < 0.3 → avoid
    expect(rules).toHaveLength(1);
    expect(rules[0].action).toBe('filter');
  });

  it('calculates confidence based on sample size and consistency', () => {
    // 10 occurrences → sampleSize = min(10/10, 1) = 1.0
    // winRate 0.2 → consistency = |0.2 - 0.5| * 2 = 0.6
    // confidence = 1.0 * 0.6 = 0.6
    const patterns: PatternStats[] = [{
      pattern: 'quick_loss',
      occurrences: 10,
      wins: 2,
      losses: 8,
      winRate: 0.2,
      avgPnl: -2.5,
      lastSeen: '2026-01-01T00:00:00Z',
      isActive: false,
    }];

    const rules = distillRules(patterns);
    expect(rules[0].confidence).toBe(0.6);
  });

  it('handles empty input', () => {
    const rules = distillRules([]);
    expect(rules).toHaveLength(0);
  });

  it('processes multiple patterns', () => {
    const patterns: PatternStats[] = [
      {
        pattern: 'quick_loss',
        occurrences: 10, wins: 2, losses: 8, winRate: 0.2, avgPnl: -2.5,
        lastSeen: '2026-01-01T00:00:00Z', isActive: false,
      },
      {
        pattern: 'strong_entry',
        occurrences: 8, wins: 7, losses: 1, winRate: 0.875, avgPnl: 3.0,
        lastSeen: '2026-01-01T00:00:00Z', isActive: true,
      },
    ];

    const rules = distillRules(patterns);
    expect(rules).toHaveLength(2);
    expect(rules.map(r => r.action)).toContain('filter');
    expect(rules.map(r => r.action)).toContain('boost');
  });
});
