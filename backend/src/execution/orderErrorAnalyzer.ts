/**
 * OrderErrorAnalyzer — Phân tích lỗi exchange, phân loại retryable,
 * đề xuất cách điều chỉnh payload tự động.
 *
 * Chỉ FIX lỗi payload (precision, notional, lot size).
 * KHÔNG retry lỗi non-recoverable (balance, permission, API).
 */

import { logInfo, logWarn } from '../observation/logger';

// ─── Types ──────────────────────────────────────────────────────────────────

export type ErrorCategory =
    | 'MIN_NOTIONAL'      // Giá trị lệnh quá nhỏ
    | 'LOT_SIZE'          // Quantity sai step size
    | 'PRICE_FILTER'      // Price sai precision hoặc OOR
    | 'PERCENT_PRICE'     // Price quá xa mark price
    | 'INSUFFICIENT_BALANCE'  // Không đủ balance
    | 'REDUCE_ONLY'       // Không có position để close
    | 'PERMISSION'        // API key / IP / permission
    | 'RATE_LIMIT'        // Quá nhiều request
    | 'NETWORK'           // Timeout, connection
    | 'UNKNOWN';          // Không nhận dạng được

export interface ErrorAnalysis {
    category: ErrorCategory;
    retryable: boolean;
    /** Mô tả ngắn gọn nguyên nhân */
    reason: string;
    /** Gợi ý fix — null nếu không retryable */
    suggestedFix: PayloadFix | null;
}

export interface PayloadFix {
    action: 'INCREASE_QUANTITY' | 'ADJUST_PRECISION' | 'USE_MARKET_PRICE' | 'REDUCE_QUANTITY' | 'BOOST_LEVERAGE';
    /** Hệ số nhân cho quantity (vd: 1.5 = tăng 50%) */
    quantityMultiplier?: number;
    /** Nếu true, nên fetch lại giá mới nhất */
    refetchPrice?: boolean;
}

// ─── Max Adjustment Config ──────────────────────────────────────────────────

/** Giới hạn retry — tối đa 2 lần adjust (3 attempts tổng cộng) */
export const MAX_ORDER_RETRIES = 2;

/** Amount adjust không vượt quá ±50% so với original */
const MAX_QUANTITY_CHANGE_PCT = 0.50;

/** Leverage boost tối đa 2x so với leverage gốc (vẫn bị cap bởi safety.maxLeverage) */
export const MAX_LEVERAGE_BOOST_MULTIPLIER = 2;

// ─── Error Pattern Matching ─────────────────────────────────────────────────

const PATTERNS: Array<{ regex: RegExp; category: ErrorCategory; retryable: boolean; fix: PayloadFix | null }> = [
    // Binance: Filter failures
    {
        regex: /MIN_NOTIONAL|Notional.*less than|notional must be/i,
        category: 'MIN_NOTIONAL',
        retryable: true,
        fix: { action: 'BOOST_LEVERAGE' },
    },
    {
        regex: /LOT_SIZE|step.*size|quantity.*invalid|Quantity.*less/i,
        category: 'LOT_SIZE',
        retryable: true,
        fix: { action: 'ADJUST_PRECISION' },
    },
    {
        regex: /amount.*precision|amount.*must be greater than|minimum.*amount|Qty.*prec/i,
        category: 'LOT_SIZE',
        retryable: true,
        fix: { action: 'INCREASE_QUANTITY', quantityMultiplier: 1.5 },
    },
    {
        regex: /PRICE_FILTER|price.*invalid|tick.*size|price.*precision/i,
        category: 'PRICE_FILTER',
        retryable: true,
        fix: { action: 'ADJUST_PRECISION', refetchPrice: true },
    },
    {
        regex: /PERCENT_PRICE|price.*too.*far|percent.*price|outside.*range/i,
        category: 'PERCENT_PRICE',
        retryable: true,
        fix: { action: 'USE_MARKET_PRICE', refetchPrice: true },
    },

    // Non-recoverable — KHÔNG retry
    {
        regex: /insufficient.*balance|not.*enough.*margin|margin.*insufficient|Account has insufficient balance/i,
        category: 'INSUFFICIENT_BALANCE',
        retryable: false,
        fix: null,
    },
    {
        regex: /ReduceOnly.*rejected|reduce.*only|no.*position/i,
        category: 'REDUCE_ONLY',
        retryable: false,
        fix: null,
    },
    {
        regex: /permission|api.*key|invalid.*key|ip.*restrict|unauthorized|forbidden/i,
        category: 'PERMISSION',
        retryable: false,
        fix: null,
    },
    {
        regex: /rate.*limit|too.*many.*request|429|1015/i,
        category: 'RATE_LIMIT',
        retryable: true,
        fix: null, // Retry nhưng không cần fix payload — chỉ chờ
    },
    {
        regex: /timeout|ECONNREFUSED|ECONNRESET|network|ETIMEDOUT|socket/i,
        category: 'NETWORK',
        retryable: true,
        fix: null, // Retry nhưng không cần fix payload
    },

    // Binance margin mode conflict — có open orders đang tồn tại
    {
        regex: /-4067|position.*side.*cannot.*changed|open.*orders.*exist/i,
        category: 'RATE_LIMIT',
        retryable: true,
        fix: null, // Caller handles: cancel orders first, then retry
    },
];

// ─── Analyzer ───────────────────────────────────────────────────────────────

/**
 * Phân tích error message từ exchange → classify + suggest fix.
 */
export function analyzeOrderError(error: unknown): ErrorAnalysis {
    const message = error instanceof Error ? error.message : String(error);

    for (const pattern of PATTERNS) {
        if (pattern.regex.test(message)) {
            return {
                category: pattern.category,
                retryable: pattern.retryable,
                reason: `${pattern.category}: ${message.slice(0, 120)}`,
                suggestedFix: pattern.fix,
            };
        }
    }

    // Default: unknown → không retry (an toàn)
    return {
        category: 'UNKNOWN',
        retryable: false,
        reason: `Unrecognized error: ${message.slice(0, 120)}`,
        suggestedFix: null,
    };
}

/**
 * Điều chỉnh quantity dựa trên analysis.
 * @returns quantity mới, hoặc null nếu không thể adjust
 */
export function adjustQuantity(
    originalQuantity: number,
    fix: PayloadFix,
    amountToPrecision: (amount: number) => string,
): number | null {
    let newQuantity: number;

    switch (fix.action) {
        case 'INCREASE_QUANTITY':
            newQuantity = originalQuantity * (fix.quantityMultiplier ?? 1.15);
            break;
        case 'REDUCE_QUANTITY':
            newQuantity = originalQuantity * (fix.quantityMultiplier ?? 0.85);
            break;
        case 'ADJUST_PRECISION':
            // Re-apply precision formatting — thường fix LOT_SIZE
            newQuantity = originalQuantity;
            break;
        case 'USE_MARKET_PRICE':
            // Không thay đổi quantity ở đây — caller sẽ fetch giá mới
            return null;
        case 'BOOST_LEVERAGE':
            // Caller sẽ tăng leverage → recalculate amount
            return null;
        default:
            return null;
    }

    // Safety check: limit adjustment ±20%
    const changePct = Math.abs(newQuantity - originalQuantity) / originalQuantity;
    if (changePct > MAX_QUANTITY_CHANGE_PCT) {
        logWarn(`[OrderErrorAnalyzer] Adjustment ${(changePct * 100).toFixed(1)}% vượt quá giới hạn ${MAX_QUANTITY_CHANGE_PCT * 100}% — từ chối`);
        return null;
    }

    // Apply precision
    try {
        const precised = Number(amountToPrecision(newQuantity));
        if (precised <= 0 || !isFinite(precised)) {
            logWarn(`[OrderErrorAnalyzer] Precision result invalid: ${precised}`);
            return null;
        }
        logInfo(`[OrderErrorAnalyzer] Adjusted quantity: ${originalQuantity} → ${precised} (${fix.action})`);
        return precised;
    } catch {
        logWarn(`[OrderErrorAnalyzer] amountToPrecision failed for ${newQuantity}`);
        return null;
    }
}
