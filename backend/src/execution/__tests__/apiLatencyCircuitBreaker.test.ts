/**
 * Unit tests for API Latency Circuit Breaker
 *
 * Tests the mechanism that pauses entries when SL placement
 * repeatedly fails due to Binance API latency.
 */

import {
  recordNakedIncident,
  checkAPILatencyCircuitBreaker,
  resetCircuitBreaker,
} from '../apiLatencyCircuitBreaker';

describe('API Latency Circuit Breaker', () => {
  beforeEach(() => {
    resetCircuitBreaker();
  });

  it('should return OK state when no incidents recorded', async () => {
    const result = await checkAPILatencyCircuitBreaker();

    expect(result.state).toBe('OK');
    expect(result.incidentsInWindow).toBe(0);
    expect(result.cooldownRemainingSeconds).toBeNull();
  });

  it('should return WARNING after first NAKED incident', async () => {
    recordNakedIncident();
    const result = await checkAPILatencyCircuitBreaker();

    expect(result.state).toBe('WARNING');
    expect(result.incidentsInWindow).toBe(1);
    expect(result.cooldownRemainingSeconds).toBeNull();
    expect(result.reason).toContain('1 NAKED incident');
  });

  it('should trigger circuit breaker after 2 incidents in 2-hour window', async () => {
    recordNakedIncident();
    recordNakedIncident();

    const result = await checkAPILatencyCircuitBreaker();

    expect(result.state).toBe('TRIGGERED');
    expect(result.incidentsInWindow).toBe(2);
    expect(result.cooldownRemainingSeconds).toBeGreaterThan(0);
    expect(result.cooldownRemainingSeconds).toBeLessThanOrEqual(1800);
    expect(result.reason).toContain('minutes remaining');
  });

  it('should block entries when circuit breaker is triggered', async () => {
    // Trigger the circuit breaker
    recordNakedIncident();
    recordNakedIncident();

    const result = await checkAPILatencyCircuitBreaker();

    expect(result.state).toBe('TRIGGERED');
    expect(result.cooldownRemainingSeconds).toBeGreaterThan(0);
  });

  it('should not count incidents older than 2 hours', async () => {
    // Mock time to be 2 hours + 1 minute in the future
    const originalDateNow = Date.now;
    const baseTime = Date.now();

    // First incident at base time
    recordNakedIncident();

    // Move time forward 2 hours + 1 minute
    Date.now = () => baseTime + (2 * 60 * 60 * 1000) + (60 * 1000);

    // Second incident - old one should be expired
    recordNakedIncident();

    const result = await checkAPILatencyCircuitBreaker();

    // Should only have 1 incident (the new one)
    expect(result.state).toBe('WARNING');
    expect(result.incidentsInWindow).toBe(1);

    // Restore Date.now
    Date.now = originalDateNow;
  });

  it('should auto-reset after 30-minute cooldown', async () => {
    // Trigger circuit breaker
    recordNakedIncident();
    recordNakedIncident();

    let result = await checkAPILatencyCircuitBreaker();
    expect(result.state).toBe('TRIGGERED');

    // Mock time to be 30 minutes + 1 second in the future
    const originalDateNow = Date.now;
    const baseTime = Date.now();
    Date.now = () => baseTime + (30 * 60 * 1000) + 1000;

    // Should auto-reset
    result = await checkAPILatencyCircuitBreaker();
    expect(result.state).toBe('OK');
    expect(result.incidentsInWindow).toBe(0);
    expect(result.cooldownRemainingSeconds).toBeNull();

    // Restore Date.now
    Date.now = originalDateNow;
  });

  it('should allow manual reset', async () => {
    // Trigger circuit breaker
    recordNakedIncident();
    recordNakedIncident();

    let result = await checkAPILatencyCircuitBreaker();
    expect(result.state).toBe('TRIGGERED');

    // Manual reset
    resetCircuitBreaker();

    result = await checkAPILatencyCircuitBreaker();
    expect(result.state).toBe('OK');
    expect(result.incidentsInWindow).toBe(0);
  });

  it('should track incident timestamps correctly', async () => {
    // Record 3 incidents
    recordNakedIncident();
    recordNakedIncident();
    recordNakedIncident();

    const result = await checkAPILatencyCircuitBreaker();

    expect(result.state).toBe('TRIGGERED');
    expect(result.incidentsInWindow).toBe(3);
  });

  it('should handle rapid successive incidents', async () => {
    // Record 5 incidents rapidly
    for (let i = 0; i < 5; i++) {
      recordNakedIncident();
    }

    const result = await checkAPILatencyCircuitBreaker();

    expect(result.state).toBe('TRIGGERED');
    expect(result.incidentsInWindow).toBe(5);
  });

  it('should provide descriptive reason messages', async () => {
    let result = await checkAPILatencyCircuitBreaker();
    expect(result.reason).toContain('No API latency issues');

    recordNakedIncident();
    result = await checkAPILatencyCircuitBreaker();
    expect(result.reason).toContain('NAKED incident');

    recordNakedIncident();
    result = await checkAPILatencyCircuitBreaker();
    expect(result.reason).toContain('minutes remaining');
  });
});
