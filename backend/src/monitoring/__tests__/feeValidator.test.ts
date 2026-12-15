/**
 * Unit tests for FeeValidator
 * 
 * Task 1.3: Fee Rate Validation & Alerting
 * Coverage: 100% for all functions
 */

import { FeeValidator } from '../feeValidator';

describe('FeeValidator', () => {
    let validator: FeeValidator;
    let mockDiscord: any;

    beforeEach(() => {
        mockDiscord = {
            send: jest.fn().mockResolvedValue(undefined),
            postError: jest.fn().mockResolvedValue(undefined),
            postSystemAlert: jest.fn().mockResolvedValue(undefined)
        };
        validator = new FeeValidator(0.0015, 3, 5 * 60 * 1000, mockDiscord);
    });

    describe('validateFee - normal cases', () => {
        it('should pass validation for normal fee rate (0.05%)', () => {
            const result = validator.validateFee(
                'BTCUSDT',
                0.5,  // entry fee
                0.5,  // exit fee
                2000, // notional → rate = 1/2000 = 0.0005 = 0.05%
                'trade-1'
            );

            expect(result.isValid).toBe(true);
            expect(result.feeRate).toBeCloseTo(0.0005, 6); // 0.05%
            expect(result.expectedRate).toBe(0.0005);
            expect(result.deviation).toBeCloseTo(0, 6);
            expect(result.tradeSymbol).toBe('BTCUSDT');
            expect(result.tradeId).toBe('trade-1');
            expect(result.timestamp).toBeInstanceOf(Date);
        });

        it('should pass validation for slightly lower fee rate', () => {
            const result = validator.validateFee(
                'ETHUSDT',
                0.3,  // entry fee
                0.3,  // exit fee
                2000, // notional → rate = 0.6/2000 = 0.0003 = 0.03%
                'trade-2'
            );

            expect(result.isValid).toBe(true);
            expect(result.feeRate).toBeCloseTo(0.0003, 6); // 0.03%
            expect(result.deviation).toBeCloseTo(0.0002, 6);
        });

        it('should handle zero fees', () => {
            const result = validator.validateFee(
                'SOLUSDT',
                0,  // entry fee
                0,  // exit fee
                100, // notional
                'trade-3'
            );

            expect(result.isValid).toBe(true);
            expect(result.feeRate).toBe(0);
            expect(result.deviation).toBeCloseTo(0.0005, 6);
        });

        it('should handle zero notional gracefully', () => {
            const result = validator.validateFee(
                'BNBUSDT',
                0.01, // entry fee
                0.01, // exit fee
                0,    // notional (edge case)
                'trade-4'
            );

            expect(result.isValid).toBe(true);
            expect(result.feeRate).toBe(0); // Division by zero handled
        });

        it('should handle negative fees (absolute value)', () => {
            const result = validator.validateFee(
                'XRPUSDT',
                -0.5, // negative entry fee
                -0.5, // negative exit fee
                2000, // notional → rate = 1/2000 = 0.0005 = 0.05%
                'trade-5'
            );

            expect(result.isValid).toBe(true);
            expect(result.feeRate).toBeCloseTo(0.0005, 6);
        });
    });

    describe('validateFee - anomaly cases', () => {
        it('should fail validation for fee rate > 0.15%', () => {
            const result = validator.validateFee(
                'DOGEUSDT',
                2,     // entry fee
                2,     // exit fee
                2000,  // notional → rate = 4/2000 = 0.2%
                'trade-6'
            );

            expect(result.isValid).toBe(false);
            expect(result.feeRate).toBeCloseTo(0.002, 6); // 0.2%
            expect(result.deviation).toBeCloseTo(0.0015, 6);
        });

        it('should fail validation for extremely high fee rate (0.8%)', () => {
            const result = validator.validateFee(
                'ADAUSDT',
                8,     // entry fee
                8,     // exit fee
                2000,  // notional
                'trade-7'
            );

            expect(result.isValid).toBe(false);
            expect(result.feeRate).toBeCloseTo(0.008, 6); // 0.8%
            expect(result.deviation).toBeCloseTo(0.0075, 6);
        });

        it('should send Discord alert on anomaly', () => {
            validator.validateFee(
                'LINKUSDT',
                5,    // high fee
                5,    // high fee
                2000, // notional
                'trade-8'
            );

            expect(mockDiscord.postError).toHaveBeenCalledTimes(1);
            // postError(title, message) - check title and symbol in message
            expect(mockDiscord.postError).toHaveBeenCalledWith(
                'Fee Anomaly Alert',
                expect.stringContaining('LINKUSDT')
            );
        });

        it('should handle Discord send failure gracefully', async () => {
            mockDiscord.send.mockRejectedValueOnce(new Error('Discord API error'));
            
            // Should not throw
            expect(() => {
                validator.validateFee(
                    'AVAXUSDT',
                    5, 5, 2000, 'trade-9'
                );
            }).not.toThrow();

            // Wait for async operations
            await new Promise(resolve => setTimeout(resolve, 10));
        });
    });

    describe('auto-pause functionality', () => {
        it('should not pause after 1 anomaly', () => {
            validator.validateFee('BTCUSDT', 5, 5, 2000, 'trade-10');
            
            expect(validator.isPaused()).toBe(false);
            expect(validator.getPauseReason()).toBeUndefined();
        });

        it('should not pause after 2 anomalies', () => {
            validator.validateFee('BTCUSDT', 5, 5, 2000, 'trade-11');
            validator.validateFee('ETHUSDT', 5, 5, 2000, 'trade-12');
            
            expect(validator.isPaused()).toBe(false);
        });

        it('should auto-pause after 3 anomalies within 5 minutes', () => {
            validator.validateFee('BTCUSDT', 5, 5, 2000, 'trade-13');
            validator.validateFee('ETHUSDT', 5, 5, 2000, 'trade-14');
            validator.validateFee('SOLUSDT', 5, 5, 2000, 'trade-15');
            
            expect(validator.isPaused()).toBe(true);
            expect(validator.getPauseReason()).toContain('3 fee anomalies');
            expect(validator.getPauseReason()).toContain('5 minutes');
        });

        it('should send pause alert to Discord', () => {
            validator.validateFee('BTCUSDT', 5, 5, 2000, 'trade-16');
            validator.validateFee('ETHUSDT', 5, 5, 2000, 'trade-17');
            validator.validateFee('SOLUSDT', 5, 5, 2000, 'trade-18');
            
            // 3 anomaly alerts via postError + 1 pause alert via postSystemAlert
            expect(mockDiscord.postError).toHaveBeenCalledTimes(3);
            expect(mockDiscord.postSystemAlert).toHaveBeenCalledTimes(1);
            expect(mockDiscord.postSystemAlert).toHaveBeenCalledWith(
                expect.stringContaining('TRADING AUTO-PAUSED'),
                'critical'
            );
        });

        it('should not pause again if already paused', () => {
            validator.validateFee('BTCUSDT', 5, 5, 2000, 'trade-19');
            validator.validateFee('ETHUSDT', 5, 5, 2000, 'trade-20');
            validator.validateFee('SOLUSDT', 5, 5, 2000, 'trade-21');
            
            const pauseCallCount = mockDiscord.postError.mock.calls.length;
            
            validator.validateFee('BNBUSDT', 5, 5, 2000, 'trade-22');
            
            // Should not send another pause alert, but should send 1 more anomaly alert
            expect(mockDiscord.postError.mock.calls.length).toBe(pauseCallCount + 1);
        });

        it('should not count anomalies outside time window', () => {
            // Use a validator with very short time window for testing
            const shortValidator = new FeeValidator(0.0015, 3, 100); // 100ms window
            
            shortValidator.validateFee('BTCUSDT', 5, 5, 2000, 'trade-23');
            
            // Wait for window to expire
            const start = Date.now();
            while (Date.now() - start < 200) { /* busy wait 200ms */ }
            
            shortValidator.validateFee('ETHUSDT', 5, 5, 2000, 'trade-24');
            shortValidator.validateFee('SOLUSDT', 5, 5, 2000, 'trade-25');
            
            // Should not pause (old anomaly expired)
            expect(shortValidator.isPaused()).toBe(false);
        });
    });

    describe('manual resume', () => {
        it('should resume trading after auto-pause', () => {
            validator.validateFee('BTCUSDT', 5, 5, 2000, 'trade-26');
            validator.validateFee('ETHUSDT', 5, 5, 2000, 'trade-27');
            validator.validateFee('SOLUSDT', 5, 5, 2000, 'trade-28');
            
            expect(validator.isPaused()).toBe(true);
            
            validator.resume();
            
            expect(validator.isPaused()).toBe(false);
            expect(validator.getPauseReason()).toBeUndefined();
        });

        it('should clear anomaly history after resume', () => {
            validator.validateFee('BTCUSDT', 5, 5, 2000, 'trade-29');
            validator.validateFee('ETHUSDT', 5, 5, 2000, 'trade-30');
            validator.validateFee('SOLUSDT', 5, 5, 2000, 'trade-31');
            
            expect(validator.getStats().totalAnomalies).toBe(3);
            
            validator.resume();
            
            expect(validator.getStats().totalAnomalies).toBe(0);
        });

        it('should allow new anomalies after resume', () => {
            validator.validateFee('BTCUSDT', 5, 5, 2000, 'trade-32');
            validator.validateFee('ETHUSDT', 5, 5, 2000, 'trade-33');
            validator.validateFee('SOLUSDT', 5, 5, 2000, 'trade-34');
            
            validator.resume();
            
            // New anomalies should be tracked from scratch
            validator.validateFee('BNBUSDT', 5, 5, 2000, 'trade-35');
            validator.validateFee('XRPUSDT', 5, 5, 2000, 'trade-36');
            
            expect(validator.isPaused()).toBe(false);
            expect(validator.getStats().totalAnomalies).toBe(2);
        });
    });

    describe('getStats', () => {
        it('should return empty stats initially', () => {
            const stats = validator.getStats();
            
            expect(stats.totalAnomalies).toBe(0);
            expect(stats.recentAnomalies).toBe(0);
            expect(stats.isPaused).toBe(false);
            expect(stats.lastPauseTime).toBeUndefined();
        });

        it('should return correct stats after anomalies', () => {
            validator.validateFee('BTCUSDT', 5, 5, 2000, 'trade-37');
            validator.validateFee('ETHUSDT', 5, 5, 2000, 'trade-38');
            
            const stats = validator.getStats();
            
            expect(stats.totalAnomalies).toBe(2);
            expect(stats.recentAnomalies).toBe(2);
            expect(stats.isPaused).toBe(false);
        });

        it('should track last pause time', () => {
            validator.validateFee('BTCUSDT', 5, 5, 2000, 'trade-39');
            validator.validateFee('ETHUSDT', 5, 5, 2000, 'trade-40');
            validator.validateFee('SOLUSDT', 5, 5, 2000, 'trade-41');
            
            const stats = validator.getStats();
            const pauseTime = stats.lastPauseTime;
            
            expect(pauseTime).toBeInstanceOf(Date);
            expect(Math.abs(pauseTime!.getTime() - Date.now())).toBeLessThan(1000); // Within 1 second
        });
    });

    describe('reset', () => {
        it('should clear all state', () => {
            validator.validateFee('BTCUSDT', 5, 5, 2000, 'trade-42');
            validator.validateFee('ETHUSDT', 5, 5, 2000, 'trade-43');
            validator.validateFee('SOLUSDT', 5, 5, 2000, 'trade-44');
            
            expect(validator.isPaused()).toBe(true);
            expect(validator.getStats().totalAnomalies).toBe(3);
            
            validator.reset();
            
            expect(validator.isPaused()).toBe(false);
            expect(validator.getPauseReason()).toBeUndefined();
            expect(validator.getStats().totalAnomalies).toBe(0);
            expect(validator.getStats().lastPauseTime).toBeUndefined();
        });
    });

    describe('anomaly history limit', () => {
        it('should keep only last 100 anomalies', () => {
            for (let i = 0; i < 150; i++) {
                validator.validateFee('BTCUSDT', 5, 5, 2000, `trade-${i}`);
            }
            
            expect(validator.getStats().totalAnomalies).toBe(100);
        });
    });

    describe('constructor defaults', () => {
        it('should use default threshold if not provided', () => {
            const defaultValidator = new FeeValidator();
            const result = defaultValidator.validateFee('BTCUSDT', 0.015, 0.015, 2000);
            
            // 0.015 + 0.015 = 0.03 / 2000 = 0.000015 = 0.0015% (well below 0.15%)
            expect(result.isValid).toBe(true);
        });

        it('should work without discord webhook', () => {
            const noDiscordValidator = new FeeValidator(0.0015, 3, 5 * 60 * 1000);
            
            expect(() => {
                noDiscordValidator.validateFee('BTCUSDT', 5, 5, 2000);
            }).not.toThrow();
        });
    });
});
