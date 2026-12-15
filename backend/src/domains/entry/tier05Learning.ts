/**
 * Tier 0.5: Learning Context for L5 Entry Cascade.
 * Source: docs/architecture/scoring-system/layer5-entry-confirmation.md
 */

import type { DistilledRule } from '../learning/types.js';

export interface Tier05Input {
    signalType: string;
    mfrLabel: string;
    distilledRules: DistilledRule[];
}

export function tier05Learning(input: Tier05Input): { pass: boolean; reason: string } {
    const avoidRules = input.distilledRules.filter(r => r.action === 'filter');
    for (const rule of avoidRules) {
        if (rule.source.toLowerCase().includes(input.signalType.toLowerCase()) ||
            rule.source.toLowerCase().includes(input.mfrLabel.toLowerCase())) {
            return { pass: false, reason: `Learning filter: ${rule.rule}` };
        }
    }
    return { pass: true, reason: 'No learning-based filters against this setup' };
}
