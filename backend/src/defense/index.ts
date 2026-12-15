/**
 * Defense V2 — barrel export
 * Unified circuit breaker and symbol trend filter.
 */

export { UnifiedCircuitBreaker } from './unifiedCircuitBreaker';
export type { CircuitBreakerConfigInput } from './unifiedCircuitBreaker';

export { isCounterTrend } from './symbolTrendFilter';
export type { TrendFilterResult } from './symbolTrendFilter';
