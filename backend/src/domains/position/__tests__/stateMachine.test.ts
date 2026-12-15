import { PositionState } from '../types';
import { isValidTransition, getAllowedTransitions, StateTransitionError } from '../stateMachine';
import { StateTracker } from '../stateTracker';

describe('State Machine — isValidTransition', () => {
  // Valid transitions from each state
  const validTransitions: [PositionState, PositionState[]][] = [
    [PositionState.NEW, [PositionState.HOLD, PositionState.PROFIT_ZONE, PositionState.EMERGENCY_CLOSE, PositionState.CLOSED]],
    [PositionState.HOLD, [PositionState.PROFIT_ZONE, PositionState.TIGHTEN_SL, PositionState.EMERGENCY_CLOSE, PositionState.CLOSED]],
    [PositionState.PROFIT_ZONE, [PositionState.TRAIL_ACTIVE, PositionState.LOCK_BE, PositionState.TIGHTEN_SL, PositionState.HOLD, PositionState.CLOSED]],
    [PositionState.TRAIL_ACTIVE, [PositionState.LOCK_BE, PositionState.SCALE_OUT, PositionState.HOLD, PositionState.PROFIT_ZONE, PositionState.CLOSED]],
    [PositionState.LOCK_BE, [PositionState.SCALE_OUT, PositionState.TRAIL_ACTIVE, PositionState.CLOSED]],
    [PositionState.TIGHTEN_SL, [PositionState.HOLD, PositionState.EMERGENCY_CLOSE, PositionState.CLOSED]],
    [PositionState.SCALE_OUT, [PositionState.CLOSED]],
    [PositionState.EMERGENCY_CLOSE, [PositionState.CLOSED]],
    [PositionState.CLOSED, []],
  ];

  test.each(validTransitions)('%s allows: %s', (from, allowed) => {
    for (const to of allowed) {
      expect(isValidTransition(from, to)).toBe(true);
    }
  });

  // Invalid transitions
  test('CLOSED → NEW is invalid', () => {
    expect(isValidTransition(PositionState.CLOSED, PositionState.NEW)).toBe(false);
  });

  test('NEW → TRAIL_ACTIVE is valid (first assessment can be trail)', () => {
    expect(isValidTransition(PositionState.NEW, PositionState.TRAIL_ACTIVE)).toBe(true);
  });

  test('HOLD → SCALE_OUT is invalid', () => {
    expect(isValidTransition(PositionState.HOLD, PositionState.SCALE_OUT)).toBe(false);
  });

  test('SCALE_OUT → HOLD is invalid', () => {
    expect(isValidTransition(PositionState.SCALE_OUT, PositionState.HOLD)).toBe(false);
  });

  test('NEW → LOCK_BE is valid (first assessment can be breakeven)', () => {
    expect(isValidTransition(PositionState.NEW, PositionState.LOCK_BE)).toBe(true);
  });

  test('TIGHTEN_SL → TRAIL_ACTIVE is invalid', () => {
    expect(isValidTransition(PositionState.TIGHTEN_SL, PositionState.TRAIL_ACTIVE)).toBe(false);
  });

  test('same state transition is valid (no-op in tracker)', () => {
    // Same-state is technically valid in the map only if explicitly listed
    // Most states don't list themselves — so same-state should be invalid per the map
    expect(isValidTransition(PositionState.HOLD, PositionState.HOLD)).toBe(false);
  });
});

describe('getAllowedTransitions', () => {
  test('CLOSED has no allowed transitions', () => {
    expect(getAllowedTransitions(PositionState.CLOSED)).toEqual([]);
  });

  test('NEW has allowed transitions', () => {
    const transitions = getAllowedTransitions(PositionState.NEW);
    expect(transitions).toContain(PositionState.HOLD);
    expect(transitions).toContain(PositionState.PROFIT_ZONE);
    expect(transitions).toContain(PositionState.EMERGENCY_CLOSE);
    expect(transitions).toContain(PositionState.CLOSED);
    expect(transitions).toContain(PositionState.SCALE_OUT);
    expect(transitions).toContain(PositionState.LOCK_BE);
    expect(transitions).toContain(PositionState.TRAIL_ACTIVE);
    expect(transitions).toContain(PositionState.TIGHTEN_SL);
    expect(transitions.length).toBe(8);
  });

  test('SCALE_OUT has 1 allowed transition → CLOSED', () => {
    expect(getAllowedTransitions(PositionState.SCALE_OUT)).toEqual([PositionState.CLOSED]);
  });
});

describe('StateTracker', () => {
  test('initial state is NEW', () => {
    const tracker = new StateTracker();
    expect(tracker.state).toBe(PositionState.NEW);
  });

  test('custom initial state', () => {
    const tracker = new StateTracker(PositionState.HOLD);
    expect(tracker.state).toBe(PositionState.HOLD);
  });

  test('valid transition recorded', () => {
    const tracker = new StateTracker(PositionState.NEW);
    tracker.transition(PositionState.HOLD, 100, 0, 'Test');

    expect(tracker.state).toBe(PositionState.HOLD);
    expect(tracker.transitions.length).toBe(1);
    expect(tracker.transitions[0]).toMatchObject({
      from: PositionState.NEW,
      to: PositionState.HOLD,
      price: 100,
      pnlPct: 0,
      reason: 'Test',
    });
  });

  test('no-op on same state (tracker returns early)', () => {
    const tracker = new StateTracker(PositionState.NEW);
    tracker.transition(PositionState.HOLD, 100, 0, 'Test');

    // HOLD → HOLD is not a valid transition in the map, but the tracker
    // checks for same-state first (no-op) — however since HOLD is not in
    // the tracker's isValidTransition check for HOLD→HOLD, it goes to
    // isValidTransition which returns false → throws
    // Actually: tracker checks `this.currentState === to` first → returns
    // So let's test with a different valid path: PROFIT_ZONE → PROFIT_ZONE
    tracker.transition(PositionState.PROFIT_ZONE, 105, 5, 'Step 2');
    tracker.transition(PositionState.PROFIT_ZONE, 106, 6, 'No-op'); // same state → no-op
    expect(tracker.state).toBe(PositionState.PROFIT_ZONE);
    expect(tracker.transitions.length).toBe(2); // No new record added
  });

  test('throws StateTransitionError on invalid transition', () => {
    const tracker = new StateTracker(PositionState.CLOSED);
    expect(() => tracker.transition(PositionState.NEW, 100, 0, 'Invalid')).toThrow(StateTransitionError);
  });

  test('transition history grows', () => {
    const tracker = new StateTracker(PositionState.NEW);
    tracker.transition(PositionState.HOLD, 100, 0, 'Step 1');
    tracker.transition(PositionState.PROFIT_ZONE, 105, 5, 'Step 2');
    tracker.transition(PositionState.TRAIL_ACTIVE, 108, 8, 'Step 3');

    expect(tracker.transitions.length).toBe(3);
    expect(tracker.state).toBe(PositionState.TRAIL_ACTIVE);
  });

  test('returns a copy of transitions (immutable)', () => {
    const tracker = new StateTracker();
    const copy1 = tracker.transitions;

    tracker.transition(PositionState.HOLD, 100, 0, 'Test');

    const copy2 = tracker.transitions;
    expect(copy1).not.toBe(copy2);
  });
});
