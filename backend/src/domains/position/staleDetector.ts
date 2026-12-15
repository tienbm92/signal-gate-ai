export function isStale(timeInPositionMin: number, pnlPct: number, config?: { stale_max_time_min?: number }): boolean {
  const maxTime = config?.stale_max_time_min ?? 120;
  return timeInPositionMin > maxTime && pnlPct <= 0;
}
