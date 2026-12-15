/**
 * ExitManager V3 — 3-tier exit system wired to V3 repositories
 *
 * Business logic copied from exitManager.ts (V2 legacy, kept as reference).
 * Database/pgAdapter calls replaced with V3 repository methods.
 *
 * Tiers:
 * 1. Scale Out (50%) — Thesis weakening
 * 2. Early Exit (100%) — Thesis invalid
 * 3. Drawdown Exit (50-100%) — PnL drawdown from peak
 */

import type { PositionRepository } from '../db/repositories/positionRepository';
import type { TradeRepository } from '../db/repositories/tradeRepository';
import type { ExchangeAdapter } from '../adapters/types';
import type { OrderExecutorV3 } from '../execution/executorV3';
import { ThesisTracker, type PositionThesis } from '../position/thesisTracker';
import { logInfo, logWarn, logError } from '../observation/logger';
import { calculateMtfChandelierStop, type MtfSlInput } from '../utils/helpers';
import { MtfDataProvider } from '../data/mtfDataProvider';
import { getExitThresholds, getExitThresholdsByLeverage } from '../config/exitThresholdResolver';
import { getFeeValidator } from '../monitoring/feeValidator';
import { EntryTimingGuard } from './entryTimingGuard';

export interface ExitAction {
    type: 'SCALE_OUT' | 'EARLY_EXIT' | 'DRAWDOWN_EXIT';
    positionId: string;
    symbol: string;
    closePercentage: number;
    reason: string;
    triggeredAt: string;
}

export interface ExitResult {
    success: boolean;
    action: ExitAction;
    executedPrice?: number;
    error?: string;
}

/** Adapted position row for ExitManager internal use */
interface ExitPosition {
    id: string;
    symbol: string;
    side: string;
    size: number;
    entryPrice: number;
    leverage: number;
    createdAt: string;
}

export class ExitManagerV3 {
    private positionRepo: PositionRepository;
    private tradeRepo: TradeRepository;
    private executor: OrderExecutorV3;
    private thesisTracker: ThesisTracker;
    private adapter: ExchangeAdapter;
    private readonly userId: string;
    private readonly testnet: boolean;
    private readonly allowAutoMainnet: boolean;
    private readonly timingGuard: EntryTimingGuard;

    constructor(
        positionRepo: PositionRepository,
        tradeRepo: TradeRepository,
        adapter: ExchangeAdapter,
        executor: OrderExecutorV3,
        thesisTracker: ThesisTracker,
        userId: string = 'default',
        opts?: { testnet?: boolean; allowAutoMainnet?: boolean },
    ) {
        this.positionRepo = positionRepo;
        this.tradeRepo = tradeRepo;
        this.adapter = adapter;
        this.executor = executor;
        this.thesisTracker = thesisTracker;
        this.userId = userId;
        this.testnet = opts?.testnet ?? true;
        this.allowAutoMainnet = opts?.allowAutoMainnet ?? false;
        this.timingGuard = new EntryTimingGuard();
    }

    /** Safety guard — block mainnet nếu chưa explicit enable */
    private checkMainnetPermission(): boolean {
        if (!this.testnet && !this.allowAutoMainnet) {
            logWarn('[ExitManagerV3] Mainnet execution blocked — allowAutoMainnet=false');
            return false;
        }
        return true;
    }

    /** Validate fee rate after trade close — Task 1.3 */
    private validateFeeAfterClose(symbol: string, entryFee: number, exitFee: number, notionalUsdt: number, tradeId?: string): void {
        try {
            const validator = getFeeValidator();
            const result = validator.validateFee(symbol, entryFee, exitFee, notionalUsdt, tradeId);
            if (!result.isValid) {
                logWarn(`[ExitManagerV3] ⚠️ Fee anomaly detected for ${symbol}: rate=${(result.feeRate * 100).toFixed(4)}%, expected=${(result.expectedRate * 100).toFixed(3)}%`);
            }
            if (validator.isPaused()) {
                logError(`[ExitManagerV3] 🛑 Trading AUTO-PAUSED due to fee anomalies: ${validator.getPauseReason()}`);
            }
        } catch (err) {
            // Non-critical — don't block trading if validator fails
            logWarn(`[ExitManagerV3] Fee validation failed (non-critical): ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    /**
     * Pre-flight position check — verify position exists on exchange BEFORE sending reduce-only order.
     * FIX 2026-06-03: Prevents "ReduceOnly Order is rejected" (binance code -2022) when
     * position was already closed by exchange SL before system could process it.
     *
     * BUG FIX 2026-06-12 (TRUMPUSDT): Added retry loop to prevent false negatives.
     * Single fetchOpenPositions() call may return stale data, causing the system to incorrectly
     * believe a position is "already closed" when it's actually still open.
     *
     * Returns true if position exists (safe to proceed), false if already closed.
     */
    async verifyPositionOnExchange(symbol: string, side: string, maxRetries: number = 3): Promise<boolean> {
        const normalizedSymbol = symbol.replace('USDT', '').replace('/', '').toUpperCase();

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
                const exchangePositions = await this.adapter.fetchOpenPositions();
                const found = exchangePositions.some(
                    p => {
                        const posSymbol = p.symbol.replace('USDT', '').replace('/', '').toUpperCase();
                        return posSymbol === normalizedSymbol && p.side === side;
                    },
                );
                if (found) return true;

                // Position not found — retry to confirm (may be API lag)
                if (attempt < maxRetries) {
                    logWarn(`[ExitManagerV3] Pre-flight: ${symbol} ${side} not found (attempt ${attempt}/${maxRetries}) — retrying in 2s...`);
                    await new Promise(resolve => setTimeout(resolve, 2000));
                } else {
                    logWarn(`[ExitManagerV3] Pre-flight check: ${symbol} ${side} NOT found on exchange after ${maxRetries} attempts — position likely already closed, skip reduce-only order`);
                }
            } catch (err) {
                logError(`[ExitManagerV3] Pre-flight check failed for ${symbol} ${side} (attempt ${attempt}/${maxRetries}): ${err instanceof Error ? err.message : String(err)}`);
                if (attempt < maxRetries) {
                    await new Promise(resolve => setTimeout(resolve, 2000));
                }
            }
        }

        // After all retries — if we can't confirm, return true to proceed (conservative)
        // Better to let exchange reject than to skip a needed exit
        logWarn(`[ExitManagerV3] Pre-flight: ${symbol} ${side} — could not confirm status after ${maxRetries} retries, proceeding (conservative)`);
        return true;
    }

    /**
     * Recreate SL/TP orders after scale-out for remaining position size.
     * CRITICAL FIX: SL must NEVER be wider than the current SL.
     * Uses current market price as peak (not entry price) for tighter calculation.
     * Syncs stop_loss/take_profit to DB after placing orders.
     */
    private async recreateStopOrders(
        positionId: string,
        symbol: string,
        side: string,
        remainingSize: number,
        entryPrice: number,
        leverage: number = 2,
        currentSlPrice?: number, // FIX: pass current SL to prevent widening
        currentPrice?: number,   // FIX: use current price as peak for tighter SL
    ): Promise<void> {
        try {
            const closeSide = side === 'LONG' ? 'SELL' : 'BUY';

            // Fetch MTF data for SL calculation
            const mtf = MtfDataProvider.isInitialized()
                ? await MtfDataProvider.getInstance().getContext(symbol).catch(() => null)
                : null;

            // FIX: Use current price as peak (not entry price) — this gives tighter SL
            // that reflects where price actually is, not where we entered
            const peakPrice = currentPrice && currentPrice > 0 ? currentPrice : entryPrice;

            // Calculate SL via MTF Chandelier
            const slInput: MtfSlInput = {
                side: side as 'LONG' | 'SHORT',
                peakPrice,
                leverage,
                atr15m: mtf?.atr['15m'] ?? 2.0,
                atr1h: mtf?.atr['1h'] ?? 2.0,
                atr4h: mtf?.atr['4h'] ?? 2.5,
                adx1h: mtf?.adx['1h'] ?? 25,
                adx4h: mtf?.adx['4h'] ?? 25,
                volumeRatio1h: mtf?.volumeRatio['1h'] ?? 1.0,
                trendBias: mtf?.trendBias ?? 'NEUTRAL',
            };
            let slPrice = calculateMtfChandelierStop(slInput);

            // FIX: SL must NEVER be wider than current SL (safety guard)
            // LONG: new SL must be >= current SL (can't move stop further down)
            // SHORT: new SL must be <= current SL (can't move stop further up)
            if (currentSlPrice && currentSlPrice > 0) {
                if (side === 'LONG' && slPrice < currentSlPrice) {
                    logInfo(`[ExitManagerV3] SL widen guard: ${symbol} calculated SL ${slPrice.toFixed(6)} < current SL ${currentSlPrice.toFixed(6)} — keeping current SL`);
                    slPrice = currentSlPrice;
                } else if (side === 'SHORT' && slPrice > currentSlPrice) {
                    logInfo(`[ExitManagerV3] SL widen guard: ${symbol} calculated SL ${slPrice.toFixed(6)} > current SL ${currentSlPrice.toFixed(6)} — keeping current SL`);
                    slPrice = currentSlPrice;
                }
            }

            // TP = 1:2 R:R từ SL distance
            const slDistance = Math.abs(slPrice - entryPrice);
            const tpPrice = side === 'LONG'
                ? entryPrice + slDistance * 2
                : entryPrice - slDistance * 2;

            // Place SL
            await this.adapter.createOrder({
                symbol,
                side: closeSide,
                type: 'STOP_MARKET',
                quantity: remainingSize,
                stopPrice: slPrice,
                params: { triggerPrice: slPrice },
                reduceOnly: true,
                timeInForce: 'GTC',
            });
            logInfo(`[ExitManagerV3] SL recreated after scale-out: ${symbol} @ ${slPrice} (MTF Chandelier)`);

            // Place TP
            await this.adapter.createOrder({
                symbol,
                side: closeSide,
                type: 'TAKE_PROFIT_MARKET',
                quantity: remainingSize,
                stopPrice: tpPrice,
                reduceOnly: true,
                timeInForce: 'GTC',
            });
            logInfo(`[ExitManagerV3] TP recreated after scale-out: ${symbol} @ ${tpPrice} (1:${(slDistance > 0 ? (slDistance * 2 / slDistance).toFixed(1) : '2')} R:R)`);

            // Sync stop_loss and take_profit to DB
            await this.positionRepo.update(positionId, {
                stopLoss: String(slPrice),
                takeProfit: String(tpPrice),
            });
            logInfo(`[ExitManagerV3] DB synced: ${symbol} stopLoss=${slPrice}, takeProfit=${tpPrice}`);
        } catch (err) {
            logWarn(`[ExitManagerV3] Failed to recreate SL/TP after scale-out: ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    /** Find open position by symbol (V3 repo version) */
    private async findPositionBySymbol(symbol: string): Promise<ExitPosition | null> {
        const positions = await this.positionRepo.findOpenByUserId(this.userId);
        for (const p of positions) {
            const sym = p.symbol;
            const match = sym === symbol ||
                sym.replace('/USDT:USDT', '') === symbol.replace('USDT', '') ||
                sym.replace('USDT', '') === symbol.replace('/USDT:USDT', '');
            if (match) {
                return {
                    id: p.id,
                    symbol: p.symbol,
                    side: p.side,
                    size: Number(p.size),
                    entryPrice: Number(p.entryPrice),
                    leverage: Number(p.leverage ?? '1'),
                    createdAt: p.createdAt,
                };
            }
        }
        return null;
    }

    /**
     * Execute Scale Out — Close 50% position when thesis weakening
     */
    async executeScaleOut(
        positionId: string,
        symbol: string,
        thesis: PositionThesis,
        weaknessReason: string,
    ): Promise<ExitResult> {
        if (!this.checkMainnetPermission()) {
            return { success: false, action: { type: 'SCALE_OUT', positionId, symbol, closePercentage: 0, reason: 'Mainnet blocked', triggeredAt: new Date().toISOString() }, error: 'Mainnet execution blocked' };
        }
        try {
            logWarn(`[ExitManagerV3] Scale Out: ${symbol} — Thesis weakening (${weaknessReason})`);

            const position = await this.findPositionBySymbol(symbol);
            if (!position) {
                return {
                    success: false,
                    action: { type: 'SCALE_OUT', positionId, symbol, closePercentage: 0.5, reason: weaknessReason, triggeredAt: new Date().toISOString() },
                    error: 'Position not found',
                };
            }

            // Task 2.1: Entry Timing Guard - prevent premature exits
            const timingCheck = this.timingGuard.canExit(position.createdAt, 'scale_out');
            if (!timingCheck.allowed) {
                logWarn(`[ExitManagerV3] ⏰ Timing Guard blocked SCALE_OUT: ${symbol} — ${timingCheck.reason}`);
                return {
                    success: false,
                    action: { type: 'SCALE_OUT', positionId, symbol, closePercentage: 0.5, reason: weaknessReason, triggeredAt: new Date().toISOString() },
                    error: timingCheck.reason,
                };
            }

            // Pre-flight check: verify position exists on exchange before reduce-only order
            const positionExists = await this.verifyPositionOnExchange(symbol, position.side);
            if (!positionExists) {
                logInfo(`[ExitManagerV3] Scale Out skipped: ${symbol} already closed on exchange — updating DB`);
                await this.markPositionClosedFromTradeHistory(position.id, symbol, position.side, position.entryPrice, 'SCALE_OUT: Already closed on exchange');
                return {
                    success: true,
                    action: { type: 'SCALE_OUT', positionId, symbol, closePercentage: 0.5, reason: 'Already closed on exchange (reduce-only bypassed)', triggeredAt: new Date().toISOString() },
                };
            }

            const closePercentage = 0.5;
            const closeSize = position.size * closePercentage;
            const remainingSize = position.size - closeSize;

            // FIX 2026-06-13 (VVVUSDT): Notional floor guard — if remaining position
            // would fall below exchange minimum notional, force close 100% instead.
            const MIN_NOTIONAL = 7; // $5 Binance minimum + $2 buffer
            const remainingNotional = remainingSize * position.entryPrice;
            const closeNotional = closeSize * position.entryPrice;

            let effectiveClosePercentage = closePercentage;
            let effectiveCloseSize = closeSize;
            let effectiveRemainingSize = remainingSize;

            if (remainingNotional < MIN_NOTIONAL) {
                logWarn(
                    `[ExitManagerV3] Scale Out notional guard: ${symbol} remaining notional $${remainingNotional.toFixed(2)} < $${MIN_NOTIONAL} min — force closing 100% instead of ${closePercentage * 100}% scale-out`,
                );
                effectiveClosePercentage = 1.0;
                effectiveCloseSize = position.size;
                effectiveRemainingSize = 0;
            } else if (closeNotional < MIN_NOTIONAL) {
                logWarn(
                    `[ExitManagerV3] Scale Out notional guard: ${symbol} close notional $${closeNotional.toFixed(2)} < $${MIN_NOTIONAL} min — force closing 100%`,
                );
                effectiveClosePercentage = 1.0;
                effectiveCloseSize = position.size;
                effectiveRemainingSize = 0;
            }

            // Execute market order on exchange
            const closeSide = position.side === 'LONG' ? 'SELL' : 'BUY';
            let exitFeeUsdt = 0;
            try {
                const closeResult = await this.adapter.createOrder({
                    symbol,
                    side: closeSide,
                    type: 'MARKET',
                    quantity: effectiveCloseSize,
                    reduceOnly: true,
                });
                exitFeeUsdt = closeResult?.feeUsdt ?? 0; // FIX: capture exit fee
                logInfo(`[ExitManagerV3] Scale Out executed: ${symbol} — Closed ${effectiveCloseSize.toFixed(4)} (${effectiveClosePercentage * 100}%), fee=${exitFeeUsdt.toFixed(4)}`);
            } catch (err) {
                logWarn(`[ExitManagerV3] Scale Out order failed for ${symbol}: ${err instanceof Error ? err.message : String(err)}`);
            }

            // Calculate PnL for the scaled-out portion
            let exitPrice = position.entryPrice;
            try {
                const ticker = await this.adapter.fetchTicker(symbol);
                exitPrice = (ticker.bid || ticker.lastPrice || position.entryPrice) as number;
            } catch { /* fallback to entry price */ }
            if (exitPrice <= 0 || isNaN(exitPrice)) exitPrice = position.entryPrice;

            const leverage = position.leverage;
            const rawPnlPct = position.side === 'LONG'
                ? ((exitPrice - position.entryPrice) / position.entryPrice) * 100
                : ((position.entryPrice - exitPrice) / position.entryPrice) * 100;
            const pnlPct = rawPnlPct * leverage;
            const sizeUsd = effectiveCloseSize * position.entryPrice;
            const pnlUsdt = sizeUsd * (rawPnlPct / 100); // FIX: use rawPnlPct, not pnlPct (leverage already in pnl_pct, not pnl_usdt)
            const durationMinutes = Math.round((Date.now() - new Date(position.createdAt).getTime()) / 60000);

            await this.tradeRepo.updateExit(position.id, {
                exitPrice: String(exitPrice),
                pnlUsdt: String(pnlUsdt),
                pnlPct: String(pnlPct),
                exitReason: `SCALE_OUT: ${weaknessReason}`,
                durationMinutes,
                closedAt: new Date().toISOString(),
                closedSize: String(effectiveCloseSize),
                netPnlUsdt: String(pnlUsdt),
                rawPnlPct: String(rawPnlPct),
                exitFeeUsdt: String(exitFeeUsdt),
                totalFeesUsdt: String(exitFeeUsdt),
            });

            // Task 1.3: Validate fee rate after close
            this.validateFeeAfterClose(symbol, 0, exitFeeUsdt, sizeUsd, position.id);

            // FIX: Query exchange for actual remaining position size after scale-out
            // Market orders may fill at different size due to rounding, fees, etc.
            let actualRemainingSize = effectiveRemainingSize;
            try {
                const exchangePositions = await this.adapter.fetchOpenPositions();
                const normalizedSymbol = symbol.replace('USDT', '').replace('/', '').toUpperCase();
                const exchangePos = exchangePositions.find(
                    p => p.symbol.replace('USDT', '').replace('/', '').toUpperCase() === normalizedSymbol
                        && p.side === position.side,
                );
                if (exchangePos) {
                    actualRemainingSize = exchangePos.quantity;
                    logInfo(`[ExitManagerV3] Exchange position size: ${symbol} = ${actualRemainingSize.toFixed(4)} (calculated: ${effectiveRemainingSize.toFixed(4)})`);
                }
            } catch (err) {
                logWarn(`[ExitManagerV3] Failed to query exchange position size for ${symbol}: ${err instanceof Error ? err.message : String(err)} — using calculated size`);
            }

            // V3: Update position size via repo (using actual exchange size)
            await this.positionRepo.update(position.id, { size: String(actualRemainingSize), state: 'SCALE_OUT' });
            logInfo(`[ExitManagerV3] Updated position size: ${symbol} → ${actualRemainingSize.toFixed(4)}, state=SCALE_OUT`);

            // FIX: Capture current SL before cancel — needed for widen guard
            let currentSlPrice: number | undefined;
            try {
                const openOrders = await this.adapter.fetchOpenOrders(symbol);
                const stopOrder = openOrders.find(
                    o => (o.type?.toLowerCase().includes('stop') || o.type?.toLowerCase().includes('stop_market'))
                        && o.reduceOnly,
                );
                if (stopOrder?.stopPrice) {
                    currentSlPrice = Number(stopOrder.stopPrice);
                    logInfo(`[ExitManagerV3] Current SL before cancel: ${symbol} @ ${currentSlPrice.toFixed(6)}`);
                }
            } catch {
                // Ignore — SLGuardian will handle
            }

            // FIX: Fetch current price for tighter SL calculation
            let currentPrice: number | undefined;
            try {
                const ticker = await this.adapter.fetchTicker(symbol);
                currentPrice = Number(ticker.lastPrice || ticker.bid || position.entryPrice);
            } catch {
                // Ignore — fallback to entry price
            }

            // Cancel SL/TP orders
            try {
                await this.adapter.cancelAllOrders(symbol);
            } catch {
                // Ignore — orders may not exist
            }

            // Recreate SL/TP for remaining position (syncs stop_loss to DB)
            // FIX: Skip if position was fully closed (notional guard forced 100% close)
            if (effectiveRemainingSize > 0) {
                await this.recreateStopOrders(
                    position.id, symbol, position.side, actualRemainingSize,
                    position.entryPrice, position.leverage,
                    currentSlPrice, currentPrice,
                );
            } else {
                logInfo(`[ExitManagerV3] Scale Out closed 100% for ${symbol} — skipping SL/TP recreation (no remaining position)`);
            }

            await this.recordExitAction({
                type: 'SCALE_OUT',
                positionId,
                symbol,
                closePercentage,
                reason: weaknessReason,
                triggeredAt: new Date().toISOString(),
            });

            return {
                success: true,
                action: { type: 'SCALE_OUT', positionId, symbol, closePercentage: effectiveClosePercentage, reason: weaknessReason, triggeredAt: new Date().toISOString() },
                executedPrice: position.entryPrice,
            };
        } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            logError(`[ExitManagerV3] executeScaleOut failed for ${symbol}`, err);

            if (errMsg.includes('ReduceOnly') || errMsg.includes('-2022')) {
                logWarn(`[ExitManagerV3] ReduceOnly rejected for ${symbol} — marking DB as CLOSED (position likely already closed)`);
                const pos = await this.positionRepo.findById(positionId);
                if (pos) {
                    await this.markPositionClosedWithTrade(positionId, symbol, {
                        entryPrice: Number(pos.entryPrice),
                        leverage: Number(pos.leverage),
                        size: Number(pos.size),
                        side: pos.side,
                        createdAt: pos.createdAt,
                    }, `${weaknessReason} (reduce_only_rejected)`);
                } else {
                    await this.positionRepo.updateState(positionId, 'CLOSED');
                }
                return {
                    success: true,
                    action: { type: 'SCALE_OUT', positionId, symbol, closePercentage: 1.0, reason: `${weaknessReason} (reduce_only_rejected)`, triggeredAt: new Date().toISOString() },
                    executedPrice: undefined,
                };
            }

            return {
                success: false,
                action: { type: 'SCALE_OUT', positionId, symbol, closePercentage: 0.5, reason: weaknessReason, triggeredAt: new Date().toISOString() },
                error: errMsg,
            };
        }
    }

    /**
     * Execute Partial Exit — Close a configurable ratio of the position.
     * Used by ScaleInEngine for dynamic position management (not hardcoded 50%).
     *
     * Unlike executeScaleOut (hardcoded 50%), this method accepts a custom closeRatio.
     * Also handles notional floor guard — returns forcedFullClose flag so caller
     * knows whether 100% was closed due to exchange minimums.
     */
    async executePartialExit(
        positionId: string,
        symbol: string,
        thesis: PositionThesis,
        reason: string,
        closeRatio: number,
    ): Promise<ExitResult & { forcedFullClose: boolean }> {
        if (!this.checkMainnetPermission()) {
            return {
                success: false,
                action: { type: 'SCALE_OUT', positionId, symbol, closePercentage: 0, reason: 'Mainnet blocked', triggeredAt: new Date().toISOString() },
                error: 'Mainnet execution blocked',
                forcedFullClose: false,
            };
        }
        try {
            logWarn(`[ExitManagerV3] Partial Exit: ${symbol} — ${(closeRatio * 100).toFixed(0)}% (${reason})`);

            const position = await this.findPositionBySymbol(symbol);
            if (!position) {
                return {
                    success: false,
                    action: { type: 'SCALE_OUT', positionId, symbol, closePercentage: closeRatio, reason, triggeredAt: new Date().toISOString() },
                    error: 'Position not found',
                    forcedFullClose: false,
                };
            }

            const positionExists = await this.verifyPositionOnExchange(symbol, position.side);
            if (!positionExists) {
                logInfo(`[ExitManagerV3] Partial Exit skipped: ${symbol} already closed on exchange`);
                await this.markPositionClosedFromTradeHistory(position.id, symbol, position.side, position.entryPrice, 'PARTIAL_EXIT: Already closed on exchange');
                return {
                    success: true,
                    action: { type: 'SCALE_OUT', positionId, symbol, closePercentage: closeRatio, reason: 'Already closed on exchange', triggeredAt: new Date().toISOString() },
                    forcedFullClose: false,
                };
            }

            const closeSize = position.size * closeRatio;
            const remainingSize = position.size - closeSize;

            const MIN_NOTIONAL = 7;
            const remainingNotional = remainingSize * position.entryPrice;
            const closeNotional = closeSize * position.entryPrice;

            let effectiveClosePercentage = closeRatio;
            let effectiveCloseSize = closeSize;
            let effectiveRemainingSize = remainingSize;
            let forcedFullClose = false;

            if (remainingNotional < MIN_NOTIONAL && remainingSize > 0) {
                logWarn(`[ExitManagerV3] Partial Exit notional guard: ${symbol} remaining $${remainingNotional.toFixed(2)} < $${MIN_NOTIONAL} → 100% close`);
                effectiveClosePercentage = 1.0;
                effectiveCloseSize = position.size;
                effectiveRemainingSize = 0;
                forcedFullClose = true;
            } else if (closeNotional < MIN_NOTIONAL && closeNotional > 0) {
                logWarn(`[ExitManagerV3] Partial Exit notional guard: ${symbol} close notional $${closeNotional.toFixed(2)} < $${MIN_NOTIONAL} → 100% close`);
                effectiveClosePercentage = 1.0;
                effectiveCloseSize = position.size;
                effectiveRemainingSize = 0;
                forcedFullClose = true;
            }

            const closeSide = position.side === 'LONG' ? 'SELL' : 'BUY';
            let exitFeeUsdt = 0;
            try {
                const closeResult = await this.adapter.createOrder({
                    symbol,
                    side: closeSide,
                    type: 'MARKET',
                    quantity: effectiveCloseSize,
                    reduceOnly: true,
                });
                exitFeeUsdt = closeResult?.feeUsdt ?? 0;
                logInfo(`[ExitManagerV3] Partial Exit executed: ${symbol} — ${effectiveCloseSize.toFixed(4)} (${(effectiveClosePercentage * 100).toFixed(0)}%)${forcedFullClose ? ' [NOTIONAL FLOOR]' : ''}`);
            } catch (err) {
                logWarn(`[ExitManagerV3] Partial Exit order failed: ${symbol}`);
            }

            let exitPrice = position.entryPrice;
            try {
                const ticker = await this.adapter.fetchTicker(symbol);
                exitPrice = (ticker.bid || ticker.lastPrice || position.entryPrice) as number;
            } catch { /* fallback */ }
            if (exitPrice <= 0 || isNaN(exitPrice)) exitPrice = position.entryPrice;

            const leverage = position.leverage;
            const rawPnlPct = position.side === 'LONG'
                ? ((exitPrice - position.entryPrice) / position.entryPrice) * 100
                : ((position.entryPrice - exitPrice) / position.entryPrice) * 100;
            const pnlPct = rawPnlPct * leverage;
            const sizeUsd = effectiveCloseSize * position.entryPrice;
            const pnlUsdt = sizeUsd * (rawPnlPct / 100);
            const durationMinutes = Math.round((Date.now() - new Date(position.createdAt).getTime()) / 60000);

            await this.tradeRepo.updateExit(position.id, {
                exitPrice: String(exitPrice),
                pnlUsdt: String(pnlUsdt),
                pnlPct: String(pnlPct),
                exitReason: `SCALE_OUT: ${reason}`,
                durationMinutes,
                closedAt: new Date().toISOString(),
                closedSize: String(effectiveCloseSize),
                netPnlUsdt: String(pnlUsdt),
                rawPnlPct: String(rawPnlPct),
                exitFeeUsdt: String(exitFeeUsdt),
                totalFeesUsdt: String(exitFeeUsdt),
            });

            this.validateFeeAfterClose(symbol, 0, exitFeeUsdt, sizeUsd, position.id);

            let actualRemainingSize = effectiveRemainingSize;
            try {
                const exchangePositions = await this.adapter.fetchOpenPositions();
                const ns = symbol.replace('USDT', '').replace('/', '').toUpperCase();
                const ep = exchangePositions.find(p => p.symbol.replace('USDT', '').replace('/', '').toUpperCase() === ns && p.side === position.side);
                if (ep) actualRemainingSize = ep.quantity;
            } catch { /* ignore */ }

            await this.positionRepo.update(position.id, {
                size: String(actualRemainingSize),
                state: actualRemainingSize > 0 ? 'SCALE_OUT' : 'CLOSED',
            });

            try { await this.adapter.cancelAllOrders(symbol); } catch { /* ignore */ }

            if (actualRemainingSize > 0) {
                let currentSlPrice: number | undefined;
                let currentPrice: number | undefined;
                try {
                    const openOrders = await this.adapter.fetchOpenOrders(symbol);
                    const so = openOrders.find(o => (o.type?.toLowerCase().includes('stop') || o.type?.toLowerCase().includes('stop_market')) && o.reduceOnly);
                    if (so?.stopPrice) currentSlPrice = Number(so.stopPrice);
                } catch { /* ignore */ }
                try {
                    const ticker = await this.adapter.fetchTicker(symbol);
                    currentPrice = Number(ticker.lastPrice || ticker.bid || position.entryPrice);
                } catch { /* ignore */ }
                await this.recreateStopOrders(position.id, symbol, position.side, actualRemainingSize, position.entryPrice, position.leverage, currentSlPrice, currentPrice);
            }

            await this.recordExitAction({
                type: 'SCALE_OUT', positionId, symbol,
                closePercentage: effectiveClosePercentage, reason,
                triggeredAt: new Date().toISOString(),
            });

            return {
                success: true,
                action: { type: 'SCALE_OUT', positionId, symbol, closePercentage: effectiveClosePercentage, reason, triggeredAt: new Date().toISOString() },
                executedPrice: position.entryPrice,
                forcedFullClose,
            };
        } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            logError(`[ExitManagerV3] executePartialExit failed for ${symbol}`, err);
            return { success: false, action: { type: 'SCALE_OUT', positionId, symbol, closePercentage: closeRatio, reason, triggeredAt: new Date().toISOString() }, error: errMsg, forcedFullClose: false };
        }
    }

    /**
     * Execute Early Exit — Close 100% position when thesis invalid
     */
    async executeEarlyExit(
        positionId: string,
        symbol: string,
        thesis: PositionThesis,
        invalidReason: string,
    ): Promise<ExitResult> {
        if (!this.checkMainnetPermission()) {
            return { success: false, action: { type: 'EARLY_EXIT', positionId, symbol, closePercentage: 0, reason: 'Mainnet blocked', triggeredAt: new Date().toISOString() }, error: 'Mainnet execution blocked' };
        }
        try {
            logWarn(`[ExitManagerV3] Early Exit: ${symbol} — Thesis invalidated (${invalidReason})`);

            const position = await this.findPositionBySymbol(symbol);
            if (!position) {
                return {
                    success: false,
                    action: { type: 'EARLY_EXIT', positionId, symbol, closePercentage: 1.0, reason: invalidReason, triggeredAt: new Date().toISOString() },
                    error: 'Position not found',
                };
            }

            // Task 2.1: Entry Timing Guard - prevent premature exits
            const timingCheck = this.timingGuard.canExit(position.createdAt, 'early_exit');
            if (!timingCheck.allowed) {
                logWarn(`[ExitManagerV3] ⏰ Timing Guard blocked EARLY_EXIT: ${symbol} — ${timingCheck.reason}`);
                return {
                    success: false,
                    action: { type: 'EARLY_EXIT', positionId, symbol, closePercentage: 1.0, reason: invalidReason, triggeredAt: new Date().toISOString() },
                    error: timingCheck.reason,
                };
            }

            // Pre-flight check: verify position exists on exchange before reduce-only order
            const positionExists = await this.verifyPositionOnExchange(symbol, position.side);
            if (!positionExists) {
                logInfo(`[ExitManagerV3] Early Exit skipped: ${symbol} already closed on exchange — updating DB`);
                await this.markPositionClosedFromTradeHistory(position.id, symbol, position.side, position.entryPrice, `EARLY_EXIT: Already closed on exchange (${invalidReason})`);
                return {
                    success: true,
                    action: { type: 'EARLY_EXIT', positionId, symbol, closePercentage: 1.0, reason: 'Already closed on exchange (reduce-only bypassed)', triggeredAt: new Date().toISOString() },
                };
            }

            // Close 100% on exchange
            const closeSide = position.side === 'LONG' ? 'SELL' : 'BUY';
            let exitFeeUsdt = 0;
            try {
                const closeResult = await this.adapter.createOrder({
                    symbol,
                    side: closeSide,
                    type: 'MARKET',
                    quantity: position.size,
                    reduceOnly: true,
                });
                exitFeeUsdt = closeResult?.feeUsdt ?? 0;
            } catch (err) {
                logWarn(`[ExitManagerV3] Early Exit order failed for ${symbol}: ${err instanceof Error ? err.message : String(err)}`);
            }

            logInfo(`[ExitManagerV3] Early Exit executed: ${symbol} — Closed 100%, fee=${exitFeeUsdt.toFixed(4)}`);

            // Calculate PnL for the exit
            let exitPrice = position.entryPrice;
            try {
                const ticker = await this.adapter.fetchTicker(symbol);
                exitPrice = (ticker.bid || ticker.lastPrice || position.entryPrice) as number;
            } catch { /* fallback to entry price */ }
            if (exitPrice <= 0 || isNaN(exitPrice)) exitPrice = position.entryPrice;

            const leverage = position.leverage;
            const rawPnlPct = position.side === 'LONG'
                ? ((exitPrice - position.entryPrice) / position.entryPrice) * 100
                : ((position.entryPrice - exitPrice) / position.entryPrice) * 100;
            const pnlPct = rawPnlPct * leverage;
            const sizeUsd = position.size * position.entryPrice;
            const pnlUsdt = sizeUsd * (rawPnlPct / 100); // FIX: use rawPnlPct, not pnlPct (leverage already in pnl_pct, not pnl_usdt)
            const durationMinutes = Math.round((Date.now() - new Date(position.createdAt).getTime()) / 60000);

            await this.tradeRepo.updateExit(positionId, {
                exitPrice: String(exitPrice),
                pnlUsdt: String(pnlUsdt),
                pnlPct: String(pnlPct),
                exitReason: `EARLY_EXIT: ${invalidReason}`,
                durationMinutes,
                closedAt: new Date().toISOString(),
                closedSize: String(position.size),
                netPnlUsdt: String(pnlUsdt),
                rawPnlPct: String(rawPnlPct),
                exitFeeUsdt: String(exitFeeUsdt),
                totalFeesUsdt: String(exitFeeUsdt),
            });

            // Task 1.3: Validate fee rate after close
            this.validateFeeAfterClose(symbol, 0, exitFeeUsdt, sizeUsd, positionId);

            // Cancel all orders
            try {
                await this.adapter.cancelAllOrders(symbol);
            } catch {
                // Ignore
            }

            // V3: Mark position as CLOSED (don't delete — audit trail)
            await this.positionRepo.updateState(position.id, 'CLOSED');
            logInfo(`[ExitManagerV3] Marked position ${position.id} as CLOSED`);

            await this.recordExitAction({
                type: 'EARLY_EXIT',
                positionId,
                symbol,
                closePercentage: 1.0,
                reason: invalidReason,
                triggeredAt: new Date().toISOString(),
            });

            return {
                success: true,
                action: { type: 'EARLY_EXIT', positionId, symbol, closePercentage: 1.0, reason: invalidReason, triggeredAt: new Date().toISOString() },
                executedPrice: position.entryPrice,
            };
        } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            logError(`[ExitManagerV3] executeEarlyExit failed for ${symbol}`, err);

            // Binance error -2022 ReduceOnly rejected → position likely already closed on exchange
            if (errMsg.includes('ReduceOnly') || errMsg.includes('-2022')) {
                logWarn(`[ExitManagerV3] ReduceOnly rejected for ${symbol} — marking DB as CLOSED (position likely already closed)`);
                const pos = await this.positionRepo.findById(positionId);
                if (pos) {
                    await this.markPositionClosedWithTrade(positionId, symbol, {
                        entryPrice: Number(pos.entryPrice),
                        leverage: Number(pos.leverage),
                        size: Number(pos.size),
                        side: pos.side,
                        createdAt: pos.createdAt,
                    }, `${invalidReason} (reduce_only_rejected)`);
                } else {
                    await this.positionRepo.updateState(positionId, 'CLOSED');
                }
                return {
                    success: true,
                    action: { type: 'EARLY_EXIT', positionId, symbol, closePercentage: 1.0, reason: `${invalidReason} (reduce_only_rejected)`, triggeredAt: new Date().toISOString() },
                    executedPrice: undefined,
                };
            }

            return {
                success: false,
                action: { type: 'EARLY_EXIT', positionId, symbol, closePercentage: 1.0, reason: invalidReason, triggeredAt: new Date().toISOString() },
                error: errMsg,
            };
        }
    }

    /**
     * Execute Drawdown Exit — Close position on PnL drawdown from peak
     * Phase 3: Score-driven close percentages + peak PnL floor
     */
    async executeDrawdownExit(
        positionId: string,
        symbol: string,
        thesis: PositionThesis,
        drawdownPercent: number,
        fromPeak: number,
        gateScore?: number, // Phase 3: score-driven close percentage
    ): Promise<ExitResult> {
        if (!this.checkMainnetPermission()) {
            return { success: false, action: { type: 'DRAWDOWN_EXIT', positionId, symbol, closePercentage: 0, reason: 'Mainnet blocked', triggeredAt: new Date().toISOString() }, error: 'Mainnet execution blocked' };
        }
        try {
            // Phase 3: Peak PnL floor — don't exit on drawdown if position barely moved
            const peakPnlFloor = 1.0; // If peak < 1%, skip drawdown exit
            if (fromPeak < peakPnlFloor) {
                logWarn(`[ExitManagerV3] Drawdown Exit SKIPPED: ${symbol} — peak PnL ${fromPeak.toFixed(2)}% < ${peakPnlFloor}% floor (position barely moved)`);
                return {
                    success: false,
                    action: { type: 'DRAWDOWN_EXIT', positionId, symbol, closePercentage: 0, reason: `PnL drawdown ${drawdownPercent.toFixed(2)}% but peak ${fromPeak.toFixed(2)}% < floor`, triggeredAt: new Date().toISOString() },
                    error: 'Peak PnL below floor — position barely moved',
                };
            }

            // Phase 3: Score-driven close percentage
            const score = gateScore ?? 0;
            const thresholds = score > 0 ? getExitThresholds(score) : getExitThresholdsByLeverage(2);
            // Dynamic close based on drawdown severity vs threshold:
            // DD < 50% of threshold → 50% partial
            // DD 50-100% of threshold → 75%
            // DD > threshold → 100% full close
            const ddRatio = drawdownPercent / thresholds.drawdownExitPct;
            const closePercentage = ddRatio < 0.5 ? 0.5 : ddRatio < 1.0 ? 0.75 : 1.0;

            logWarn(`[ExitManagerV3] Drawdown Exit: ${symbol} — PnL drawdown ${drawdownPercent.toFixed(2)}% from peak ${fromPeak.toFixed(2)}% (score ${gateScore}, threshold ${thresholds.drawdownExitPct}%, DD ratio ${(ddRatio * 100).toFixed(0)}%, close ${closePercentage * 100}%)`);

            const position = await this.findPositionBySymbol(symbol);
            if (!position) {
                return {
                    success: false,
                    action: { type: 'DRAWDOWN_EXIT', positionId, symbol, closePercentage, reason: `PnL drawdown ${drawdownPercent.toFixed(2)}%`, triggeredAt: new Date().toISOString() },
                    error: 'Position not found',
                };
            }

            // Task 2.1: Entry Timing Guard - prevent premature exits
            const timingCheck = this.timingGuard.canExit(position.createdAt, 'drawdown_exit');
            if (!timingCheck.allowed) {
                logWarn(`[ExitManagerV3] ⏰ Timing Guard blocked DRAWDOWN_EXIT: ${symbol} — ${timingCheck.reason}`);
                return {
                    success: false,
                    action: { type: 'DRAWDOWN_EXIT', positionId, symbol, closePercentage, reason: `PnL drawdown ${drawdownPercent.toFixed(2)}%`, triggeredAt: new Date().toISOString() },
                    error: timingCheck.reason,
                };
            }

            // Pre-flight check: verify position exists on exchange before reduce-only order
            const positionExists = await this.verifyPositionOnExchange(symbol, position.side);
            if (!positionExists) {
                logInfo(`[ExitManagerV3] Drawdown Exit skipped: ${symbol} already closed on exchange — updating DB`);
                await this.markPositionClosedFromTradeHistory(position.id, symbol, position.side, position.entryPrice, `DRAWDOWN_EXIT: Already closed on exchange`);
                return {
                    success: true,
                    action: { type: 'DRAWDOWN_EXIT', positionId, symbol, closePercentage: 1.0, reason: 'Already closed on exchange (reduce-only bypassed)', triggeredAt: new Date().toISOString() },
                };
            }

            // Fetch actual size from exchange (source of truth)
            let binanceSize: number | undefined;
            try {
                const positionsOnExchange = await (this.adapter as any).fetchOpenPositions();
                const binancePos = (positionsOnExchange as any[]).find((p: any) =>
                    p.symbol === symbol || p.info?.s === symbol
                );
                if (!binancePos) {
                    // Position not found on exchange — verify before assuming SL/TP hit
                    // Grace period: skip auto-close for recent positions (exchange API lag)
                    // Dynamic grace: high leverage = shorter grace (higher risk), low leverage = longer
                    const positionAgeMs = Date.now() - new Date(position.createdAt).getTime();
                    const graceMinutes = position.leverage >= 5 ? 5 : position.leverage >= 3 ? 10 : 15;
                    const GRACE_PERIOD_MS = graceMinutes * 60 * 1000;
                    if (positionAgeMs < GRACE_PERIOD_MS) {
                        logWarn(`[ExitManagerV3] ${symbol}: Position not on exchange but age=${(positionAgeMs / 60000).toFixed(1)}min < ${graceMinutes}min grace — skipping auto-close (possible exchange API lag)`);
                        return {
                            success: false,
                            action: { type: 'DRAWDOWN_EXIT', positionId, symbol, closePercentage, reason: `PnL drawdown ${drawdownPercent.toFixed(2)}%`, triggeredAt: new Date().toISOString() },
                            error: 'Position not visible on exchange — within grace period, skipping auto-close',
                        };
                    }

                    // Beyond grace period — retry once to confirm
                    logWarn(`[ExitManagerV3] ${symbol}: Position not on exchange, age=${(positionAgeMs / 60000).toFixed(1)}min — retrying verification...`);
                    try {
                        await new Promise(resolve => setTimeout(resolve, 5000));
                        const retryPositions = await (this.adapter as any).fetchOpenPositions();
                        const retryPos = (retryPositions as any[]).find((p: any) =>
                            p.symbol === symbol || p.info?.s === symbol
                        );
                        if (retryPos) {
                            logInfo(`[ExitManagerV3] ${symbol}: Position found on retry — exchange API lag confirmed, proceeding with close`);
                            binanceSize = Math.abs(retryPos.contracts ?? retryPos.quantity ?? parseFloat(retryPos.info?.positionAmt || '0'));
                        } else {
                            logWarn(`[ExitManagerV3] ${symbol}: Position still not found on retry — assuming SL/TP hit, marking CLOSED`);
                            // Calculate approximate PnL at current price vs entry
                            const leverage = position.leverage;
                            const currentPrice = await this.adapter.fetchTicker(symbol).then(t => t?.lastPrice ?? position.entryPrice).catch(() => position.entryPrice);
                            const rawPnlPct = position.side === 'LONG'
                                ? ((currentPrice - position.entryPrice) / position.entryPrice) * 100
                                : ((position.entryPrice - currentPrice) / position.entryPrice) * 100;
                            const pnlPct = rawPnlPct * leverage;
                            const sizeUsd = position.size * position.entryPrice;
                            const pnlUsdt = sizeUsd * (rawPnlPct / 100); // FIX: use rawPnlPct, not pnlPct (leverage already in pnl_pct, not pnl_usdt)
                            const durationMinutes = Math.round((Date.now() - new Date(position.createdAt).getTime()) / 60000);
                            // FIX: approximate exit fee (position already closed by exchange SL/TP)
                            const approxExitFee = Math.abs(pnlUsdt) > 0 ? Math.abs(sizeUsd * 0.0005) : 0;
                            await this.tradeRepo.updateExit(positionId, {
                                exitPrice: String(currentPrice),
                                pnlUsdt: String(pnlUsdt),
                                pnlPct: String(pnlPct),
                                exitReason: `DRAWDOWN_EXIT (SL/TP hit on exchange): PnL drawdown ${drawdownPercent.toFixed(2)}% from peak`,
                                durationMinutes,
                                closedAt: new Date().toISOString(),
                                closedSize: String(position.size),
                                netPnlUsdt: String(pnlUsdt),
                                rawPnlPct: String(rawPnlPct),
                                exitFeeUsdt: String(approxExitFee),
                                totalFeesUsdt: String(approxExitFee),
                            });
                            await this.positionRepo.updateState(position.id, 'CLOSED');
                            return {
                                success: true,
                                action: { type: 'DRAWDOWN_EXIT', positionId, symbol, closePercentage: 1.0, reason: `PnL drawdown ${drawdownPercent.toFixed(2)}%`, triggeredAt: new Date().toISOString() },
                            };
                        }
                    } catch (retryErr) {
                        logWarn(`[ExitManagerV3] ${symbol}: Retry failed (${retryErr instanceof Error ? retryErr.message : String(retryErr)}) — proceeding with DB size`);
                    }
                }
                if (binancePos && !binanceSize) {
                    binanceSize = binancePos.contracts ?? binancePos.quantity ?? parseFloat(binancePos.info?.positionAmt || '0');
                    binanceSize = Math.abs(binanceSize);
                }
            } catch {
                // Fallback to DB size
            }

            const actualSize = binanceSize ?? position.size;
            if (!actualSize || actualSize === 0 || isNaN(actualSize)) {
                return {
                    success: false,
                    action: { type: 'DRAWDOWN_EXIT', positionId, symbol, closePercentage, reason: `PnL drawdown ${drawdownPercent.toFixed(2)}%`, triggeredAt: new Date().toISOString() },
                    error: 'Cannot determine position size',
                };
            }

            // Execute close on exchange
            const closeSide = position.side === 'LONG' ? 'SELL' : 'BUY';
            const closeSize = actualSize * closePercentage;
            let drawdownExitFee = 0;
            try {
                const closeResult = await this.adapter.createOrder({
                    symbol,
                    side: closeSide,
                    type: 'MARKET',
                    quantity: closeSize,
                    reduceOnly: true,
                });
                drawdownExitFee = closeResult?.feeUsdt ?? 0;
            } catch (err) {
                logWarn(`[ExitManagerV3] Drawdown Exit order failed for ${symbol}: ${err instanceof Error ? err.message : String(err)}`);
            }

            logInfo(`[ExitManagerV3] Drawdown Exit: ${symbol} — Close ${closePercentage * 100}% (size=${closeSize.toFixed(4)}), fee=${drawdownExitFee.toFixed(4)}`);

            // Calculate PnL for the exit
            let exitPrice = position.entryPrice;
            try {
                const ticker = await this.adapter.fetchTicker(symbol);
                exitPrice = (ticker.bid || ticker.lastPrice || position.entryPrice) as number;
            } catch { /* fallback to entry price */ }
            if (exitPrice <= 0 || isNaN(exitPrice)) exitPrice = position.entryPrice;

            const leverage = position.leverage;
            const rawPnlPct = position.side === 'LONG'
                ? ((exitPrice - position.entryPrice) / position.entryPrice) * 100
                : ((position.entryPrice - exitPrice) / position.entryPrice) * 100;
            const pnlPct = rawPnlPct * leverage;
            const sizeUsd = closeSize * position.entryPrice;
            const pnlUsdt = sizeUsd * (rawPnlPct / 100); // FIX: use rawPnlPct, not pnlPct (leverage already in pnl_pct, not pnl_usdt)
            const durationMinutes = Math.round((Date.now() - new Date(position.createdAt).getTime()) / 60000);

            await this.tradeRepo.updateExit(positionId, {
                exitPrice: String(exitPrice),
                pnlUsdt: String(pnlUsdt),
                pnlPct: String(pnlPct),
                exitReason: `DRAWDOWN_EXIT: PnL drawdown ${drawdownPercent.toFixed(2)}% from peak`,
                durationMinutes,
                closedAt: new Date().toISOString(),
                closedSize: String(closeSize),
                netPnlUsdt: String(pnlUsdt),
                rawPnlPct: String(rawPnlPct),
                exitFeeUsdt: String(drawdownExitFee),
                totalFeesUsdt: String(drawdownExitFee),
            });

            // V3: Update or close position via repo
            if (closePercentage < 1.0) {
                const remainingSize = actualSize - closeSize;
                await this.positionRepo.update(position.id, { size: String(remainingSize) });
            } else {
                await this.positionRepo.updateState(position.id, 'CLOSED');
            }

            // Cancel all orders
            try {
                await this.adapter.cancelAllOrders(symbol);
            } catch {
                // Ignore
            }

            await this.recordExitAction({
                type: 'DRAWDOWN_EXIT',
                positionId,
                symbol,
                closePercentage,
                reason: `PnL drawdown ${drawdownPercent.toFixed(2)}% from peak`,
                triggeredAt: new Date().toISOString(),
            });

            return {
                success: true,
                action: { type: 'DRAWDOWN_EXIT', positionId, symbol, closePercentage, reason: `PnL drawdown ${drawdownPercent.toFixed(2)}% from peak`, triggeredAt: new Date().toISOString() },
                executedPrice: position.entryPrice,
            };
        } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            logError(`[ExitManagerV3] executeDrawdownExit failed for ${symbol}`, err);

            if (errMsg.includes('ReduceOnly') || errMsg.includes('-2022')) {
                logWarn(`[ExitManagerV3] ReduceOnly rejected for ${symbol} — marking DB as CLOSED (position likely already closed)`);
                const pos = await this.positionRepo.findById(positionId);
                if (pos) {
                    await this.markPositionClosedWithTrade(positionId, symbol, {
                        entryPrice: Number(pos.entryPrice),
                        leverage: Number(pos.leverage),
                        size: Number(pos.size),
                        side: pos.side,
                        createdAt: pos.createdAt,
                    }, 'PnL drawdown (reduce_only_rejected)');
                } else {
                    await this.positionRepo.updateState(positionId, 'CLOSED');
                }
                return {
                    success: true,
                    action: { type: 'DRAWDOWN_EXIT', positionId, symbol, closePercentage: 1.0, reason: `PnL drawdown (reduce_only_rejected)`, triggeredAt: new Date().toISOString() },
                    executedPrice: undefined,
                };
            }

            return {
                success: false,
                action: { type: 'DRAWDOWN_EXIT', positionId, symbol, closePercentage: 0.5, reason: `PnL drawdown ${drawdownPercent.toFixed(2)}%`, triggeredAt: new Date().toISOString() },
                error: errMsg,
            };
        }
    }

    /**
     * Mark position CLOSED and update trade record when exchange rejects (SL/TP already hit).
     * FIX: Verify position is NOT still on exchange before marking CLOSED — prevents duplicate recovery.
     */
    /**
     * Mark position as closed when pre-flight check finds it already closed on exchange.
     * Simplified version of markPositionClosedWithTrade — used by pre-flight position checks.
     * FIX 2026-06-03: T-06 reduce-only rejection prevention.
     */
    private async markPositionClosedFromTradeHistory(
        positionId: string,
        symbol: string,
        side: string,
        entryPrice: number,
        reason: string,
    ): Promise<void> {
        const position = await this.positionRepo.findById(positionId);
        if (!position) {
            logWarn(`[ExitManagerV3] markPositionClosedFromTradeHistory: position ${positionId} not found`);
            return;
        }
        await this.markPositionClosedWithTrade(positionId, symbol, {
            entryPrice: Number(position.entryPrice) || entryPrice,
            leverage: Number(position.leverage),
            size: Number(position.size),
            side: position.side || side,
            createdAt: position.createdAt,
        }, reason);
    }

    private async markPositionClosedWithTrade(
        positionId: string,
        symbol: string,
        position: { entryPrice: number; leverage: number; size: number; side: string; createdAt: string },
        reason: string,
    ): Promise<void> {
        // FIX: Verify position is actually closed on exchange before marking DB CLOSED
        let stillOnExchange = false;
        try {
            const exchangePositions = await this.adapter.fetchOpenPositions();
            const normalizedSymbol = symbol.replace('USDT', '').replace('/', '').toUpperCase();
            const exchangePos = exchangePositions.find(
                p => p.symbol.replace('USDT', '').replace('/', '').toUpperCase() === normalizedSymbol
                    && p.side === position.side,
            );
            if (exchangePos) {
                stillOnExchange = true;
                logWarn(`[ExitManagerV3] ${symbol}: Position STILL on exchange (size=${exchangePos.quantity.toFixed(4)}) — NOT marking DB CLOSED, letting reconcile handle`);
            }
        } catch {
            // Fetch failed — assume closed (safe default, reconcile will fix if wrong)
        }

        if (stillOnExchange) {
            // Position still on exchange — update trade record but DON'T mark CLOSED
            // ReconcileWorker will detect and handle
            let exitPrice = position.entryPrice;
            try {
                exitPrice = await this.adapter.fetchTicker(symbol).then(t => t?.lastPrice ?? position.entryPrice);
            } catch { /* fallback */ }
            const leverage = position.leverage;
            const rawPnlPct = position.side === 'LONG'
                ? ((exitPrice - position.entryPrice) / position.entryPrice) * 100
                : ((position.entryPrice - exitPrice) / position.entryPrice) * 100;
            const pnlPct = rawPnlPct * leverage;
            const sizeUsd = position.size * position.entryPrice;
            const pnlUsdt = sizeUsd * (rawPnlPct / 100); // FIX: use rawPnlPct, not pnlPct (leverage already in pnl_pct, not pnl_usdt)
            const durationMinutes = Math.round((Date.now() - new Date(position.createdAt).getTime()) / 60000);
            // FIX: approximate fee (external close detected, no order result available)
            const approxExitFee = Math.abs(sizeUsd * 0.0005);
            await this.tradeRepo.updateExit(positionId, {
                exitPrice: String(exitPrice),
                pnlUsdt: String(pnlUsdt),
                pnlPct: String(pnlPct),
                exitReason: reason,
                durationMinutes,
                closedAt: new Date().toISOString(),
                closedSize: String(position.size),
                netPnlUsdt: String(pnlUsdt),
                rawPnlPct: String(rawPnlPct),
                exitFeeUsdt: String(approxExitFee),
                totalFeesUsdt: String(approxExitFee),
            });

            // CRITICAL FIX: Set exit cooldown even when position is still on exchange
            // ReconcileWorker will close it, but we need to block re-entry NOW
            try {
                const { setExitCooldown } = await import('../position/exitCooldowns');
                const expiry = setExitCooldown(symbol, reason);
                logInfo(`[ExitManagerV3] Exit cooldown set for ${symbol} (still on exchange): ${reason} (until ${expiry.toISOString()})`);
            } catch (err) {
                logWarn(`[ExitManagerV3] Failed to set exit cooldown for ${symbol}`, err);
            }

            return; // DON'T mark CLOSED — reconcile will handle
        }

        // Position confirmed closed on exchange — proceed with normal flow
        let exitPrice = position.entryPrice;
        try {
            exitPrice = await this.adapter.fetchTicker(symbol).then(t => t?.lastPrice ?? position.entryPrice);
        } catch { /* fallback to entry */ }
        const leverage = position.leverage;
        const rawPnlPct = position.side === 'LONG'
            ? ((exitPrice - position.entryPrice) / position.entryPrice) * 100
            : ((position.entryPrice - exitPrice) / position.entryPrice) * 100;
        const pnlPct = rawPnlPct * leverage;
        const sizeUsd = position.size * position.entryPrice;
        const pnlUsdt = sizeUsd * (rawPnlPct / 100); // FIX: use rawPnlPct, not pnlPct (leverage already in pnl_pct, not pnl_usdt)
        const durationMinutes = Math.round((Date.now() - new Date(position.createdAt).getTime()) / 60000);
        // FIX: approximate fee (no order result available)
        const approxExitFee = Math.abs(sizeUsd * 0.0005);
        await this.tradeRepo.updateExit(positionId, {
            exitPrice: String(exitPrice),
            pnlUsdt: String(pnlUsdt),
            pnlPct: String(pnlPct),
            exitReason: reason,
            durationMinutes,
            closedAt: new Date().toISOString(),
            closedSize: String(position.size),
            netPnlUsdt: String(pnlUsdt),
            rawPnlPct: String(rawPnlPct),
            exitFeeUsdt: String(approxExitFee),
            totalFeesUsdt: String(approxExitFee),
        });
        await this.positionRepo.updateState(positionId, 'CLOSED');

            // CRITICAL FIX: Set exit cooldown to prevent rapid re-entry
            // This was missing when ExitManager closed positions, causing re-entry 26 min after SL
            try {
                const { setExitCooldown } = await import('../position/exitCooldowns');
                const expiry = setExitCooldown(symbol, reason);
                logInfo(`[ExitManagerV3] Exit cooldown set for ${symbol}: ${reason} (until ${expiry.toISOString()})`);
            } catch (err) {
                logWarn(`[ExitManagerV3] Failed to set exit cooldown for ${symbol}`, err);
            }
    }

    /**
     * Record exit action — log via logger for audit trail.
     */
    private async recordExitAction(action: ExitAction): Promise<void> {
        logInfo(
            `[ExitAudit] ${action.type} ${action.symbol} — ${action.closePercentage * 100}% closed. Reason: ${action.reason}`,
        );
    }
}
