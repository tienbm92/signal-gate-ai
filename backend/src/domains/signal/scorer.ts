/**
 * Weighted Sum calculator for gate scoring.
 * Source: docs/architecture/scoring-system/layer3-signal-quality.md
 */

export function calculateWeightedSum(
    evidenceScores: Array<{ score: number; weight: number }>,
): number {
    // Score = Sum(w_i x score_i) / Sum(w_i) -> scale to 0-10
    let totalWeight = 0;
    let weightedScore = 0;
    for (const e of evidenceScores) {
        totalWeight += e.weight;
        weightedScore += e.weight * e.score;
    }
    if (totalWeight === 0) return 0;
    return Math.round((weightedScore / totalWeight) * 10) / 10; // Round to 1 decimal
}
