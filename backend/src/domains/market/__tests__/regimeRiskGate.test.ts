/**
 * Regime Risk Gate Tests.
 */

import { regimeRiskGateFromMarket } from '../regimeRiskGate.js';
import type { AlignmentResult } from '../../decision/signalAlignment.js';

describe('regimeRiskGateFromMarket', () => {
  it('HIGH + WEAK → SKIP', () => {
    expect(regimeRiskGateFromMarket('HIGH', 'WEAK')).toBe('SKIP');
  });

  it('HIGH + SKIP → SKIP', () => {
    expect(regimeRiskGateFromMarket('HIGH', 'SKIP')).toBe('SKIP');
  });

  it('HIGH + STRONG alignment (LONG) → PROCEED', () => {
    expect(regimeRiskGateFromMarket('HIGH', 'LONG')).toBe('PROCEED');
    expect(regimeRiskGateFromMarket('HIGH', 'SHORT')).toBe('PROCEED');
  });

  it('HIGH + CONFLICT → PROCEED', () => {
    expect(regimeRiskGateFromMarket('HIGH', 'CONFLICT')).toBe('PROCEED');
  });

  it('MODERATE + any → PROCEED', () => {
    const alignments: AlignmentResult[] = ['LONG', 'SHORT', 'WEAK', 'CONFLICT', 'SKIP'];
    for (const a of alignments) {
      expect(regimeRiskGateFromMarket('MODERATE', a)).toBe('PROCEED');
    }
  });

  it('LOW + any → PROCEED', () => {
    const alignments: AlignmentResult[] = ['LONG', 'SHORT', 'WEAK', 'CONFLICT', 'SKIP'];
    for (const a of alignments) {
      expect(regimeRiskGateFromMarket('LOW', a)).toBe('PROCEED');
    }
  });

  it('ELEVATED + any → PROCEED', () => {
    const alignments: AlignmentResult[] = ['LONG', 'SHORT', 'WEAK', 'CONFLICT', 'SKIP'];
    for (const a of alignments) {
      expect(regimeRiskGateFromMarket('ELEVATED', a)).toBe('PROCEED');
    }
  });
});
