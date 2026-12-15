/**
 * API Latency Circuit Breaker
 *
 * Purpose: Prevent cascading losses from Binance API latency issues
 *
 * Mechanism:
 * - Track NAKED position incidents (where SL verification fails)
 * - If 2+ NAKED incidents occur within 2 hours, trigger circuit breaker
 * - When triggered, pause all new entries for 30 minutes
 * - Resume after cooldown period
 *
 * This prevents the scenario where Binance API is slow to reflect positions,
 * causing repeated NAKED position issues and large losses.
 *
 * Configuration:
 * - Incident window: 2 hours (7200 seconds)
 * - Threshold: 2 incidents
 * - Cooldown: 30 minutes (1800 seconds)
 */

import { logInfo, logWarn } from '../observation/logger';

export type APILatencyBreakerState = 'OK' | 'WARNING' | 'TRIGGERED';

export interface APILatencyBreakerResult {
  state: APILatencyBreakerState;
  reason: string;
  incidentsInWindow: number;
  cooldownRemainingSeconds: number | null;
}

interface CircuitBreakerState {
  incidents: number[]; // Timestamps of NAKED incidents
  triggered: boolean;
  triggeredAt: number | null;
}

// Configuration
const INCIDENT_WINDOW_SECONDS = 7200; // 2 hours
const INCIDENT_THRESHOLD = 2;         // Trigger after 2 incidents
const COOLDOWN_SECONDS = 1800;        // 30 minutes cooldown
const WARNING_THRESHOLD = 1;          // Warning after 1 incident

// State (in-memory, reset on restart)
const state: CircuitBreakerState = {
  incidents: [],
  triggered: false,
  triggeredAt: null,
};

/**
 * Get clean incidents within the tracking window
 */
function getRecentIncidents(): number[] {
  const now = Math.floor(Date.now() / 1000);
  const windowStart = now - INCIDENT_WINDOW_SECONDS;
  return state.incidents.filter(t => t > windowStart);
}

/**
 * Record a NAKED position incident.
 * Called by SLGuardianV3 when a NAKED position is detected.
 */
export function recordNakedIncident(): void {
  const now = Math.floor(Date.now() / 1000);

  // Clean old incidents
  state.incidents = getRecentIncidents();

  // Add new incident
  state.incidents.push(now);

  const count = state.incidents.length;
  logInfo(`[APILatencyCircuitBreaker] NAKED incident recorded. Incidents in window: ${count}/${INCIDENT_THRESHOLD}`);

  // Check if threshold is met
  if (count >= INCIDENT_THRESHOLD && !state.triggered) {
    triggerCircuitBreaker();
  }
}

/**
 * Trigger the circuit breaker
 */
function triggerCircuitBreaker(): void {
  state.triggered = true;
  state.triggeredAt = Math.floor(Date.now() / 1000);

  logWarn(
    `[APILatencyCircuitBreaker] 🚨 CIRCUIT BREAKER TRIGGERED! ` +
    `${state.incidents.length} NAKED incidents detected in last ${INCIDENT_WINDOW_SECONDS / 60} minutes. ` +
    `Pausing all entries for ${COOLDOWN_SECONDS / 60} minutes.`
  );
}

/**
 * Check API latency circuit breaker status.
 * Called by EntryWorker before processing each prediction.
 *
 * Returns:
 * - OK: No issues, proceed with entry
 * - WARNING: 1 NAKED incident detected, watch closely
 * - TRIGGERED: 2+ NAKED incidents, block all entries for 30 min
 */
export async function checkAPILatencyCircuitBreaker(): Promise<APILatencyBreakerResult> {
  // Clean old incidents
  state.incidents = getRecentIncidents();

  // Check if cooldown expired and auto-reset
  if (state.triggered && state.triggeredAt) {
    const now = Math.floor(Date.now() / 1000);
    const elapsed = now - state.triggeredAt;

    if (elapsed >= COOLDOWN_SECONDS) {
      logInfo(
        `[APILatencyCircuitBreaker] ✅ Cooldown period complete (${COOLDOWN_SECONDS / 60} minutes). Resuming normal operations.`
      );
      state.triggered = false;
      state.triggeredAt = null;
      state.incidents = [];
      return {
        state: 'OK',
        reason: 'Cooldown complete',
        incidentsInWindow: 0,
        cooldownRemainingSeconds: null,
      };
    }

    // Still in cooldown
    const remaining = COOLDOWN_SECONDS - elapsed;
    return {
      state: 'TRIGGERED',
      reason: `${Math.ceil(remaining / 60)} minutes remaining on cooldown`,
      incidentsInWindow: state.incidents.length,
      cooldownRemainingSeconds: remaining,
    };
  }

  // Not triggered — check incident count for warning
  const count = state.incidents.length;

  if (count >= INCIDENT_THRESHOLD) {
    // This shouldn't happen (should have triggered already), but defensive
    triggerCircuitBreaker();
    return {
      state: 'TRIGGERED',
      reason: `${count} NAKED incidents in ${INCIDENT_WINDOW_SECONDS / 60}min window`,
      incidentsInWindow: count,
      cooldownRemainingSeconds: COOLDOWN_SECONDS,
    };
  }

  if (count >= WARNING_THRESHOLD) {
    logWarn(
      `[APILatencyCircuitBreaker] ⚠️ WARNING: ${count} NAKED incident(s) in last ${INCIDENT_WINDOW_SECONDS / 60} minutes. ` +
      `Next incident will trigger 30-minute entry pause.`
    );
    return {
      state: 'WARNING',
      reason: `${count} NAKED incident(s) in window — 1 more triggers 30min pause`,
      incidentsInWindow: count,
      cooldownRemainingSeconds: null,
    };
  }

  return {
    state: 'OK',
    reason: 'No API latency issues detected',
    incidentsInWindow: count,
    cooldownRemainingSeconds: null,
  };
}

/**
 * Get current circuit breaker status (for monitoring/health endpoints)
 */
export function getCircuitBreakerStatus(): {
  triggered: boolean;
  incidentsInWindow: number;
  cooldownRemainingSeconds: number | null;
} {
  const incidents = getRecentIncidents();

  let cooldownRemaining: number | null = null;
  if (state.triggered && state.triggeredAt) {
    const now = Math.floor(Date.now() / 1000);
    const elapsed = now - state.triggeredAt;
    if (elapsed < COOLDOWN_SECONDS) {
      cooldownRemaining = COOLDOWN_SECONDS - elapsed;
    }
  }

  return {
    triggered: state.triggered && cooldownRemaining !== null,
    incidentsInWindow: incidents.length,
    cooldownRemainingSeconds: cooldownRemaining,
  };
}

/**
 * Manual reset (for testing or emergency override)
 */
export function resetCircuitBreaker(): void {
  state.incidents = [];
  state.triggered = false;
  state.triggeredAt = null;
  logInfo('[APILatencyCircuitBreaker] 🔧 Circuit breaker manually reset');
}
