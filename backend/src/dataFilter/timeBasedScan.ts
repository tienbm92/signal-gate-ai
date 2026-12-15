/**
 * Time-based Scan Interval — Determine scan frequency based on time of day (VN timezone).
 * Phase 3, Task 0.2 implementation.
 *
 * Used by:
 * - ScannerWorkerV3: adjust scanIntervalMs dynamically
 *
 * Time slots (Asia/Ho_Chi_Minh = UTC+7):
 * - Night   (21h-6h):  30 min — low volume, choppy market
 * - Morning (6h-14h):  10 min — high quality, aggressive scan
 * - Afternoon (14h-21h): 15 min — normal scan
 */

import { logInfo, logWarn } from '../observation/logger';

export interface TimeSlotConfig {
    hours: number[];
    intervalMs: number;
}

export interface TimeBasedScanConfig {
    night: TimeSlotConfig;
    morning: TimeSlotConfig;
    afternoon: TimeSlotConfig;
}

export interface ScanIntervalResult {
    intervalMs: number;
    slot: 'night' | 'morning' | 'afternoon';
}

/** Default time-based scan config */
export const DEFAULT_TIME_FILTER: TimeBasedScanConfig = {
    night:     { hours: [21, 22, 23, 0, 1, 2, 3, 4, 5], intervalMs: 1_800_000 },  // 30 min
    morning:   { hours: [6, 7, 8, 9, 10, 11, 12, 13],    intervalMs: 600_000 },   // 10 min
    afternoon: { hours: [14, 15, 16, 17, 18, 19, 20],    intervalMs: 900_000 },   // 15 min
};

/**
 * Get scan interval based on current time in the specified timezone.
 *
 * @param date — current Date object (usually new Date())
 * @param timezone — IANA timezone string (default: 'Asia/Ho_Chi_Minh')
 * @param config — optional custom time slot config (uses DEFAULT_TIME_FILTER if omitted)
 * @returns { intervalMs, slot } — scan interval in ms and current time slot name
 */
export function getTimeBasedScanInterval(
    date: Date = new Date(),
    timezone: string = 'Asia/Ho_Chi_Minh',
    config?: TimeBasedScanConfig,
): ScanIntervalResult {
    const timeConfig = config || DEFAULT_TIME_FILTER;

    // Get hour in the specified timezone
    const vnHour = getHourInTimezone(date, timezone);

    // Check each time slot
    if (timeConfig.night.hours.includes(vnHour)) {
        return { intervalMs: timeConfig.night.intervalMs, slot: 'night' };
    }
    if (timeConfig.morning.hours.includes(vnHour)) {
        return { intervalMs: timeConfig.morning.intervalMs, slot: 'morning' };
    }
    if (timeConfig.afternoon.hours.includes(vnHour)) {
        return { intervalMs: timeConfig.afternoon.intervalMs, slot: 'afternoon' };
    }

    // Fallback: should not happen with complete hour coverage
    logWarn(`[TimeBasedScan] Hour ${vnHour} not covered by any time slot — using afternoon default`);
    return { intervalMs: timeConfig.afternoon.intervalMs, slot: 'afternoon' };
}

/**
 * Get the hour (0-23) for a Date in the specified timezone.
 * Uses Intl.DateTimeFormat for reliable timezone conversion.
 */
function getHourInTimezone(date: Date, timezone: string): number {
    try {
        const formatter = new Intl.DateTimeFormat('en-US', {
            timeZone: timezone,
            hour: 'numeric',
            hour12: false,
        });
        const parts = formatter.formatToParts(date);
        const hourPart = parts.find(p => p.type === 'hour');
        if (!hourPart) {
            throw new Error('No hour part found');
        }
        return parseInt(hourPart.value, 10);
    } catch (err) {
        logWarn(`[TimeBasedScan] Failed to get hour for timezone ${timezone}: ${err instanceof Error ? err.message : String(err)} — falling back to UTC`);
        // Fallback to UTC hour
        return date.getUTCHours();
    }
}
