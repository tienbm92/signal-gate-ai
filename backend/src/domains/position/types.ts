/**
 * Position domain types.
 * Source: docs/architecture/domains/position.md
 */

// ─── Position State ───────────────────────────────────────────────────────

export enum PositionState {
    NEW = 'NEW',
    HOLD = 'HOLD',
    PROFIT_ZONE = 'PROFIT_ZONE',
    TRAIL_ACTIVE = 'TRAIL_ACTIVE',
    LOCK_BE = 'LOCK_BE',
    TIGHTEN_SL = 'TIGHTEN_SL',
    SCALE_OUT = 'SCALE_OUT',
    EMERGENCY_CLOSE = 'EMERGENCY_CLOSE',
    RECOVERED = 'RECOVERED',
    CLOSED = 'CLOSED',
}

// ─── Position Action Type ─────────────────────────────────────────────────

export enum PositionActionType {
    KEEP = 'KEEP',
    TRAIL = 'TRAIL',
    ADJUST_SL = 'ADJUST_SL',
    EMERGENCY_CLOSE = 'EMERGENCY_CLOSE',
    SCALE_OUT = 'SCALE_OUT',
}

// ─── Position Action ──────────────────────────────────────────────────────

export interface PositionAction {
    symbol: string;
    state: PositionState;
    action: PositionActionType;
    newStopLoss?: number;
    closeSize?: number;         // For scale out (0-1)
    pnlPct: number;
    peakPnl: number;
    drawdown: number;
    timeInPosition: number;     // Minutes
    reasoning: string;
}

// ─── PnL Zone ─────────────────────────────────────────────────────────────

export interface PnlZone {
    zone: 'EMERGENCY' | 'LOSS' | 'BREAK_EVEN' | 'PROFIT_SMALL' | 'PROFIT_MEDIUM' | 'PROFIT_LARGE';
    pnlRange: string;
    urgency: 'IMMEDIATE' | 'MONITOR' | 'LOW' | 'MEDIUM' | 'HIGH' | 'VERY_HIGH';
}

// ─── Drawdown Level ───────────────────────────────────────────────────────

export interface DrawdownLevel {
    level: 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';
    drawdownPct: number;
}
