/**
 * OrderExecutor V3 — Market/limit orders, SL/TP, emergency close
 *
 * Business logic copied from executor.ts (V2 legacy, kept as reference).
 * Database calls replaced with V3 TradeRepository.
 * Exchange adapter logic unchanged.
 */

import type { ExchangeAdapter, CreateOrderRequest, CreateOrderResult } from '../adapters/types';
import type { PositionRepository } from '../db/repositories/positionRepository';
import type { TradeRepository } from '../db/repositories/tradeRepository';
import type { SafetyConfig } from '../types/config';
import { logInfo, logWarn, logError, logPerformance } from '../observation/logger';
import { sleep } from '../utils/helpers';
import { analyzeOrderError, adjustQuantity, MAX_ORDER_RETRIES, MAX_LEVERAGE_BOOST_MULTIPLIER } from './orderErrorAnalyzer';
import type { ErrorAnalysis } from './orderErrorAnalyzer';
import { CapitalManager } from '../safety/capitalManager';
import { PositionSizer } from '../safety/positionSizer';
import { getPositionSizeConfig } from '../config/positionSizeLoader';
import { freezeController } from '../observation/freezeController';

/** Delay giữa các exchange API calls trong executor (ms) */
const EXEC_API_DELAY_MS = 500;

export interface ExecutionOptions {
    apiKey?: string;
    apiSecret?: string;
    testnet?: boolean;
    allowAutoMainnet?: boolean;
    skipAutoIncrease?: boolean;
}

export interface OrderResult {
    success: boolean;
    simulated?: boolean;
    raw?: unknown;
    error?: string;
    positionUsd?: number;
    amount?: number;
    leverage?: number;
    retryCount?: number;
    lastErrorAnalysis?: ErrorAnalysis;
    actualFillPrice?: number;
    feeUsdt?: number;  // T-03: Fee from order fill (USDT)
}

export interface TradeLogContext {
    sessionId?: string;
    gateScore?: number;
    gatePath?: string;
    consensusPct?: number;
    entryContext?: string;
    predictionId?: string;
}

export class OrderExecutorV3 {
    private adapter: ExchangeAdapter;
    private opts: ExecutionOptions;
    private capitalManager?: CapitalManager;
    private positionSizer: PositionSizer;
    private tradeRepo: TradeRepository;
    private positionRepo: PositionRepository;
    private readonly userId: string;

    constructor(
        adapter: ExchangeAdapter,
        opts: ExecutionOptions,
        tradeRepo: TradeRepository,
        positionRepo: PositionRepository,
        capitalManager?: CapitalManager,
        userId: string = 'default',
    ) {
        this.adapter = adapter;
        this.opts = opts;
        this.tradeRepo = tradeRepo;
        this.positionRepo = positionRepo;
        this.capitalManager = capitalManager;
        this.userId = userId;
        // Initialize PositionSizer with config from YAML
        const positionSizeConfig = getPositionSizeConfig();
        this.positionSizer = new PositionSizer(positionSizeConfig);
    }

    /** Log trade vào database — gọi bởi EntryWorker SAU KHI position đã tạo.
     * Creates an OPEN trade record at entry time. Exit fields are placeholders
     * and will be overwritten by tradeRepo.updateExit() when position closes.
     */
    async logTradeToDb(
        positionId: string,
        symbol: string,
        action: string,
        entryPrice: number,
        leverage: number,
        amount: number,
        stopLoss: number,
        takeProfit: number,
        gateScore?: number,
        gatePath?: string,
        consensusPct?: number,
        entryContext?: string,
        predictionId?: string,
        actualFillPrice?: number,
        entryFeeUsdt?: number,  // FIX 2026-06-03: T-03 Fee tracking
    ): Promise<void> {
        try {
            const tradeId = `trade-${symbol.replace(/[^a-zA-Z0-9]/g, '')}-${Date.now()}`;
            const actualEntry = actualFillPrice ?? entryPrice;
            const fee = entryFeeUsdt != null && entryFeeUsdt > 0 ? String(entryFeeUsdt) : '0';
            await this.tradeRepo.create({
                id: tradeId,
                userId: this.userId,
                exchange: 'binance',
                positionId,
                predictionId,
                symbol,
                side: action,
                entryPrice: String(actualEntry),
                exitPrice: String(actualEntry),  // placeholder, overwritten at exit
                slPrice: String(stopLoss),
                size: String(amount),
                closedSize: '0',
                leverage: String(leverage),
                pnlUsdt: '0',
                pnlPct: '0',
                rawPnlPct: '0',
                netPnlUsdt: '0',
                exitReason: 'OPEN',  // marks as not yet closed — overwritten by updateExit()
                durationMinutes: 0,
                peakPnlPct: '0',
                maxDrawdownPct: '0',
                closedAt: new Date().toISOString(),
                expectedEntryPrice: String(entryPrice),
                finalSlPrice: String(stopLoss),
                takeProfit: String(takeProfit),
                entryFeeUsdt: fee,
                exitFeeUsdt: '0',
                totalFundingUsdt: '0',
                totalFeesUsdt: fee,
                isPartial: false,
                scaleOutCount: 0,
                gateScoreAtEntry: gateScore != null ? String(gateScore) : undefined,
                marketDirectionAtEntry: entryContext,
            });
            logInfo(`[ExecutorV3] Trade logged: ${symbol} ${action} @ ${actualEntry} (pos=${positionId}, fee=${fee})`);
        } catch (err) {
            logError(`[ExecutorV3] Failed to log trade: ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    /** Place a market order — full flow: setMarginMode → setLeverage → market order → SL → TP */
    async placeMarketOrder(
        decision: { symbol: string; action: string; entry: number; leverage: number; stopLoss: number; takeProfit: number },
        safety: SafetyConfig,
        balanceUsd: number,
        sizeRatio: number = 1.0,
        logCtx?: TradeLogContext,
    ): Promise<OrderResult> {
        if (decision.action === 'SKIP') {
            logInfo(`[ExecutorV3] SKIP decision for ${decision.symbol} — no order placed`);
            return { success: true, simulated: true };
        }

        if (!this.opts.testnet && !this.opts.allowAutoMainnet) {
            const msg = 'Auto mainnet execution is disabled (allowAutoMainnet=false)';
            logWarn('[ExecutorV3] ' + msg);
            return { success: false, error: msg };
        }

        // Compute position size
        let effectivePositionPct = safety.maxPositionPct;
        if (this.positionSizer) {
            const symbolWinRate = await this.tradeRepo.getSymbolWinRate(decision.symbol);
            const sizeResult = this.positionSizer.calculate({
                symbol: decision.symbol,
                gateScore: logCtx?.gateScore ?? 50,
                symbolWinRate,
            });
            effectivePositionPct = sizeResult.positionPct;
            logInfo(`[ExecutorV3] [PositionSizer] ${sizeResult.reason}`);
        }
        if (this.capitalManager) {
            const capitalDecision = this.capitalManager.evaluate(effectivePositionPct);
            if (!capitalDecision.allowTrade) {
                return { success: false, error: `Capital management blocked: ${capitalDecision.reason}` };
            }
            effectivePositionPct = capitalDecision.adjustedPositionPct;
        }

        // P2-3: Dynamic position size reduction based on balance
        // Protect capital during drawdown
        if (balanceUsd < 60) {
            effectivePositionPct = effectivePositionPct * 0.4; // 60% reduction
            logWarn(`[ExecutorV3] P2-3: Balance $${balanceUsd.toFixed(2)} < $60 — position size reduced to 40% (${effectivePositionPct.toFixed(1)}%)`);
        } else if (balanceUsd < 65) {
            effectivePositionPct = effectivePositionPct * 0.6; // 40% reduction
            logWarn(`[ExecutorV3] P2-3: Balance $${balanceUsd.toFixed(2)} < $65 — position size reduced to 60% (${effectivePositionPct.toFixed(1)}%)`);
        }

        const positionUsd = Math.max(1, balanceUsd * (effectivePositionPct / 100)) * Math.min(1, sizeRatio);
        let leverage = Math.max(Math.min(decision.leverage, safety.maxLeverage), safety.minLeverage ?? 1);
        const originalLeverage = leverage;
        const symbol = decision.symbol;

        // ── Pre-flight Exchange Leverage Validation (Pattern 4: Graceful Degradation) ──
        // Each symbol has a different max leverage on the exchange. Check BEFORE setLeverage.
        const leverageResult = this.validateExchangeLeverage(symbol, leverage, safety);
        if (leverageResult === null) {
            return {
                success: false,
                error: `No safe leverage available for ${symbol} (exchange max too low, required >= ${safety.minLeverage ?? 1}x)`,
            };
        }
        leverage = leverageResult.leverage;
        const exchangeMaxLeverage = leverageResult.exchangeMax;

        let notional = positionUsd * leverage;

        // ── Dynamic Leverage Boost — raise leverage to meet min notional ──
        // Leverage boost is capped by BOTH exchange limits AND safety config.
        // safety.maxLeverage is the hard ceiling — exchangeMaxLeverage is only for exchange API validation.
        const MIN_NOTIONAL = 5; // Binance actual min cost (varies by symbol: $1-$10)
        const enableDynamicLeverage = safety.dynamicLeverage ?? true;

        // Safety cap: boost must NEVER exceed safety.maxLeverage
        const boostCeiling = Math.min(safety.maxLeverage, exchangeMaxLeverage);

        if (enableDynamicLeverage && notional < MIN_NOTIONAL && leverage < boostCeiling) {
            const neededLeverage = Math.ceil(MIN_NOTIONAL / positionUsd);
            const boostedLeverage = Math.min(neededLeverage, boostCeiling);

            if (boostedLeverage > leverage) {
                leverage = boostedLeverage;
                notional = positionUsd * leverage;
                logInfo(
                    `[ExecutorV3] Leverage boosted: ${originalLeverage}x → ${leverage}x for ${symbol} (needed ${neededLeverage}x to reach $${MIN_NOTIONAL} notional, max allowed ${safety.maxLeverage}x)`
                );
            }
        }

        // If still below min notional after max leverage boost:
        // For edge-reduced positions, let exchange decide — don't block pre-emptively
        if (positionUsd * exchangeMaxLeverage < MIN_NOTIONAL) {
            if (sizeRatio < 1.0) {
                logInfo(
                    `[ExecutorV3] Pre-check: max notional $${(positionUsd * exchangeMaxLeverage).toFixed(2)} < $${MIN_NOTIONAL}, but edge-reduced — proceeding, exchange will enforce minimums`
                );
            } else {
                const maxNotional = positionUsd * exchangeMaxLeverage;
                return {
                    success: false,
                    error: `Balance too low for entry: exchange max leverage ${exchangeMaxLeverage}x yields $${maxNotional.toFixed(2)} notional, need $${MIN_NOTIONAL}`,
                };
            }
        }

        // Minimum amount check
        const MIN_AMOUNT_BTC = 0.001;
        const BTC_PAIRS = ['BTC', 'BTCUSDT', 'BTC/USDT'];
        const isBtcPair = BTC_PAIRS.some(p => symbol.toUpperCase().includes(p));
        const minAmount = isBtcPair ? MIN_AMOUNT_BTC : 0.01;

        const minRequiredNotional = minAmount * decision.entry;
        const minRequiredBalance = minRequiredNotional / leverage;

        if (balanceUsd < minRequiredBalance) {
            return { success: false, error: `Insufficient balance for ${symbol}: need $${minRequiredBalance.toFixed(2)}, have $${balanceUsd.toFixed(2)}` };
        }

        let amount: number;
        try {
            amount = Number(this.adapter.amountToPrecision(symbol, notional / decision.entry));
        } catch {
            amount = Number((notional / decision.entry).toFixed(6));
        }

        // Auto-adjust leverage if amount below minimum
        if (!this.opts.skipAutoIncrease && amount < minAmount && leverage < boostCeiling) {
            const requiredNotional = minAmount * decision.entry;
            const requiredLeverage = Math.ceil(requiredNotional / positionUsd);
            const newLeverage = Math.min(requiredLeverage, boostCeiling);
            if (newLeverage > leverage) {
                leverage = newLeverage;
                notional = positionUsd * leverage;
                try {
                    amount = Number(this.adapter.amountToPrecision(symbol, notional / decision.entry));
                } catch {
                    amount = Number((notional / decision.entry).toFixed(6));
                }
            }
        }

        // Increase position size if still below minimum
        if (!this.opts.skipAutoIncrease && amount < minAmount) {
            const requiredNotional = minAmount * decision.entry;
            const minPositionUsd = requiredNotional / leverage;
            if (balanceUsd < minPositionUsd) {
                return { success: false, error: `Insufficient balance: need $${minPositionUsd.toFixed(2)}, have $${balanceUsd.toFixed(2)}` };
            }
            const newPositionUsd = Math.max(positionUsd, minPositionUsd);
            notional = newPositionUsd * leverage;
            const rawAmount = notional / decision.entry;
            const adjustedRawAmount = Math.max(rawAmount, minAmount);
            try {
                amount = Number(this.adapter.amountToPrecision(symbol, adjustedRawAmount));
            } catch {
                amount = Number(adjustedRawAmount.toFixed(6));
            }
            if (amount < minAmount) amount = minAmount;
        }

        // Minimum notional check — for edge-reduced positions, boost amount to meet
        // the exchange minimum. Don't let the exchange reject our order.
        if (notional < MIN_NOTIONAL) {
            if (sizeRatio < 1.0) {
                logInfo(
                    `[ExecutorV3] Edge-reduced position $${positionUsd.toFixed(2)} notional=$${notional.toFixed(2)} below $${MIN_NOTIONAL} — boosting amount to meet exchange minimum`
                );
            }
            // Calculate amount needed to reach MIN_NOTIONAL with a small buffer
            const entryPrice = decision.entry;
            const targetNotional = MIN_NOTIONAL * 1.05; // 5% buffer for rounding
            const requiredAmount = targetNotional / entryPrice;
            const neededPositionUsd = targetNotional / leverage;

            if (balanceUsd < neededPositionUsd) {
                return {
                    success: false,
                    error: `Insufficient balance for min notional $${MIN_NOTIONAL}: need $${neededPositionUsd.toFixed(2)}, have $${balanceUsd.toFixed(2)}`,
                };
            }

            // Calculate final amount with precision rounding, then verify notional
            amount = Number(this.adapter.amountToPrecision(symbol, requiredAmount));
            notional = amount * entryPrice;

            // If rounding brought us below MIN_NOTIONAL, bump amount up one precision step
            if (notional < MIN_NOTIONAL) {
                const step = Math.pow(10, -8); // smallest possible increment
                amount = Number(this.adapter.amountToPrecision(symbol, requiredAmount + step));
                notional = amount * entryPrice;
            }

            if (amount < minAmount) amount = minAmount;
            if (notional < MIN_NOTIONAL) {
                // Final fallback: round up aggressively
                amount = Math.ceil(requiredAmount * 10000) / 10000;
                notional = amount * entryPrice;
            }
        }

        logInfo(`[ExecutorV3] Preparing: ${decision.action} ${symbol} | balance=$${balanceUsd.toFixed(2)} | position=$${positionUsd.toFixed(2)} | leverage=${leverage}x | amount=${amount}`);

        const side = decision.action === 'LONG' ? 'BUY' as const : 'SELL' as const;
        let lastAnalysis: ErrorAnalysis | undefined;

        for (let attempt = 0; attempt <= MAX_ORDER_RETRIES; attempt++) {
            try {
                if (attempt === 0) {
                    // ── Pre-flight: Cancel stale SL/TP orders from previous failed entries ──
                    // Prevents Binance -4067: "Position side cannot be changed if there exists open orders"
                    try {
                        const openOrders = await this.adapter.fetchOpenOrders?.(symbol);
                        if (openOrders && openOrders.length > 0) {
                            logWarn(
                                `[ExecutorV3] ⚠️ ${openOrders.length} stale open order(s) on ${symbol} — canceling before entry to prevent -4067`,
                            );
                            await this.adapter.cancelAllOrders?.(symbol);

                            // Poll until zero open orders or timeout — Binance needs time to propagate cancellations.
                            // If fetchOpenOrders fails during poll, treat as unknown state and break (proceed to setMarginMode).
                            const ORDER_CLEAR_MAX_WAIT_MS = 5000;
                            const ORDER_CLEAR_POLL_MS = 500;
                            let waited = 0;
                            while (waited < ORDER_CLEAR_MAX_WAIT_MS) {
                                let remaining: any[] | undefined;
                                try {
                                    remaining = await this.adapter.fetchOpenOrders?.(symbol);
                                } catch (fetchErr) {
                                    logWarn(`[ExecutorV3] ⚠️ fetchOpenOrders failed during poll on ${symbol}: ${fetchErr}`);
                                    break; // Unknown state — proceed cautiously
                                }
                                if (!remaining || remaining.length === 0) {
                                    logInfo(`[ExecutorV3] ✅ Orders cleared on ${symbol} after ${waited}ms`);
                                    break;
                                }
                                logWarn(
                                    `[ExecutorV3] ⏳ ${remaining.length} order(s) still pending on ${symbol} after ${waited}ms`,
                                );
                                await sleep(ORDER_CLEAR_POLL_MS);
                                waited += ORDER_CLEAR_POLL_MS;
                            }
                        }
                    } catch (cancelErr) {
                        const errMsg = cancelErr instanceof Error ? cancelErr.message : String(cancelErr);
                        logWarn(`[ExecutorV3] Failed to clear open orders on ${symbol}: ${errMsg}`);
                        // Continue — if orders still exist, setMarginMode will fail with -4067 and trigger abort below.
                    }

                    try {
                        await this.adapter.setMarginMode?.(safety.marginMode, symbol);
                    } catch (err) {
                        const msg = err instanceof Error ? err.message : String(err);
                        logError(`[ExecutorV3] setMarginMode(${safety.marginMode}) failed for ${symbol}: ${msg}`);
                        // -4067 after cancelAllOrders means orders couldn't be cleared — abort entry
                        if (msg.includes('-4067') || msg.includes('position side cannot be changed')) {
                            return {
                                success: false,
                                error: `Cannot change margin mode on ${symbol} after clearing orders: ${msg}`,
                            };
                        }
                        // Other margin mode errors — log but continue
                    }
                    await sleep(EXEC_API_DELAY_MS);
                    try {
                        await this.adapter.setLeverage?.(leverage, symbol);
                    } catch (err) {
                        const msg = err instanceof Error ? err.message : String(err);
                        logWarn(`[ExecutorV3] Leverage ${leverage}x rejected for ${symbol}: ${msg}`);

                        // Fallback: retry với leverage giảm dần (50% → 25% → 10x → 5x)
                        const fallbackLevels = [
                            Math.max(Math.floor(leverage * 0.5), 5),
                            Math.max(Math.floor(leverage * 0.25), 5),
                            10,
                            5,
                        ];
                        let fallbackSuccess = false;
                        let fallbackLeverage = leverage;

                        for (const tryLev of fallbackLevels) {
                            if (tryLev >= leverage) continue; // skip nếu bằng hoặc cao hơn
                            fallbackLeverage = tryLev;
                            try {
                                logInfo(`[ExecutorV3] Retrying leverage: ${leverage}x → ${tryLev}x for ${symbol}`);
                                await this.adapter.setLeverage?.(tryLev, symbol);
                                leverage = tryLev;
                                notional = positionUsd * leverage;
                                // Recalculate amount for new leverage — entry price is available in decision
                                try {
                                    amount = Number(this.adapter.amountToPrecision(symbol, notional / decision.entry));
                                } catch {
                                    amount = Number((notional / decision.entry).toFixed(6));
                                }
                                fallbackSuccess = true;
                                logInfo(`[ExecutorV3] Leverage fallback OK: ${tryLev}x for ${symbol}, notional=$${notional.toFixed(2)}, amount=${amount}`);
                                break;
                            } catch (retryErr) {
                                logWarn(`[ExecutorV3] Retry ${tryLev}x also rejected for ${symbol}`);
                            }
                        }

                        if (!fallbackSuccess) {
                            return { success: false, error: `Leverage ${leverage}x not supported by exchange for ${symbol} (all fallbacks failed): ${msg}` };
                        }
                    }
                    await sleep(EXEC_API_DELAY_MS);
                }

                if (attempt > 0) {
                    await sleep(EXEC_API_DELAY_MS * 2);
                }

                const orderStart = Date.now();
                const order = await this.adapter.createOrder({
                    symbol, side, type: 'MARKET', quantity: amount,
                });
                const orderLatencyMs = Date.now() - orderStart;
                logPerformance('executorV3.createOrder', orderLatencyMs, { symbol, side, amount });

                // Verify fill BEFORE placing SL/TP — 2-tier approach
                // Tier 1: Check order result (status + filledQuantity) — fastest, no extra API call
                // Tier 2: Fallback to fetchOpenPositions if order status is ambiguous
                const orderConfirmed = this.verifyOrderFilled(order, decision.action as 'LONG' | 'SHORT');
                if (!orderConfirmed) {
                    logError(
                        `[ExecutorV3] ❌ ${symbol}: Market order returned without fill confirmation (status=${order.status}, filled=${order.filledQuantity}) — not placing SL/TP.`,
                    );
                    return { success: false, error: `Order did not confirm fill — status=${order.status}, filled=${order.filledQuantity}`, raw: order };
                }
                logInfo(`[ExecutorV3] 🔒 ${symbol}: Order fill confirmed (status=${order.status}, filled=${order.filledQuantity}) before SL/TP placement`);

                // Place SL/TP — SL bắt buộc
                const slSuccess = await this.placeSLWithRetry(symbol, decision, amount);
                if (slSuccess) {
                    logInfo(`[ExecutorV3] ✅ SL placed for ${symbol} @ ${decision.stopLoss}`);
                }
                if (!slSuccess && safety.stopLossRequired) {
                    const closedOk = await this.emergencyClose(symbol, decision.action, amount);
                    if (!closedOk) {
                        return { success: false, error: 'SL_FAILED + emergency close FAILED — ORPHAN_POSITION', raw: order, positionUsd, amount, leverage, retryCount: attempt };
                    }
                    return { success: false, error: 'SL_FAILED — position closed for safety', retryCount: attempt };
                }

                const tpSuccess = await this.placeTP(symbol, decision, amount);
                if (tpSuccess) {
                    logInfo(`[ExecutorV3] ✅ TP placed for ${symbol} @ ${decision.takeProfit}`);
                }

                // Trade logging moved to EntryWorker (after position is created)
                const actualFillPrice = (order as any)?.price ?? (order as any)?.average;
                const feeUsdt = (order as any)?.feeUsdt;

                return { success: true, raw: order, positionUsd, amount, leverage, retryCount: attempt, actualFillPrice, feeUsdt };

            } catch (err) {
                const analysis = analyzeOrderError(err);
                lastAnalysis = analysis;

                if (!analysis.retryable || attempt >= MAX_ORDER_RETRIES) {
                    return { success: false, error: err instanceof Error ? err.message : String(err), retryCount: attempt, lastErrorAnalysis: analysis };
                }

                if (analysis.suggestedFix) {
                    if (analysis.suggestedFix.action === 'BOOST_LEVERAGE') {
                        const boostedLeverage = Math.min(
                            leverage * 2,
                            originalLeverage * MAX_LEVERAGE_BOOST_MULTIPLIER,
                            safety.maxLeverage,
                        );
                        if (boostedLeverage > leverage) {
                            leverage = boostedLeverage;
                            notional = positionUsd * leverage;
                            try {
                                amount = Number(this.adapter.amountToPrecision(symbol, notional / decision.entry));
                            } catch {
                                amount = Number((notional / decision.entry).toFixed(6));
                            }
                            try {
                                await this.adapter.setLeverage?.(leverage, symbol);
                            } catch (err) {
                                const msg = err instanceof Error ? err.message : String(err);
                                return { success: false, error: `Leverage ${leverage}x not supported by exchange for ${symbol}: ${msg}`, retryCount: attempt };
                            }
                            await sleep(EXEC_API_DELAY_MS);
                        } else {
                            return { success: false, error: err instanceof Error ? err.message : String(err), retryCount: attempt, lastErrorAnalysis: analysis };
                        }
                    } else {
                        const newAmount = adjustQuantity(amount, analysis.suggestedFix, (a) => this.adapter.amountToPrecision(symbol, a));
                        if (newAmount !== null) {
                            amount = newAmount;
                        } else {
                            return { success: false, error: err instanceof Error ? err.message : String(err), retryCount: attempt, lastErrorAnalysis: analysis };
                        }
                    }
                }
            }
        }

        return { success: false, error: 'Max retries exhausted', retryCount: MAX_ORDER_RETRIES, lastErrorAnalysis: lastAnalysis };
    }

    /** Place Stop-Loss với retry + verify
     *  FIX 2026-06-22: Post-entry double-verification to prevent NAKED positions.
     *  After createOrder succeeds, verify TWICE with delay to avoid race condition
     *  where Binance API shows order in fetchOpenOrders before it's persistent.
     */
    private async placeSLWithRetry(
        symbol: string,
        decision: { action: string; stopLoss: number },
        amount: number,
        maxRetries: number = 3,
    ): Promise<boolean> {
        if (decision.stopLoss <= 0) return false;

        const closeSide = decision.action === 'LONG' ? 'SELL' as const : 'BUY' as const;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
                const orderResult = await this.adapter.createOrder({
                    symbol, side: closeSide, type: 'STOP_MARKET',
                    quantity: amount, stopPrice: decision.stopLoss, reduceOnly: true,
                    timeInForce: 'GTC',
                });
                logInfo(`[ExecutorV3] SL order created for ${symbol} @ ${decision.stopLoss} (attempt ${attempt}, orderId=${orderResult.orderId ?? 'N/A'})`);

                // FIX 2026-06-22: Double-verification — verify twice with delay
                await sleep(2500);
                const slExists1 = await this.verifyStopOrderExists(symbol, 'STOP_MARKET', decision.stopLoss);
                if (slExists1) {
                    // Second verify after 3s delay to confirm persistence
                    await sleep(3000);
                    const slExists2 = await this.verifyStopOrderExists(symbol, 'STOP_MARKET', decision.stopLoss);
                    if (slExists2) {
                        logInfo(`[ExecutorV3] ✅ SL double-verified for ${symbol} @ ${decision.stopLoss}`);
                        return true;
                    }
                    logWarn(`[ExecutorV3] ⚠️ SL verify #1 passed but #2 FAILED for ${symbol} — retrying`);
                } else {
                    logWarn(`[ExecutorV3] ⚠️ SL verify #1 FAILED for ${symbol} @ ${decision.stopLoss} (attempt ${attempt}/${maxRetries})`);
                }
            } catch (err) {
                logWarn(`[ExecutorV3] SL attempt ${attempt}/${maxRetries} failed: ${err instanceof Error ? err.message : String(err)}`);
            }

            if (attempt < maxRetries) await sleep(EXEC_API_DELAY_MS * 2);
        }

        logError(`[ExecutorV3] SL ALL RETRIES FAILED for ${symbol} @ ${decision.stopLoss} — position will be NAKED`);
        return false;
    }

    /** Place Take-Profit với retry + verify */
    private async placeTP(
        symbol: string,
        decision: { action: string; takeProfit: number },
        amount: number,
    ): Promise<boolean> {
        if (decision.takeProfit <= 0) return false;

        const closeSide = decision.action === 'LONG' ? 'SELL' as const : 'BUY' as const;
        const maxRetries = 3;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
                await sleep(EXEC_API_DELAY_MS);
                await this.adapter.createOrder({
                    symbol, side: closeSide, type: 'TAKE_PROFIT_MARKET',
                    quantity: amount, stopPrice: decision.takeProfit, reduceOnly: true,
                    timeInForce: 'GTC',
                });

                await sleep(2500);
                const tpExists = await this.verifyStopOrderExists(symbol, 'TAKE_PROFIT_MARKET', decision.takeProfit);
                if (tpExists) return true;
            } catch (err) {
                logWarn(`[ExecutorV3] TP attempt ${attempt}/${maxRetries} failed: ${err instanceof Error ? err.message : String(err)}`);
            }

            if (attempt < maxRetries) await sleep(EXEC_API_DELAY_MS * 2);
        }

        return false;
    }

    /** Emergency close position — retry 3 lần */
    async emergencyClose(symbol: string, action: string, amount: number): Promise<boolean> {
        const closeSide = action === 'LONG' ? 'SELL' as const : 'BUY' as const;
        const maxRetries = 3;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
                await sleep(EXEC_API_DELAY_MS);
                await this.adapter.createOrder({
                    symbol, side: closeSide, type: 'MARKET', quantity: amount, reduceOnly: true,
                });
                logInfo(`[ExecutorV3] Emergency close executed for ${symbol} (attempt ${attempt})`);
                return true;
            } catch (err) {
                const errMsg = err instanceof Error ? err.message : String(err);
                // If reduceOnly rejected, try non-reduceOnly as last resort
                if ((errMsg.includes('ReduceOnly') || errMsg.includes('-2022')) && attempt === maxRetries) {
                    try {
                        await sleep(EXEC_API_DELAY_MS);
                        await this.adapter.createOrder({
                            symbol, side: closeSide, type: 'MARKET', quantity: amount,
                        });
                        logInfo(`[ExecutorV3] Emergency close executed (non-reduceOnly fallback) for ${symbol}`);
                        return true;
                    } catch (fallbackErr) {
                        logError(`[ExecutorV3] Non-reduceOnly fallback also failed: ${fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr)}`);
                    }
                }
                logError(`[ExecutorV3] Emergency close attempt ${attempt}/${maxRetries} failed: ${errMsg}`);
                if (attempt < maxRetries) await sleep(EXEC_API_DELAY_MS * 3);
            }
        }

        logError('[ExecutorV3] Emergency close ALL RETRIES FAILED — ORPHAN POSITION — MANUAL INTERVENTION REQUIRED');
        freezeController.triggerFreeze('ORPHAN_POSITION', `Emergency close failed for ${symbol} (${action}) after ${maxRetries} retries`).catch(() => {});
        return false;
    }

    /**
     * Verify that a MARKET order actually filled, using the order result itself.
     * No extra API call needed — CCXT returns fill data synchronously for market orders.
     */
    private verifyOrderFilled(order: CreateOrderResult, expectedSide: 'LONG' | 'SHORT'): boolean {
        // FILLED status is the primary signal
        if (order.status === 'FILLED') return true;

        // PARTIALLY_FILLED with > 0 quantity — accept, SL/TP will cover remaining
        if (order.status === 'PARTIALLY_FILLED' && (order.filledQuantity ?? 0) > 0) return true;

        // NEW status on market order = exchange accepted but fill not yet reported.
        // For Binance Futures cross margin, market orders can return 'open' briefly.
        // Check filledQuantity as a secondary signal.
        if (order.status === 'NEW' && (order.filledQuantity ?? 0) > 0) return true;

        // Fallback: check raw CCXT response for 'closed' status or average price
        const raw = order.raw as Record<string, unknown> | undefined;
        if (raw) {
            const rawStatus = raw?.status as string | undefined;
            if (rawStatus === 'closed') return true;
            const avg = raw?.average;
            if (avg != null && typeof avg === 'number' && avg > 0) return true;
        }

        logWarn(
            `[ExecutorV3] Order fill unconfirmed: status=${order.status}, filledQty=${order.filledQuantity}, expectedSide=${expectedSide}`,
        );
        return false;
    }

    /** Close position bằng market order (reduceOnly, fallback non-reduceOnly) */
    async closePosition(symbol: string, side: string, amount: number): Promise<boolean> {
        const closeSide = side === 'LONG' ? 'SELL' as const : 'BUY' as const;
        try {
            await sleep(EXEC_API_DELAY_MS);
            await this.adapter.createOrder({
                symbol, side: closeSide, type: 'MARKET', quantity: amount, reduceOnly: true,
            });
            logInfo(`[ExecutorV3] Closed ${side} position on ${symbol} (${amount} contracts)`);
            return true;
        } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            if (errMsg.includes('ReduceOnly') || errMsg.includes('-2022')) {
                logWarn(`[ExecutorV3] reduceOnly rejected for ${symbol} — trying non-reduceOnly fallback`);
                try {
                    await sleep(EXEC_API_DELAY_MS);
                    await this.adapter.createOrder({
                        symbol, side: closeSide, type: 'MARKET', quantity: amount,
                    });
                    logInfo(`[ExecutorV3] Closed ${side} position on ${symbol} (non-reduceOnly fallback)`);
                    return true;
                } catch {
                    // Fall through to error below
                }
            }
            logError(`[ExecutorV3] Close position failed for ${symbol}`, err);
            return false;
        }
    }

    /** Fetch tất cả open orders trên exchange (startup reconcile) */
    async fetchOpenOrders(): Promise<Array<{ id: string; symbol: string; side: string; price: number; amount: number; type: string; datetime: string }>> {
        try {
            const orders = await this.adapter.fetchOpenOrders?.() ?? [];
            return orders.map(o => ({
                id: o.orderId, symbol: o.symbol, side: o.side,
                price: o.price ?? 0, amount: o.quantity, type: o.type,
                datetime: new Date(o.timestamp).toISOString(),
            }));
        } catch {
            return [];
        }
    }

    /** Fetch open orders cho danh sách symbols */
    async fetchOpenOrdersForSymbols(symbols: string[]): Promise<Array<{ id: string; symbol: string; side: string; price: number; amount: number; type: string; datetime: string }>> {
        const allOrders: Array<{ id: string; symbol: string; side: string; price: number; amount: number; type: string; datetime: string }> = [];
        for (const symbol of symbols) {
            try {
                const orders = await this.adapter.fetchOpenOrders?.(symbol) ?? [];
                allOrders.push(...orders.map(o => ({
                    id: o.orderId, symbol: o.symbol, side: o.side,
                    price: o.price ?? 0, amount: o.quantity, type: o.type,
                    datetime: new Date(o.timestamp).toISOString(),
                })));
                await new Promise(resolve => setTimeout(resolve, 100));
            } catch {
                // Skip this symbol
            }
        }
        return allOrders;
    }

    /** Fetch open orders cho 1 symbol */
    async fetchOpenOrdersForSymbol(symbol: string): Promise<Array<{ id: string; symbol: string; side: string; price: number; amount: number; type: string; datetime: string }>> {
        try {
            const orders = await this.adapter.fetchOpenOrders?.(symbol) ?? [];
            return orders.map(o => ({
                id: o.orderId, symbol: o.symbol, side: o.side,
                price: o.price ?? 0, amount: o.quantity, type: o.type,
                datetime: new Date(o.timestamp).toISOString(),
            }));
        } catch {
            return [];
        }
    }

    /** Place a limit order */
    async placeLimitOrder(
        decision: { symbol: string; action: string; limitPrice: number; leverage: number },
        safety: SafetyConfig,
        balanceUsd: number,
    ): Promise<OrderResult> {
        if (decision.action === 'SKIP') {
            return { success: true, simulated: true };
        }

        if (!this.opts.testnet && !this.opts.allowAutoMainnet) {
            return { success: false, error: 'Auto mainnet execution is disabled' };
        }

        // Balance protection for limit orders
        if (balanceUsd < 50) {
            return { success: false, error: `Insufficient balance for limit order: need $50, have $${balanceUsd.toFixed(2)}` };
        }

        let effectivePositionPct = safety.maxPositionPct;
        if (this.positionSizer) {
            const symbolWinRate = await this.tradeRepo.getSymbolWinRate(decision.symbol);
            const sizeResult = this.positionSizer.calculate({
                symbol: decision.symbol,
                gateScore: 50, // limit orders don't have gateScore context
                symbolWinRate,
            });
            effectivePositionPct = sizeResult.positionPct;
            logInfo(`[ExecutorV3] [PositionSizer] ${sizeResult.reason}`);
        }
        if (this.capitalManager) {
            const capitalDecision = this.capitalManager.evaluate(effectivePositionPct);
            if (!capitalDecision.allowTrade) {
                return { success: false, error: `Capital management blocked: ${capitalDecision.reason}` };
            }
            effectivePositionPct = capitalDecision.adjustedPositionPct;
        }

        // P2-3: Dynamic position size reduction based on balance (same as market orders)
        if (balanceUsd < 60) {
            effectivePositionPct = effectivePositionPct * 0.4;
            logWarn(`[ExecutorV3] P2-3: Balance $${balanceUsd.toFixed(2)} < $60 (limit) — position size reduced to 40%`);
        } else if (balanceUsd < 65) {
            effectivePositionPct = effectivePositionPct * 0.6;
            logWarn(`[ExecutorV3] P2-3: Balance $${balanceUsd.toFixed(2)} < $65 (limit) — position size reduced to 60%`);
        }

        const positionUsd = Math.max(1, balanceUsd * (effectivePositionPct / 100));
        let leverage = Math.max(Math.min(decision.leverage, safety.maxLeverage), safety.minLeverage ?? 1);
        const originalLeverage = leverage;
        const symbol = decision.symbol;
        let notional = positionUsd * leverage;

        let amount: number;
        try {
            amount = Number(this.adapter.amountToPrecision(symbol, notional / decision.limitPrice));
        } catch {
            amount = Number((notional / decision.limitPrice).toFixed(6));
        }

        // Auto-adjust leverage
        const MIN_AMOUNT_BTC = 0.001;
        const BTC_PAIRS = ['BTC', 'BTCUSDT', 'BTC/USDT'];
        const isBtcPair = BTC_PAIRS.some(p => symbol.toUpperCase().includes(p));
        const minAmount = isBtcPair ? MIN_AMOUNT_BTC : 0.01;

        if (amount < minAmount && leverage < safety.maxLeverage) {
            const requiredNotional = minAmount * decision.limitPrice;
            const requiredLeverage = Math.ceil(requiredNotional / positionUsd);
            const newLeverage = Math.min(requiredLeverage, safety.maxLeverage);
            if (newLeverage > leverage) {
                leverage = newLeverage;
                notional = positionUsd * leverage;
                try {
                    amount = Number(this.adapter.amountToPrecision(symbol, notional / decision.limitPrice));
                } catch {
                    amount = Number((notional / decision.limitPrice).toFixed(6));
                }
            }
        }

        // Entry price validation
        try {
            const ticker = await this.adapter.fetchTicker(symbol);
            const marketPrice = ticker.lastPrice ?? 0;
            if (marketPrice > 0) {
                const deviation = Math.abs(decision.limitPrice - marketPrice) / marketPrice;
                if (deviation > 0.05) {
                    return { success: false, error: `Entry price deviation ${(deviation * 100).toFixed(1)}% exceeds 5% threshold` };
                }
            }
        } catch {
            // Continue without check
        }

        const side = decision.action === 'LONG' ? 'BUY' as const : 'SELL' as const;
        let lastAnalysis: ErrorAnalysis | undefined;

        for (let attempt = 0; attempt <= MAX_ORDER_RETRIES; attempt++) {
            try {
                if (attempt === 0) {
                    try {
                        await this.adapter.setMarginMode?.(safety.marginMode, symbol);
                    } catch {
                        // Continue
                    }
                    await sleep(EXEC_API_DELAY_MS);
                    await this.adapter.setLeverage?.(leverage, symbol);
                    await sleep(EXEC_API_DELAY_MS);
                }

                if (attempt > 0) await sleep(EXEC_API_DELAY_MS * 2);

                const order = await this.adapter.createOrder({
                    symbol, side, type: 'LIMIT', quantity: amount, price: decision.limitPrice,
                });
                return { success: true, raw: order, positionUsd, amount, leverage, retryCount: attempt };

            } catch (err) {
                const analysis = analyzeOrderError(err);
                lastAnalysis = analysis;

                if (!analysis.retryable || attempt >= MAX_ORDER_RETRIES) {
                    return { success: false, error: err instanceof Error ? err.message : String(err), retryCount: attempt, lastErrorAnalysis: analysis };
                }

                if (analysis.suggestedFix) {
                    if (analysis.suggestedFix.action === 'BOOST_LEVERAGE') {
                        const boostedLeverage = Math.min(leverage * 2, originalLeverage * MAX_LEVERAGE_BOOST_MULTIPLIER, safety.maxLeverage);
                        if (boostedLeverage > leverage) {
                            leverage = boostedLeverage;
                            notional = positionUsd * leverage;
                            try {
                                amount = Number(this.adapter.amountToPrecision(symbol, notional / decision.limitPrice));
                            } catch {
                                amount = Number((notional / decision.limitPrice).toFixed(6));
                            }
                            await this.adapter.setLeverage?.(leverage, symbol);
                            await sleep(EXEC_API_DELAY_MS);
                        } else {
                            return { success: false, error: err instanceof Error ? err.message : String(err), retryCount: attempt, lastErrorAnalysis: analysis };
                        }
                    } else {
                        const newAmount = adjustQuantity(amount, analysis.suggestedFix, (a) => this.adapter.amountToPrecision(symbol, a));
                        if (newAmount !== null) {
                            amount = newAmount;
                        } else {
                            return { success: false, error: err instanceof Error ? err.message : String(err), retryCount: attempt, lastErrorAnalysis: analysis };
                        }
                    }
                }
            }
        }

        return { success: false, error: 'Max retries exhausted', retryCount: MAX_ORDER_RETRIES, lastErrorAnalysis: lastAnalysis };
    }

    /** Cancel open limit order */
    async cancelOrder(symbol: string, orderId: string): Promise<boolean> {
        try {
            const result = await this.adapter.cancelOrder(orderId, symbol);
            return result;
        } catch {
            return false;
        }
    }

    /** Check limit order status */
    async checkOrderStatus(symbol: string, orderId: string): Promise<string | null> {
        if (!orderId || orderId.startsWith('limit-')) return null;
        try {
            const orderInfo = await this.adapter.fetchOrder(orderId, symbol);
            return orderInfo.status ?? null;
        } catch {
            return null;
        }
    }

    /** Place SL/TP for filled limit order */
    async placeSLTPForFilledOrder(
        symbol: string,
        action: string,
        amount: number,
        stopLoss: number,
        takeProfit: number,
    ): Promise<{ slOk: boolean; tpOk: boolean }> {
        const slOk = await this.placeSLWithRetry(symbol, { action, stopLoss }, amount);
        const tpOk = takeProfit > 0 ? await this.placeTP(symbol, { action, takeProfit }, amount) : false;
        return { slOk, tpOk };
    }

    /** Fetch current market price */
    async fetchPrice(symbol: string): Promise<{ lastPrice: number } | null> {
        try {
            const ticker = await this.adapter.fetchTicker(symbol);
            return { lastPrice: ticker.lastPrice ?? 0 };
        } catch {
            return null;
        }
    }

    /**
     * Pre-flight leverage validation — check exchange symbol-specific max leverage.
     * Pattern 4: Graceful Degradation (api-reliability.md)
     *
     * Returns capped leverage, or null if no safe leverage is available.
     */
    private validateExchangeLeverage(symbol: string, requestedLeverage: number, safety: SafetyConfig): { leverage: number; exchangeMax: number } | null {
        // Query max leverage from exchange markets metadata
        const ccxtSymbol = this.adapter.toExchangeSymbol?.(symbol) ?? symbol;
        const maxLev = (this.adapter as any).exchange?.markets?.[ccxtSymbol]?.limits?.leverage?.max;
        const safeMax = maxLev ?? 20; // Fallback if unknown

        const cappedLeverage = Math.min(requestedLeverage, safeMax);

        if (cappedLeverage !== requestedLeverage) {
            logWarn(`[ExecutorV3] Leverage capped for ${symbol}: ${requestedLeverage}x → ${cappedLeverage}x (exchange max: ${safeMax}x)`);
        }

        // Hard minimum — below this, futures trading has no edge
        const minLeverage = safety.minLeverage ?? 3;
        if (cappedLeverage < minLeverage) {
            logError(`[ExecutorV3] No safe leverage for ${symbol}: exchange max=${safeMax}x, required >=${minLeverage}x`);
            return null;
        }

        return { leverage: cappedLeverage, exchangeMax: safeMax };
    }

    /** Verify stop order exists on exchange
     *  FIX 2026-06-22: Improved logging and error handling to prevent false negatives.
     *  Returns false only when we can confirm the order is NOT there.
     */
    private async verifyStopOrderExists(
        symbol: string,
        orderType: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET',
        stopPrice: number,
    ): Promise<boolean> {
        try {
            const openOrders = await this.adapter.fetchOpenOrders?.(symbol);
            if (!openOrders || openOrders.length === 0) {
                logWarn(`[ExecutorV3] verifyStopOrderExists: ${symbol} — 0 open orders found on exchange`);
                return false;
            }

            const tolerance = stopPrice * 0.001;
            const matchingOrders = openOrders.filter(order => {
                const typeMatch = order.type?.toLowerCase() === orderType.toLowerCase();
                const priceMatch = order.stopPrice && Math.abs(order.stopPrice - stopPrice) <= tolerance;
                return typeMatch && priceMatch;
            });

            if (matchingOrders.length > 0) {
                logInfo(`[ExecutorV3] verifyStopOrderExists: ${symbol} ${orderType} @ ${stopPrice} — FOUND ${matchingOrders.length} matching order(s)`);
                return true;
            }

            // Log all orders for debugging
            const orderSummary = openOrders.map(o => `${o.type}|${o.side}|stop=${o.stopPrice ?? 'N/A'}|status=${o.status ?? 'N/A'}`).join('; ');
            logWarn(`[ExecutorV3] verifyStopOrderExists: ${symbol} ${orderType} @ ${stopPrice} — NOT FOUND. Existing orders: [${orderSummary}]`);
            return false;
        } catch (err) {
            // FIX 2026-06-22: Don't silently return false on API error — log and throw
            // so caller can retry. Returning false here causes NAKED positions.
            const errMsg = err instanceof Error ? err.message : String(err);
            logError(`[ExecutorV3] verifyStopOrderExists: ${symbol} — API ERROR: ${errMsg}`);
            throw err; // Let caller handle retry
        }
    }
}
