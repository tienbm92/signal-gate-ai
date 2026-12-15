/**
 * Helpers — Utility functions dùng chung toàn project
 */

/** Tạo unique session ID: session_YYYYMMDD_HHmmss_SYMBOL */
export function createSessionId(symbol: string): string {
    const now = new Date();
    const ts = now.toISOString().replace(/[-:T]/g, '').slice(0, 14);
    return `session_${ts}_${symbol}`;
}

/** Tạo unique message ID */
export function createMessageId(): string {
    return `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Format timestamp cho display */
export function formatTimestamp(date?: Date): string {
    const d = date || new Date();
    return d.toISOString().replace('T', ' ').slice(0, 19);
}

/** Sleep utility */
export function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/** Timeout wrapper — race promise vs timer, throw nếu quá hạn */
export async function withTimeout<T>(
    promise: Promise<T>,
    ms: number,
    label: string = 'Operation',
): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    });
    try {
        return await Promise.race([promise, timeout]);
    } finally {
        if (timer) { clearTimeout(timer); }
    }
}

/**
 * Retry với exponential backoff — dùng cho LLM calls
 * @param fn Function cần retry (có thể throw error)
 * @param maxAttempts Số lần thử tối đa
 * @param baseDelayMs Delay cơ bản (ms)
 * @param maxDelayMs Delay tối đa (ms)
 */
export async function retryWithBackoff<T>(
    fn: () => Promise<T>,
    maxAttempts: number = 3,
    baseDelayMs: number = 1000,
    maxDelayMs: number = 10000,
): Promise<T> {
    let lastError: Error;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            return await fn();
        } catch (err) {
            lastError = err instanceof Error ? err : new Error(String(err));
            if (attempt < maxAttempts) {
                // Exponential backoff với jitter
                const delay = Math.min(baseDelayMs * Math.pow(2, attempt - 1), maxDelayMs);
                const jitter = Math.random() * delay * 0.2; // 20% jitter
                await sleep(delay + jitter);
            }
        }
    }
    throw lastError!;
}

/** Safe JSON parse — trả về null nếu invalid */
/**
 * Safe JSON parse — improved để handle AI response formatting issues
 */
export function safeJsonParse<T>(text: string): T | null {
    try {
        // Clean up the text to remove potential markdown wrappers
        let cleanText = text.trim();

        // Remove markdown code block markers
        if (cleanText.startsWith('```')) {
            const lines = cleanText.split('\n');
            const filteredLines = lines.filter(line => !line.startsWith('```'));
            cleanText = filteredLines.join('\n').trim();
        }

        // Extract JSON using improved extractJsonFromText
        const extracted = extractJsonFromText(cleanText);
        if (extracted) {
            try {
                return JSON.parse(extracted) as T;
            } catch {
                // Continue if parse fails
            }
        }

        // Try to find JSON array or object in various formats
        const patterns = [
            /\[\s*\{[\s\S]*?\}\s*\]/,  // Array with objects
            /\{[\s\S]*?\}/,            // Single object
            /\[[\s\S]*\]/,             // Any array
        ];

        for (const pattern of patterns) {
            const match = cleanText.match(pattern);
            if (match) {
                const extracted = match[0].trim();
                try {
                    return JSON.parse(extracted) as T;
                } catch {
                    // Continue to next pattern if this one fails
                    continue;
                }
            }
        }

        // If no pattern matched, try parsing the entire cleaned text
        try {
            return JSON.parse(cleanText) as T;
        } catch {
            return null;
        }
    } catch {
        return null;
    }
}

/**
 * Extract JSON from text with improved parsing
 * Handles cases like: "Some text [{"symbol":"BTC"}]" or "Let me parse[{...}]"
 */
export function extractJsonFromText(text: string): string | null {
    // Find the FIRST occurrence of [ or { anywhere in the text
    let startIndex = -1;
    let openChar = '';
    let closeChar = '';

    const firstBracket = text.indexOf('[');
    const firstBrace = text.indexOf('{');

    if (firstBracket === -1 && firstBrace === -1) {
        return null; // No JSON found
    }

    // Find which comes first
    if (firstBracket === -1) {
        startIndex = firstBrace;
        openChar = '{';
        closeChar = '}';
    } else if (firstBrace === -1) {
        startIndex = firstBracket;
        openChar = '[';
        closeChar = ']';
    } else {
        // Both exist, use whichever comes first
        if (firstBracket <= firstBrace) {
            startIndex = firstBracket;
            openChar = '[';
            closeChar = ']';
        } else {
            startIndex = firstBrace;
            openChar = '{';
            closeChar = '}';
        }
    }

    // Extract from start position to end
    const content = text.substring(startIndex);

    // Count brackets to find balanced JSON
    let openCount = 0;
    let inString = false;
    let escaped = false;
    let closePos = -1;

    for (let i = 0; i < content.length; i++) {
        const char = content[i];

        // Handle string literals (ignore brackets inside strings)
        if (char === '"' && !escaped) {
            inString = !inString;
        }

        // Handle escape characters
        escaped = char === '\\' && !escaped;

        // Skip bracket counting inside strings
        if (inString) {
            continue;
        }

        if (char === openChar) {
            openCount++;
        } else if (char === closeChar) {
            openCount--;
            if (openCount === 0) {
                closePos = i;
                break;
            }
        }
    }

    if (closePos !== -1) {
        return content.substring(0, closePos + 1).trim();
    }

    return null;
}

// Rate limiting: Prevent same symbol from generating multiple parse fail messages within 60 seconds
const PARSE_FAIL_RATE_LIMIT = new Map<string, number>(); // symbol -> timestamp
const RATE_LIMIT_INTERVAL_MS = 60 * 1000; // 60 seconds

/** Check if we should log parse failure for this symbol (rate limiting) */
export function shouldLogParseFailure(symbol?: string): boolean {
    if (!symbol) return true; // Log if no symbol

    const now = Date.now();
    const lastLogged = PARSE_FAIL_RATE_LIMIT.get(symbol);

    if (!lastLogged || (now - lastLogged) >= RATE_LIMIT_INTERVAL_MS) {
        PARSE_FAIL_RATE_LIMIT.set(symbol, now);
        return true;
    }

    return false;
}

/** Cleanup old entries from rate limit map to prevent memory leaks */
export function cleanupOldRateLimits(): void {
    const now = Date.now();
    for (const [symbol, timestamp] of PARSE_FAIL_RATE_LIMIT.entries()) {
        if ((now - timestamp) >= (RATE_LIMIT_INTERVAL_MS * 2)) { // Remove if older than 2x interval
            PARSE_FAIL_RATE_LIMIT.delete(symbol);
        }
    }
}

/** Truncate text cho display */
export function truncate(text: string, maxLen: number = 200): string {
    if (text.length <= maxLen) { return text; }
    return text.slice(0, maxLen) + '...';
}

/** Tính percentage */
export function pct(value: number, total: number): number {
    if (total === 0) { return 0; }
    return Math.round((value / total) * 1000) / 10;
}

/**
 * Calculate SL distance from ATR (Average True Range)
 * Formula: SL% = ATR% × multiplier, clamped to [min%, max%]
 *
 * Examples:
 *   BTC  (ATR 2%)  → 2% × 2.5 = 5%   → clamped to 5%
 *   ETH  (ATR 3%)  → 3% × 2.5 = 7.5% → clamped to 7.5%
 *   MEME (ATR 8%)  → 8% × 2.5 = 20%  → clamped to 15% (max)
 *   STBL (ATR 0.5%)→ 0.5% × 2.5 = 1.25% → clamped to 0% (no floor)
 *
 * @param atrPercent — ATR as percentage of current price (e.g., 2.0 for 2%)
 * @param multiplier — Multiplier for ATR (default 2.5, safe for SL)
 * @param minSlPct — Minimum SL distance % (default 0 — no floor, MTF Chandelier handles tightness)
 * @param maxSlPct — Maximum SL distance % (default 15%)
 * @returns SL distance as percentage (e.g., 5.0 for 5%)
 */
export function calculateSlDistanceFromAtr(
  atrPercent: number,
  multiplier = 2.5,
  minSlPct = 0,
  maxSlPct = 15,
): number {
  if (!Number.isFinite(atrPercent)) return minSlPct;
  const rawSl = atrPercent * multiplier;
  return Math.min(Math.max(rawSl, minSlPct), maxSlPct);
}

/**
 * Input for MTF Chandelier Exit calculation.
 */
export interface MtfSlInput {
  side: 'LONG' | 'SHORT';
  peakPrice: number;       // Highest high (LONG) / lowest low (SHORT) since entry
  leverage: number;
  atr15m: number; atr1h: number; atr4h: number;
  adx1h: number; adx4h: number;
  volumeRatio1h: number;
  trendBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
}

/**
 * Calculate MTF Chandelier Exit stop price.
 * Industry: Chandelier Exit (Elder 1993) + MTF trend filter (CTA practice).
 * All adjustments derived from market data — zero hardcoded distances.
 *
 * Formula flow:
 *   baseDistance = max(ATR_1h, ATR_4h × 0.8)
 *   multiplier = 3.0 - (leverage × 0.2)
 *   ADX adjustments (trend strength)
 *   Volume confirm (real vs fakeout)
 *   HTF trend bias (EMA 50/200 + RSI alignment)
 *   15m noise filter (ignore short spikes)
 *   Final: peakPrice ± (baseDistance × multiplier / 100)
 */
export function calculateMtfChandelierStop(input: MtfSlInput): number {
  // Step A: Base distance — take highest volatility, 4h normalized
  const baseDistance = Math.max(input.atr1h, input.atr4h * 0.8);

  // Step B: Base multiplier — leverage-adjusted
  let multiplier = 3.0 - (input.leverage * 0.2);

  // Step C: ADX adjustments (trend strength)
  if (input.adx4h > 30) multiplier *= 1.15;       // Strong 4h trend → wide
  else if (input.adx4h < 20) multiplier *= 0.75;  // No 4h trend → tight
  if (input.adx1h > 30) multiplier *= 1.05;       // Strong 1h confirm
  else if (input.adx1h < 20) multiplier *= 0.85;  // Weak 1h confirm

  // Step D: Volume confirm
  if (input.volumeRatio1h > 1.5) multiplier += 0.2;  // Real move → wide
  else if (input.volumeRatio1h < 0.5) multiplier -= 0.3; // Fakeout → tight

  // Step E: HTF Trend Bias (EMA 50/200 + RSI 4h alignment)
  if (input.side === 'LONG' && input.trendBias === 'BULLISH') multiplier *= 1.1;
  else if (input.side === 'SHORT' && input.trendBias === 'BEARISH') multiplier *= 1.1;
  else if (input.side === 'LONG' && input.trendBias === 'BEARISH') multiplier *= 0.85;
  else if (input.side === 'SHORT' && input.trendBias === 'BULLISH') multiplier *= 0.85;

  // Step F: 15m noise filter — if spike, cap ATR to 1h level
  const effectiveAtr = input.atr15m > input.atr1h * 2.0
    ? input.atr1h
    : baseDistance;

  // Step G: Clamp multiplier
  multiplier = Math.max(1.5, Math.min(4.0, multiplier));

  // Step H: Final SL price
  const distancePct = (effectiveAtr * multiplier) / 100;
  return input.side === 'LONG'
    ? input.peakPrice * (1 - distancePct)
    : input.peakPrice * (1 + distancePct);
}

/**
 * Dynamic time stop — derive from prediction context + MTF trend.
 * If HTF trend aligns with position → more time allowed.
 * If HTF trend against → cut early.
 *
 * Industry: Larry Connors time-based exits, adapted for crypto.
 */
export function calculateTimeStop(
  timeframeHours: number,
  winRate7d: number,
  confidence: number,
  isContra: boolean,
  trendBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL',
  positionSide: 'LONG' | 'SHORT',
): number {
  // Base factor from win rate
  let factor: number;
  if (winRate7d > 0.55) factor = 1.0;
  else if (winRate7d >= 0.45) factor = 1.5;
  else factor = 2.0;

  // HTF trend adjustment
  const aligns = (positionSide === 'LONG' && trendBias === 'BULLISH')
    || (positionSide === 'SHORT' && trendBias === 'BEARISH');
  if (aligns) factor *= 1.3;       // Trend align → more time
  else if (trendBias !== 'NEUTRAL') factor *= 0.7; // Trend against → cut early

  const timeStop = timeframeHours * factor * confidence;
  return isContra ? timeStop / 2 : timeStop;
}

/** Parse timeframe string to hours */
export function parseTimeframeHours(timeframe: string): number {
  const match = timeframe.match(/^(\d+)([mhd])$/);
  if (!match) return 1; // default 1h
  const value = parseInt(match[1], 10);
  switch (match[2]) {
    case 'm': return value / 60;
    case 'h': return value;
    case 'd': return value * 24;
    default: return 1;
  }
}
