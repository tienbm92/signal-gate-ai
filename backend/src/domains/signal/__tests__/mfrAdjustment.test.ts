/**
 * Tests for MFR adjustment.
 */

import { applyMFRAdjustment } from '../mfrAdjustment.js';

describe('applyMFRAdjustment', () => {
    const adjustments = { low: 0, moderate: -0.5, elevated: -1.0, high: -2.0 };

    it('LOW: no adjustment', () => {
        const result = applyMFRAdjustment(7.5, 'LOW', adjustments);
        expect(result).toBe(7.5);
    });

    it('MODERATE: -0.5 adjustment', () => {
        const result = applyMFRAdjustment(7.5, 'MODERATE', adjustments);
        expect(result).toBe(7.0);
    });

    it('ELEVATED: -1.0 adjustment', () => {
        const result = applyMFRAdjustment(7.5, 'ELEVATED', adjustments);
        expect(result).toBe(6.5);
    });

    it('HIGH: -2.0 adjustment', () => {
        const result = applyMFRAdjustment(7.5, 'HIGH', adjustments);
        expect(result).toBe(5.5);
    });

    it('clamps minimum to 0', () => {
        const result = applyMFRAdjustment(1.0, 'HIGH', adjustments);
        expect(result).toBe(0);
    });

    it('clamps maximum to 10', () => {
        const result = applyMFRAdjustment(9.5, 'LOW', { ...adjustments, low: 1.0 });
        expect(result).toBe(10);
    });

    it('does not go below 0 from negative adjustment', () => {
        const result = applyMFRAdjustment(0.5, 'ELEVATED', adjustments);
        expect(result).toBe(0);
    });
});
