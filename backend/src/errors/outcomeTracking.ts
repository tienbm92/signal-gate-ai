/**
 * OutcomeTrackingError — Expected failure domain error for L8 outcome tracking.
 *
 * Used with Result pattern — NOT thrown for business failures (e.g. signal not found).
 * Only thrown for system-level failures (DB connection, constraint violation).
 */
export class OutcomeTrackingError extends Error {
  public readonly code: string;
  public readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'OutcomeTrackingError';
    this.code = code;
    this.details = details;
  }
}

/**
 * Result pattern — standard for expected failures in outcome tracking.
 */
export type Result<T, E = OutcomeTrackingError> =
  | { ok: true; value: T; error?: undefined }
  | { ok: false; error: E; value?: undefined };

/**
 * Helper: create success result
 */
export function success<T>(value: T): Result<T> {
  return { ok: true, value };
}

/**
 * Helper: create failure result
 */
export function failure<E extends OutcomeTrackingError>(error: E): Result<never, E> {
  return { ok: false, error };
}
