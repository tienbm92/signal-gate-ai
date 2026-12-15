/**
 * Position State Machine — Explicit state transitions per position
 *
 * Spec: docs/architecture/domains/position.md
 *        docs/architecture/scoring-system/layer6-position-management.md
 *
 * States: NEW → HOLD → PROFIT_ZONE → TRAIL_ACTIVE → LOCK_BE → SCALE_OUT → CLOSED
 *           ↓      ↓        ↓              ↓
 *           EMERGENCY_CLOSE  TIGHTEN_SL
 */

import { logInfo, logWarn } from '../observation/logger';
import { getExitThresholds, getExitThresholdsByLeverage, type ExitThresholds } from '../config/exitThresholdResolver';

export enum PositionState {
    NEW = 'NEW',
    HOLD = 'HOLD',
    PROFIT_ZONE = 'PROFIT_ZONE',
    TRAIL_ACTIVE = 'TRAIL_ACTIVE',
    LOCK_BE = 'LOCK_BE',
    TIGHTEN_SL = 'TIGHTEN_SL',
    SCALE_OUT = 'SCALE_OUT',
    EMERGENCY_CLOSE = 'EMERGENCY_CLOSE',
    CLOSED = 'CLOSED',
}

export interface PositionStateInput {
    pnlPct: number;
    drawdownFromPeak: number;
    timeInMin: number;
    breakevenSet: boolean;
    currentState: string;
    /** Gate score at entry (0-10 scale). Drives dynamic thresholds. */
    gateScoreAtEntry?: number;
    /** Leverage — used as fallback when gateScore unavailable */
    leverage?: number;
}

export interface PositionStateResult {
    state: PositionState;
    action: PositionAction;
    transitioned: boolean;
    previousState: string;
}

export type PositionAction =
    | 'KEEP'
    | 'TRAIL'
    | 'ADJUST_SL'
    | 'EMERGENCY_CLOSE'
    | 'SCALE_OUT'
    | 'BREAKEVEN'
    | 'MONITOR';

/** Valid state transitions per spec docs */
const VALID_TRANSITIONS: Record<PositionState, PositionState[]> = {
    [PositionState.NEW]: [
        PositionState.HOLD,
        PositionState.PROFIT_ZONE,
        PositionState.EMERGENCY_CLOSE,
    ],
    [PositionState.HOLD]: [
        PositionState.PROFIT_ZONE,
        PositionState.TIGHTEN_SL,
        PositionState.EMERGENCY_CLOSE,
    ],
    [PositionState.PROFIT_ZONE]: [
        PositionState.TRAIL_ACTIVE,
        PositionState.LOCK_BE,
        PositionState.TIGHTEN_SL,
        PositionState.EMERGENCY_CLOSE,
        PositionState.SCALE_OUT,
        PositionState.HOLD,
    ],
    [PositionState.TRAIL_ACTIVE]: [
        PositionState.LOCK_BE,
        PositionState.HOLD,
        PositionState.EMERGENCY_CLOSE,
        PositionState.SCALE_OUT,
        PositionState.TIGHTEN_SL,
    ],
    [PositionState.LOCK_BE]: [
        PositionState.TRAIL_ACTIVE,
        PositionState.SCALE_OUT,
        PositionState.EMERGENCY_CLOSE,
        PositionState.TIGHTEN_SL,
    ],
    [PositionState.TIGHTEN_SL]: [
        PositionState.HOLD,
        PositionState.PROFIT_ZONE,
        PositionState.EMERGENCY_CLOSE,
    ],
    [PositionState.SCALE_OUT]: [
        PositionState.CLOSED,
        PositionState.TRAIL_ACTIVE,
        PositionState.EMERGENCY_CLOSE,
    ],
    [PositionState.EMERGENCY_CLOSE]: [PositionState.CLOSED],
    [PositionState.CLOSED]: [],
};

const ACTION_MAP: Record<PositionState, PositionAction> = {
    [PositionState.NEW]: 'MONITOR',
    [PositionState.HOLD]: 'MONITOR',
    [PositionState.PROFIT_ZONE]: 'MONITOR',
    [PositionState.TRAIL_ACTIVE]: 'TRAIL',
    [PositionState.LOCK_BE]: 'BREAKEVEN',
    [PositionState.TIGHTEN_SL]: 'ADJUST_SL',
    [PositionState.SCALE_OUT]: 'SCALE_OUT',
    [PositionState.EMERGENCY_CLOSE]: 'EMERGENCY_CLOSE',
    [PositionState.CLOSED]: 'KEEP',
};

export class PositionStateMachine {
    /**
     * Resolve score-driven thresholds for this position.
     */
    private resolveThresholds(input: PositionStateInput): ExitThresholds {
        const score = input.gateScoreAtEntry;
        if (score !== undefined && score !== null && score > 0) {
            return getExitThresholds(score);
        }
        // Fallback: leverage-based
        const lev = input.leverage ?? 2;
        return getExitThresholdsByLeverage(lev);
    }

    /**
     * Determine current state based on PnL + drawdown + time per decision matrix spec.
     * Phase 2: Uses score-driven thresholds from exitThresholdResolver.
     */
    determineState(input: PositionStateInput): PositionState {
        const { pnlPct, drawdownFromPeak, timeInMin, breakevenSet } = input;
        const t = this.resolveThresholds(input);

        // EMERGENCY_CLOSE: PnL < emergencySlPct (score-driven, e.g. -8% to -4%)
        if (pnlPct < t.emergencySlPct) {
            return PositionState.EMERGENCY_CLOSE;
        }

        // LOSS zone: emergencySlPct → 0%
        if (pnlPct < 0) {
            if (timeInMin > t.tightenSlTimeMin) {
                return PositionState.TIGHTEN_SL;
            }
            return PositionState.HOLD;
        }

        // BREAK_EVEN zone: 0% → 2%
        if (pnlPct < 2.0) {
            if (drawdownFromPeak > 0.50) {
                return breakevenSet ? PositionState.HOLD : PositionState.HOLD;
            }
            return PositionState.HOLD;
        }

        // PROFIT_SMALL: 2% → 5%
        if (pnlPct < 5.0) {
            if (drawdownFromPeak >= 0.30 && drawdownFromPeak <= 0.50) {
                return PositionState.TRAIL_ACTIVE;
            }
            return PositionState.HOLD;
        }

        // PROFIT_MEDIUM: 5% → 10%
        if (pnlPct < 10.0) {
            if (timeInMin > t.lockBeMinTimeMin) {
                return PositionState.LOCK_BE;
            }
            return PositionState.PROFIT_ZONE;
        }

        // PROFIT_LARGE: > 10%
        if (drawdownFromPeak < 0.20 && timeInMin > t.scaleOutMinTimeMin) {
            return PositionState.SCALE_OUT;
        }

        return PositionState.TRAIL_ACTIVE;
    }

    /**
     * Validate if a state transition is legal per spec.
     */
    isValidTransition(from: PositionState, to: PositionState): boolean {
        const allowed = VALID_TRANSITIONS[from];
        if (!allowed) return false;
        return allowed.includes(to);
    }

    /**
     * Get recommended action for a given state.
     */
    getActionForState(state: PositionState): PositionAction {
        return ACTION_MAP[state] ?? 'MONITOR';
    }

    /**
     * Full state evaluation: determine state, validate transition, return result.
     */
    evaluate(input: PositionStateInput): PositionStateResult {
        const newState = this.determineState(input);
        const currentState = input.currentState as PositionState;
        const transitioned = newState !== currentState;

        if (transitioned) {
            const valid = this.isValidTransition(currentState, newState);
            if (!valid) {
                logWarn(
                    `[StateMachine] Invalid transition: ${currentState} → ${newState} for ${input.pnlPct.toFixed(2)}% PnL`,
                );
            }
        }

        return {
            state: newState,
            action: this.getActionForState(newState),
            transitioned,
            previousState: currentState,
        };
    }
}
