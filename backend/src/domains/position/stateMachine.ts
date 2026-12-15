import { PositionState } from './types.js';

// Allowed transitions map
const ALLOWED_TRANSITIONS: Map<PositionState, Set<PositionState>> = new Map([
  [PositionState.NEW, new Set([
    PositionState.HOLD, PositionState.PROFIT_ZONE, PositionState.EMERGENCY_CLOSE, PositionState.CLOSED,
    PositionState.SCALE_OUT, PositionState.LOCK_BE, PositionState.TRAIL_ACTIVE, PositionState.TIGHTEN_SL,
  ])],
  [PositionState.HOLD, new Set([
    PositionState.PROFIT_ZONE, PositionState.TRAIL_ACTIVE, PositionState.LOCK_BE, PositionState.TIGHTEN_SL, PositionState.EMERGENCY_CLOSE, PositionState.CLOSED
  ])],
  [PositionState.PROFIT_ZONE, new Set([
    PositionState.TRAIL_ACTIVE, PositionState.LOCK_BE, PositionState.TIGHTEN_SL, PositionState.HOLD, PositionState.CLOSED
  ])],
  [PositionState.TRAIL_ACTIVE, new Set([
    PositionState.LOCK_BE, PositionState.SCALE_OUT, PositionState.HOLD, PositionState.PROFIT_ZONE, PositionState.CLOSED
  ])],
  [PositionState.LOCK_BE, new Set([
    PositionState.SCALE_OUT, PositionState.TRAIL_ACTIVE, PositionState.CLOSED
  ])],
  [PositionState.TIGHTEN_SL, new Set([
    PositionState.HOLD, PositionState.EMERGENCY_CLOSE, PositionState.CLOSED
  ])],
  [PositionState.SCALE_OUT, new Set([
    PositionState.CLOSED
  ])],
  [PositionState.RECOVERED, new Set([
    PositionState.HOLD, PositionState.PROFIT_ZONE, PositionState.TRAIL_ACTIVE, PositionState.TIGHTEN_SL, PositionState.EMERGENCY_CLOSE, PositionState.CLOSED, PositionState.SCALE_OUT, PositionState.LOCK_BE,
  ])],
  [PositionState.EMERGENCY_CLOSE, new Set([
    PositionState.CLOSED
  ])],
  [PositionState.CLOSED, new Set([])], // Terminal state
]);

export function isValidTransition(from: PositionState, to: PositionState): boolean {
  const allowed = ALLOWED_TRANSITIONS.get(from);
  return allowed?.has(to) ?? false;
}

export function getAllowedTransitions(from: PositionState): PositionState[] {
  return Array.from(ALLOWED_TRANSITIONS.get(from) ?? []);
}

export class StateTransitionError extends Error {
  constructor(from: PositionState, to: PositionState) {
    super(`Invalid transition: ${from} → ${to}. Allowed: ${getAllowedTransitions(from).join(', ') || 'none (terminal)'}`);
    this.name = 'StateTransitionError';
  }
}
