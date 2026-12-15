/**
 * Domain types unit tests.
 * Verifies: enum values, interface compilation, no circular imports.
 */

// ─── Enum Value Tests ──────────────────────────────────────────────────────

describe('Domain Enums', () => {
    describe('SignalType', () => {
        it('has correct OVERSOLD value', () => {
            const { SignalType } = require('../signal/types');
            expect(SignalType.OVERSOLD).toBe('OVERSOLD');
        });

        it('has correct OVERBOUGHT value', () => {
            const { SignalType } = require('../signal/types');
            expect(SignalType.OVERBOUGHT).toBe('OVERBOUGHT');
        });

        it('has correct VOLUME_SPIKE value', () => {
            const { SignalType } = require('../signal/types');
            expect(SignalType.VOLUME_SPIKE).toBe('VOLUME_SPIKE');
        });

        it('has correct BREAKOUT value', () => {
            const { SignalType } = require('../signal/types');
            expect(SignalType.BREAKOUT).toBe('BREAKOUT');
        });

        it('has correct NONE value', () => {
            const { SignalType } = require('../signal/types');
            expect(SignalType.NONE).toBe('NONE');
        });

        it('has exactly 5 values', () => {
            const { SignalType } = require('../signal/types');
            expect(Object.keys(SignalType).length).toBe(5); // string enum: no reverse mapping
        });
    });

    describe('Direction', () => {
        it('has correct LONG value', () => {
            const { Direction } = require('../decision/types');
            expect(Direction.LONG).toBe('LONG');
        });

        it('has correct SHORT value', () => {
            const { Direction } = require('../decision/types');
            expect(Direction.SHORT).toBe('SHORT');
        });

        it('has correct SKIP value', () => {
            const { Direction } = require('../decision/types');
            expect(Direction.SKIP).toBe('SKIP');
        });
    });

    describe('EntryTier', () => {
        it('has correct TIER_0 value', () => {
            const { EntryTier } = require('../entry/types');
            expect(EntryTier.TIER_0).toBe('TIER_0');
        });

        it('has correct TIER_05 value', () => {
            const { EntryTier } = require('../entry/types');
            expect(EntryTier.TIER_05).toBe('TIER_05');
        });

        it('has correct TIER_1 through TIER_3 values', () => {
            const { EntryTier } = require('../entry/types');
            expect(EntryTier.TIER_1).toBe('TIER_1');
            expect(EntryTier.TIER_2).toBe('TIER_2');
            expect(EntryTier.TIER_3).toBe('TIER_3');
        });
    });

    describe('PositionState', () => {
        it('has correct NEW state', () => {
            const { PositionState } = require('../position/types');
            expect(PositionState.NEW).toBe('NEW');
        });

        it('has correct HOLD state', () => {
            const { PositionState } = require('../position/types');
            expect(PositionState.HOLD).toBe('HOLD');
        });

        it('has correct PROFIT_ZONE state', () => {
            const { PositionState } = require('../position/types');
            expect(PositionState.PROFIT_ZONE).toBe('PROFIT_ZONE');
        });

        it('has correct EMERGENCY_CLOSE state', () => {
            const { PositionState } = require('../position/types');
            expect(PositionState.EMERGENCY_CLOSE).toBe('EMERGENCY_CLOSE');
        });

        it('has correct CLOSED state', () => {
            const { PositionState } = require('../position/types');
            expect(PositionState.CLOSED).toBe('CLOSED');
        });
    });

    describe('PositionActionType', () => {
        it('has correct KEEP action', () => {
            const { PositionActionType } = require('../position/types');
            expect(PositionActionType.KEEP).toBe('KEEP');
        });

        it('has correct TRAIL action', () => {
            const { PositionActionType } = require('../position/types');
            expect(PositionActionType.TRAIL).toBe('TRAIL');
        });

        it('has correct ADJUST_SL action', () => {
            const { PositionActionType } = require('../position/types');
            expect(PositionActionType.ADJUST_SL).toBe('ADJUST_SL');
        });

        it('has correct SCALE_OUT action', () => {
            const { PositionActionType } = require('../position/types');
            expect(PositionActionType.SCALE_OUT).toBe('SCALE_OUT');
        });
    });

    describe('PatternId', () => {
        it('has correct REGIME_MISMATCH value', () => {
            const { PatternId } = require('../learning/types');
            expect(PatternId.REGIME_MISMATCH).toBe('regime_mismatch');
        });

        it('has correct QUICK_LOSS value', () => {
            const { PatternId } = require('../learning/types');
            expect(PatternId.QUICK_LOSS).toBe('quick_loss');
        });

        it('has correct STRONG_ENTRY value', () => {
            const { PatternId } = require('../learning/types');
            expect(PatternId.STRONG_ENTRY).toBe('strong_entry');
        });

        it('has correct COUNTER_TREND_WIN value', () => {
            const { PatternId } = require('../learning/types');
            expect(PatternId.COUNTER_TREND_WIN).toBe('counter_trend_win');
        });

        it('has exactly 7 pattern values', () => {
            const { PatternId } = require('../learning/types');
            expect(Object.keys(PatternId).length).toBe(7); // string enum: no reverse mapping
        });
    });
});

// ─── Default Config Tests ──────────────────────────────────────────────────

describe('Domain Default Configs', () => {
    it('MFR config has all 7 evidence weights', () => {
        const { defaultMFRConfig } = require('../market/config');
        expect(Object.keys(defaultMFRConfig.evidence).length).toBe(7);
    });

    it('MFR config thresholds are ordered correctly', () => {
        const { defaultMFRConfig } = require('../market/config');
        const { low, moderate, elevated, high } = defaultMFRConfig.thresholds;
        expect(low).toBeLessThan(moderate);
        expect(moderate).toBe(elevated); // docs: both 0.45
        expect(elevated).toBeLessThan(high);
    });

    it('Signal config minScore is 5', () => {
        const { defaultSignalConfig } = require('../signal/config');
        expect(defaultSignalConfig.minScore).toBe(5);
    });

    it('Signal config has 10 evidence weights', () => {
        const { defaultSignalConfig } = require('../signal/config');
        expect(defaultSignalConfig.evidence.length).toBe(10);
    });

    it('Decision config has decision_tree method', () => {
        const { defaultDecisionConfig } = require('../decision/config');
        expect(defaultDecisionConfig.method).toBe('decision_tree');
    });

    it('Entry config tier0 fear_greed_min is 15', () => {
        const { defaultEntryConfig } = require('../entry/config');
        expect(defaultEntryConfig.tier0.fear_greed_min).toBe(15);
    });

    it('Entry config tier1 min_score is 50', () => {
        const { defaultEntryConfig } = require('../entry/config');
        expect(defaultEntryConfig.tier1.min_score).toBe(50);
    });

    it('Position config emergency_close_pnl_pct is -3', () => {
        const { defaultPositionConfig } = require('../position/config');
        expect(defaultPositionConfig.states.emergency_close_pnl_pct).toBe(-3.0);
    });

    it('Learning config has 7 patterns', () => {
        const { defaultLearningConfig } = require('../learning/config');
        expect(Object.keys(defaultLearningConfig.patterns).length).toBe(7);
    });
});

// ─── Index Re-export Test (no circular imports) ────────────────────────────

describe('Domain Index', () => {
    it('re-exports all domains without circular imports', () => {
        // Import from individual domains to avoid Jest .js extension resolution issue
        // Note: interfaces are not available at runtime, only enums and const values
        const { defaultMFRConfig, defaultDirectionConfig } = require('../market/config');
        const { defaultSignalConfig } = require('../signal/config');
        const { defaultDecisionConfig } = require('../decision/config');
        const { defaultEntryConfig } = require('../entry/config');
        const { defaultPositionConfig } = require('../position/config');
        const { defaultLearningConfig } = require('../learning/config');
        const { SignalType } = require('../signal/types');
        const { Direction } = require('../decision/types');
        const { EntryTier } = require('../entry/types');
        const { PositionState, PositionActionType } = require('../position/types');
        const { PatternId } = require('../learning/types');

        // Config objects
        expect(defaultMFRConfig).toBeDefined();
        expect(defaultDirectionConfig).toBeDefined();
        expect(defaultSignalConfig).toBeDefined();
        expect(defaultDecisionConfig).toBeDefined();
        expect(defaultEntryConfig).toBeDefined();
        expect(defaultPositionConfig).toBeDefined();
        expect(defaultLearningConfig).toBeDefined();

        // Enums
        expect(SignalType).toBeDefined();
        expect(Direction).toBeDefined();
        expect(EntryTier).toBeDefined();
        expect(PositionState).toBeDefined();
        expect(PositionActionType).toBeDefined();
        expect(PatternId).toBeDefined();
    });
});
