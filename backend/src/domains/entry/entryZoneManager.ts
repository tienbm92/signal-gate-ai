/**
 * Entry Zone Manager — Recalculates entry zones from S/R levels.
 *
 * Extracted from entryWorker.recalcEntryZoneFromSR().
 * Pure logic + async orchestrator with DI.
 */

import type { SRLevel } from '../../dataFilter/v2EntryLogic';

// ═══════════════════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════════════════

export interface EntryZoneRecalcInput {
    direction: 'LONG' | 'SHORT';
    currentPrice: number;
    entryZoneLow: number | null;
    entryZoneHigh: number | null;
    srLevels: SRLevel[];
    gateScore?: number;
    createdAt?: string;
    thesisTtl?: string | null;
    /** Score-driven zone buffer multiplier */
    zoneMultiplier?: number;
}

export interface EntryZoneRecalcResult {
    entryZoneLow?: number;
    entryZoneHigh?: number;
    recalculated: boolean;
    reason: string;
}

// ═══════════════════════════════════════════════════════════════════════════
// CONSTANTS
// ═══════════════════════════════════════════════════════════════════════════

const SR_BUFFER_BASE = 0.005; // 0.5%
const MAX_SR_DISTANCE = 0.03; // 3%
const MAX_ZONE_SPAN = 0.03; // 3%

// ═══════════════════════════════════════════════════════════════════════════
// PURE FUNCTION
// ═══════════════════════════════════════════════════════════════════════════

export function recalcEntryZoneFromSR(input: EntryZoneRecalcInput): EntryZoneRecalcResult {
    const { direction, currentPrice, srLevels, zoneMultiplier = 1.0 } = input;
    const SR_BUFFER = SR_BUFFER_BASE * zoneMultiplier;

    // Check if existing zone is valid
    const hasZone = input.entryZoneHigh != null && input.entryZoneLow != null;
    if (hasZone) {
        const zoneSpan = (input.entryZoneHigh! - input.entryZoneLow!) / currentPrice;
        if (zoneSpan <= MAX_ZONE_SPAN) {
            return { recalculated: false, reason: `Zone span ${(zoneSpan * 100).toFixed(1)}% <= ${(MAX_ZONE_SPAN * 100).toFixed(0)}% — valid` };
        }
    }

    if (srLevels.length === 0) {
        return { recalculated: false, reason: 'No S/R levels found' };
    }

    // Find nearest S/R level matching direction
    let nearestLevel: SRLevel | null = null;
    let minDistance = Infinity;

    for (const level of srLevels) {
        if (direction === 'LONG' && level.type === 'support') {
            if (level.price <= currentPrice) {
                const dist = (currentPrice - level.price) / currentPrice;
                if (dist < minDistance) {
                    minDistance = dist;
                    nearestLevel = level;
                }
            }
        } else if (direction === 'SHORT' && level.type === 'resistance') {
            if (level.price >= currentPrice) {
                const dist = (level.price - currentPrice) / currentPrice;
                if (dist < minDistance) {
                    minDistance = dist;
                    nearestLevel = level;
                }
            }
        }
    }

    if (!nearestLevel) {
        return { recalculated: false, reason: `No matching S/R level for ${direction} near current price` };
    }

    // Max distance cap
    const distanceToZone = direction === 'LONG'
        ? (currentPrice - nearestLevel.price) / currentPrice
        : (nearestLevel.price - currentPrice) / currentPrice;

    if (distanceToZone > MAX_SR_DISTANCE) {
        return {
            recalculated: false,
            reason: `S/R too far (${(distanceToZone * 100).toFixed(1)}% > ${(MAX_SR_DISTANCE * 100).toFixed(0)}%)`,
        };
    }

    // Calculate new zone
    let entryZoneLow: number;
    let entryZoneHigh: number;

    if (direction === 'LONG') {
        entryZoneLow = nearestLevel.price;
        entryZoneHigh = nearestLevel.price * (1 + SR_BUFFER);
    } else {
        entryZoneHigh = nearestLevel.price;
        entryZoneLow = nearestLevel.price * (1 - SR_BUFFER);
    }

    return {
        recalculated: true,
        entryZoneLow,
        entryZoneHigh,
        reason: `Recalculated from ${nearestLevel.type} @ ${nearestLevel.price.toFixed(6)} (distance: ${(distanceToZone * 100).toFixed(2)}%, multiplier: ${zoneMultiplier}x)`,
    };
}
