/**
 * normalizeSymbol — Pure function for symbol normalization
 *
 * Extracted from ReconcileWorkerV3 for unit testability.
 * Used by:
 * - ReconcileWorkerV3.hasMatchingPrediction (to check EntryInProgressLock)
 * - ReconcileWorkerV3.findMatch / symbolsMatch (DB ↔ exchange position matching)
 *
 * CRITICAL: This function's output MUST match the key format used by
 * EntryInProgressLock.set(symbol, side, ...) which uses prediction.symbol
 * (DB format: "NEARUSDT", "BTCUSDT", etc.)
 *
 * Previous bugs:
 * 1. Simple replace(/[:/]/g, '') on "NEAR/USDT:USDT" → "NEARUSDTUSDT" (WRONG)
 *    Should be "NEARUSDT" (CORRECT)
 * 2. This caused isLocked() to return undefined → orphan close → PnL loss
 */

export function normalizeSymbol(sym: string): string {
    return sym
        .trim()
        .toUpperCase()                                       // Uppercase first
        .replace(/\/?USDT:USDT$/, 'USDT')                    // "BTC/USDT:USDT" → "BTCUSDT"
        .replace(/\/USDT$/, 'USDT')                          // "BTC/USDT" → "BTCUSDT"
        .replace(/\/:USDT$/, 'USDT')                         // "BTC:USDT" → "BTCUSDT" (rare)
        .replace(/[^A-Z0-9]/g, '');                          // Remove ALL non-alphanumeric
}

/**
 * Normalize symbol for EntryInProgressLock key matching.
 * EntryWorker sets lock with prediction.symbol (DB format).
 * ReconcileWorker must use this same format when checking the lock.
 *
 * @param exchangeSymbol - Symbol from exchange API (e.g., "NEAR/USDT:USDT")
 * @returns Normalized symbol matching prediction.symbol (e.g., "NEARUSDT")
 */
export function normalizeForLock(exchangeSymbol: string): string {
    return normalizeSymbol(exchangeSymbol);
}
