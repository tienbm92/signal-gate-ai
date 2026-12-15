/**
 * MFR adjustment for gate scores.
 * Source: docs/architecture/scoring-system/layer3-signal-quality.md
 */

export function applyMFRAdjustment(
    score: number,
    mfrLabel: 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH',
    adjustments: { low: number; moderate: number; elevated: number; high: number },
): number {
    const adj = adjustments[mfrLabel.toLowerCase() as keyof typeof adjustments];
    return Math.max(0, Math.min(10, score + adj));
}
