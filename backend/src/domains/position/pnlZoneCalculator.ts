import { PositionConfig } from './config.js';

export type PnlZoneLabel = 'EMERGENCY' | 'LOSS' | 'BREAK_EVEN' | 'PROFIT_SMALL' | 'PROFIT_MEDIUM' | 'PROFIT_LARGE';

export function calculatePnlZone(pnlPct: number, config?: PositionConfig['states']): PnlZoneLabel {
  const emergency = config?.emergency_close_pnl_pct ?? -3.0;
  const profitZone = config?.profit_zone_min_pct ?? 2.0;

  if (pnlPct < emergency) return 'EMERGENCY';
  if (pnlPct < 0) return 'LOSS';
  if (pnlPct < profitZone) return 'BREAK_EVEN';
  if (pnlPct < 5) return 'PROFIT_SMALL';
  if (pnlPct < 10) return 'PROFIT_MEDIUM';
  return 'PROFIT_LARGE';
}

export function calculatePnlPct(entryPrice: number, currentPrice: number, side: 'LONG' | 'SHORT', leverage: number): number {
  if (entryPrice <= 0 || currentPrice <= 0) return 0;
  if (side === 'LONG') {
    return ((currentPrice - entryPrice) / entryPrice) * leverage * 100;
  } else {
    return ((entryPrice - currentPrice) / entryPrice) * leverage * 100;
  }
}
