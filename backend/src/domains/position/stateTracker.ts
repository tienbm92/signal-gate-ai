import { PositionState } from './types.js';
import { isValidTransition, StateTransitionError } from './stateMachine.js';

export interface StateTransitionRecord {
  from: PositionState;
  to: PositionState;
  timestamp: Date;
  price: number;
  pnlPct: number;
  reason: string;
}

export class StateTracker {
  private static readonly MAX_HISTORY_SIZE = 100;
  private currentState: PositionState;
  private history: StateTransitionRecord[] = [];

  constructor(initialState: PositionState = PositionState.NEW) {
    this.currentState = initialState;
  }

  get state(): PositionState { return this.currentState; }
  get transitions(): ReadonlyArray<StateTransitionRecord> { return [...this.history]; }

  transition(to: PositionState, price: number, pnlPct: number, reason: string): void {
    if (this.currentState === to) return; // No-op
    if (!isValidTransition(this.currentState, to)) {
      throw new StateTransitionError(this.currentState, to);
    }
    const record: StateTransitionRecord = {
      from: this.currentState,
      to,
      timestamp: new Date(),
      price,
      pnlPct,
      reason,
    };
    this.history.push(record);
    this.currentState = to;

    // FIX: Trim old history to prevent memory leak
    if (this.history.length > StateTracker.MAX_HISTORY_SIZE) {
      this.history = this.history.slice(-StateTracker.MAX_HISTORY_SIZE);
    }
  }
}
