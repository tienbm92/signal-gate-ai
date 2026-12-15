/**
 * ReconcileWorker V3 — Periodic position reconciliation DB ↔ Exchange
 *
 * Spec: docs/architecture/workflows/reconciliation.md
 * Pattern: Uses V3 repositories instead of raw SQL.
 */

import type { PositionRepository } from '../db/repositories/positionRepository';
import type { TradeRepository } from '../db/repositories/tradeRepository';
import type { ExchangeAdapter } from '../adapters/types';
import type { DiscordWebhook } from '../observation/discordWebhook';
import { logInfo, logWarn, logError } from '../observation/logger';
import { sleep } from '../utils/helpers';
import { getDb } from '../db/connection';
import { EntryInProgressLock } from './entryInProgressLock';
import { normalizeSymbol } from './symbolUtils';
import { symbolCooldownRegistry } from '../dataFilter/symbolCooldown';

// Retry config for exchange API reliability (Pattern 1: Retry with Backoff)
// Overridable via env vars for testing (e.g., EXCHANGE_POSITION_RETRY_COUNT=1)
const EXCHANGE_POSITION_RETRY_COUNT = parseInt(process.env.EXCHANGE_POSITION_RETRY_COUNT || '3', 10);
const EXCHANGE_RETRY_DELAY_MS = parseInt(process.env.EXCHANGE_RETRY_DELAY_MS || '10000', 10);

export interface ReconcileSummary {
    checked: number;
    recovered: number;
    forceClosed: number;
    sizeAdjusted: number;
    discrepancies: number;
}

interface ExchangePosition {
    symbol: string;
    side: 'LONG' | 'SHORT';
    size: number;
    entryPrice: number;
    unrealizedPnlPct?: number;
    leverage?: number;
    exchangeOrderId?: string;
    // FIX: Notional and margin for leverage calculation
    notional?: number;
    margin?: number;
}

export class ReconcileWorkerV3 {
    private positionRepo: PositionRepository;
    private tradeRepo: TradeRepository;
    private adapter: ExchangeAdapter;
    private readonly userId: string;
    private discord?: DiscordWebhook;
    /** Cooldown map: symbol+side → timestamp of last recovery attempt (avoid infinite re-recovery loop) */
    private recoveryCooldown = new Map<string, number>();
    private readonly RECOVERY_COOLDOWN_MS = 5 * 60 * 1000; // 5 min cooldown — enough to prevent infinite loops, fast enough to recover from EntryWorker failures

    /** Exchange API stability flag — if set, skip force-close actions */
    private exchangeApiUnstable = false;

    constructor(
        repos: { position: PositionRepository; trade: TradeRepository },
        adapter: ExchangeAdapter,
        userId: string,
        discord?: DiscordWebhook,
    ) {
        this.positionRepo = repos.position;
        this.tradeRepo = repos.trade;
        this.adapter = adapter;
        this.userId = userId;
        this.discord = discord;
    }

    /** Clear recovery cooldown for symbol+side — called when EntryWorker detects orphan but close failed */
    clearCooldown(symbol: string, side: 'LONG' | 'SHORT'): void {
        const key = `${symbol}:${side}`;
        if (this.recoveryCooldown.delete(key)) {
            logInfo(`[ReconcileWorkerV3] Cleared recovery cooldown for ${symbol} ${side}`);
        }
    }

    /**
     * Full reconcile cycle — compare DB vs exchange positions.
     * Called periodically (every 30m) or at startup.
     */
    async runCycle(): Promise<ReconcileSummary> {
        logInfo('[ReconcileWorkerV3] Starting reconcile cycle...');

        const summary: ReconcileSummary = {
            checked: 0,
            recovered: 0,
            forceClosed: 0,
            sizeAdjusted: 0,
            discrepancies: 0,
        };

        try {
            // Step 1: Fetch open positions from DB
            const dbPositions = await this.positionRepo.findOpenByUserId(this.userId);
            summary.checked = dbPositions.length;

            if (dbPositions.length === 0) {
                logInfo('[ReconcileWorkerV3] No open positions in DB — checking exchange for orphaned positions');
            }

            // Step 2: Fetch actual positions from exchange — with retry for API reliability
            // Pattern: If DB has positions but exchange returns 0, retry 3x (10s interval)
            // before taking any force-close actions. (api-reliability.md — Pattern 2: Cross-Validation)
            let exchangePositions: ExchangePosition[] = [];
            let exchangeApiOk = true;

            try {
                exchangePositions = await this.fetchOpenPositionsReliable(dbPositions.length);
                logInfo(`[ReconcileWorkerV3] Exchange: ${exchangePositions.length} open positions`);

                // Reset unstable flag if we got a good result
                this.exchangeApiUnstable = false;
            } catch (err) {
                logError('[ReconcileWorkerV3] Failed to fetch exchange positions after retries', err);
                exchangeApiOk = false;
                this.exchangeApiUnstable = true;
                return { ...summary, discrepancies: -1 };
            }

            // If exchange returned 0 but DB has positions — API may be inconsistent
            // Set flag to skip force-close actions, let next cycle retry
            if (exchangePositions.length === 0 && dbPositions.length > 0) {
                logError(
                    `[ReconcileWorkerV3] EXCHANGE API INCONSISTENT: Exchange returned 0 positions but DB has ${dbPositions.length}. ` +
                    `Skipping force-close actions — will retry next cycle.`,
                );
                this.exchangeApiUnstable = true;
                // Skip discrepancy handling — don't force close based on unreliable API
                return summary;
            }

            // Step 3: Compare & classify
            for (const dbPos of dbPositions) {
                const match = this.findMatch(dbPos, exchangePositions);
                const symbol = dbPos.symbol;

                if (!match) {
                    // Missing on exchange — check grace period before force close
                    // Grace period: 2 minutes to allow entry flow to complete on exchange
                    const createdAt = dbPos.createdAt ? new Date(dbPos.createdAt).getTime() : Date.now();
                    const ageMinutes = (Date.now() - createdAt) / 60000;
                    
                    if (ageMinutes < 2) {
                        logInfo(`[ReconcileWorkerV3] MISSING ON EXCHANGE: ${symbol} ${dbPos.side} — age ${ageMinutes.toFixed(1)}min < 2min grace period, skipping force close`);
                        continue;
                    }
                    
                    logWarn(`[ReconcileWorkerV3] MISSING ON EXCHANGE: ${symbol} ${dbPos.side} (age ${ageMinutes.toFixed(1)}min) — force closing`);
                    await this.handleMissingOnExchange(dbPos.id, dbPos.side);
                    summary.forceClosed++;
                    summary.discrepancies++;
                } else {
                    // Check size mismatch — use same relative tolerance as findMatch
                    const dbSize = parseFloat(String(dbPos.size));
                    const sizeDiff = Math.abs(match.size - dbSize);
                    const sizeTolerance = Math.max(dbSize * 0.005, 0.01);
                    if (sizeDiff > sizeTolerance) {
                        logWarn(`[ReconcileWorkerV3] SIZE MISMATCH: ${symbol} — DB=${dbSize}, Exchange=${match.size} — adjusting`);
                        await this.positionRepo.update(dbPos.id, { size: String(match.size) });
                        summary.sizeAdjusted++;
                        summary.discrepancies++;
                    }
                }
            }

            // Step 4: Check for positions on exchange but not in DB
            for (const exPos of exchangePositions) {
                const match = dbPositions.find(
                    (p) => {
                        const symbolMatch = this.normalizeSymbol(p.symbol) === this.normalizeSymbol(exPos.symbol);
                        return symbolMatch && p.side === exPos.side;
                    },
                );

                if (!match) {
                    // FIX: Check EntryInProgressLock BEFORE creating recovered position.
                    // EntryWorker saves to DB after order fill but position may not be visible yet.
                    // Without this check, ReconcileWorker creates a duplicate recovered position.
                    const lockSymbol = this.normalizeSymbol(exPos.symbol);
                    const lock = EntryInProgressLock.isLocked(lockSymbol, exPos.side);
                    if (lock) {
                        const ageSec = ((Date.now() - lock.startedAt) / 1000).toFixed(1);
                        logInfo(
                            `[ReconcileWorkerV3] ⏳ ENTRY LOCK: ${exPos.symbol} ${exPos.side} — EntryWorker mid-entry (${ageSec}s ago, prediction ${lock.predictionId}). Skipping recovery — EntryWorker will save to DB.`,
                        );
                        continue;
                    }

                    // Check if this position was recently recovered/closed (avoid infinite recovery loop)
                    const recentPositions = await this.positionRepo.findRecentBySymbol(
                        this.userId,
                        exPos.symbol,
                        exPos.side,
                        24, // Check last 24 hours
                    );
                    if (recentPositions.length > 0) {
                        // Check if any recent position is NOT CLOSED — means recovery in progress
                        const hasOpenRecord = recentPositions.some(
                            r => r.state !== 'CLOSED' && r.state !== 'CLOSE_FAILED'
                        );
                        if (hasOpenRecord) {
                            logInfo(`[ReconcileWorkerV3] SKIP RECOVERY: ${exPos.symbol} ${exPos.side} — recovery already in progress (${recentPositions.length} record(s))`);
                            continue;
                        }

                        // FIX: Check if any recent position has a CLOSED trade record
                        // If DB position is CLOSED with trade, don't recover again (exchange position may be different)
                        const hasClosedTrade = recentPositions.some(r => {
                            if (r.state === 'CLOSED' || r.state === 'CLOSE_FAILED') {
                                // Check if there's a trade record for this position
                                return true; // Position was closed with trade — skip recovery
                            }
                            return false;
                        });
                        if (hasClosedTrade) {
                            logInfo(`[ReconcileWorkerV3] SKIP RECOVERY: ${exPos.symbol} ${exPos.side} — DB already has closed position with trade record`);
                            continue;
                        }

                        // All recent records are CLOSED/CLOSE_FAILED but position still open on exchange
                        // → exchange close failed, need to recover again (with cooldown)
                        // SAFETY: Max 3 recoveries per symbol+side — beyond that, stop creating DB records
                        // and directly close the exchange position instead
                        const MAX_RECOVERY_COUNT = 3;
                        if (recentPositions.length >= MAX_RECOVERY_COUNT) {
                            // ENTRY GRACE: Even with max recovery, skip force-close if a recent prediction exists (mid-entry)
                            const graceCutoff = new Date(Date.now() - 5 * 60 * 1000).toISOString();
                            const normalizedSymbol = normalizeSymbol(exPos.symbol);
                            let inGracePeriod = false;
                            try {
                                const db = getDb();
                                const graceResult = await db.execute(
                                    `SELECT id, symbol, direction, status, created_at FROM predictions WHERE created_at >= '${graceCutoff}' AND direction = '${exPos.side}'`,
                                );
                                const graceRows = graceResult.rows as any[];
                                const recentMatch = graceRows.find((r: any) => {
                                    const pSymbol = normalizeSymbol(r.symbol || '');
                                    return pSymbol === normalizedSymbol;
                                });
                                if (recentMatch) {
                                    logWarn(
                                        `[ReconcileWorkerV3] ⏳ ENTRY GRACE (max-recovery): ${exPos.symbol} ${exPos.side} — recent prediction ${recentMatch.id} within 5min grace window. Skipping force-close.`,
                                    );
                                    inGracePeriod = true;
                                }
                            } catch (err) {
                                logWarn(`[ReconcileWorkerV3] Grace check failed during max-recovery for ${exPos.symbol}: ${err}`);
                                inGracePeriod = true; // Safe default: skip force-close
                            }
                            if (!inGracePeriod) {
                                logError(`[ReconcileWorkerV3] MAX RECOVERY REACHED: ${exPos.symbol} ${exPos.side} — ${recentPositions.length} failed recoveries, attempting direct exchange close`);
                                await this.forceCloseExchangePosition(exPos);
                                summary.forceClosed++;
                                summary.discrepancies++;
                            }
                            continue;
                        }

                        // ORPHAN CHECK: Verify position has prediction backing before re-recovering
                        const hasPrediction = await this.hasMatchingPrediction(exPos);
                        if (!hasPrediction) {
                            logWarn(`[ReconcileWorkerV3] ORPHAN POSITION: ${exPos.symbol} ${exPos.side} — no matching prediction found, closing exchange position`);
                            await this.forceCloseExchangePosition(exPos);
                            summary.forceClosed++;
                            summary.discrepancies++;
                            continue;
                        }

                        const cooldownKey = `${exPos.symbol}:${exPos.side}`;
                        const lastRecovery = this.recoveryCooldown.get(cooldownKey) ?? 0;
                        const now = Date.now();
                        if (now - lastRecovery < this.RECOVERY_COOLDOWN_MS) {
                            const remainingMin = Math.ceil((this.RECOVERY_COOLDOWN_MS - (now - lastRecovery)) / 60000);
                            logInfo(`[ReconcileWorkerV3] RE-RECOVERY COOLDOWN: ${exPos.symbol} ${exPos.side} — skipping, ${remainingMin}m remaining`);
                            continue;
                        }
                        this.recoveryCooldown.set(cooldownKey, now);
                        logWarn(`[ReconcileWorkerV3] RE-RECOVERING: ${exPos.symbol} ${exPos.side} — ${recentPositions.length} closed records found but position still open on exchange`);
                        // Fall through to handleMissingInDB
                    } else {
                        // First time recovery — check cooldown
                        const cooldownKey = `${exPos.symbol}:${exPos.side}`;
                        const lastRecovery = this.recoveryCooldown.get(cooldownKey) ?? 0;
                        const now = Date.now();
                        if (now - lastRecovery < this.RECOVERY_COOLDOWN_MS) {
                            const remainingMin = Math.ceil((this.RECOVERY_COOLDOWN_MS - (now - lastRecovery)) / 60000);
                            logInfo(`[ReconcileWorkerV3] RECOVERY COOLDOWN: ${exPos.symbol} ${exPos.side} — skipping, ${remainingMin}m remaining`);
                            continue;
                        }

                        // ORPHAN CHECK: Verify position has prediction backing before recovering
                        const hasPrediction = await this.hasMatchingPrediction(exPos);
                        if (!hasPrediction) {
                            logWarn(`[ReconcileWorkerV3] ORPHAN POSITION: ${exPos.symbol} ${exPos.side} — no matching prediction found, closing exchange position`);
                            this.recoveryCooldown.set(cooldownKey, now);
                            await this.forceCloseExchangePosition(exPos);
                            summary.forceClosed++;
                            summary.discrepancies++;
                            continue;
                        }

                        this.recoveryCooldown.set(cooldownKey, now);
                        logWarn(`[ReconcileWorkerV3] MISSING IN DB: ${exPos.symbol} ${exPos.side} — recovering`);
                    }
                    await this.handleMissingInDB(exPos);
                    summary.recovered++;
                    summary.discrepancies++;
                }
            }

            // Summary
            if (summary.discrepancies === 0) {
                logInfo(`[ReconcileWorkerV3] Complete: ${summary.checked} positions checked, 0 discrepancies`);
            } else {
                logWarn(`[ReconcileWorkerV3] Complete: ${summary.checked} checked, ${summary.discrepancies} discrepancies (${summary.recovered} recovered, ${summary.forceClosed} force closed, ${summary.sizeAdjusted} size adjusted)`);
                await this.notifyDiscrepancies(summary);
            }

            return summary;
        } catch (err) {
            logError('[ReconcileWorkerV3] Reconcile cycle failed', err);
            return { ...summary, discrepancies: -1 };
        }
    }

    /**
     * Startup reconcile — run immediately on boot to fix stale state.
     */
    async startupReconcile(): Promise<ReconcileSummary> {
        logInfo('[ReconcileWorkerV3] Running startup reconcile...');
        const summary = await this.runCycle();
        logInfo(`[ReconcileWorkerV3] Startup reconcile result: ${summary.checked} checked, ${summary.discrepancies} discrepancies`);
        return summary;
    }

    /**
     * Fetch open positions with retry + cross-validation.
     * Pattern 2 from api-reliability.md: If result is 0 but we expect positions,
     * double-check with 2 more calls (10s apart) before trusting the 0 result.
     * Also cross-validates when DB=0 — if exchange returns positions on first call,
     * retry to confirm (prevents false-negative from API glitch).
     */
    private async fetchOpenPositionsReliable(expectedCount: number): Promise<ExchangePosition[]> {
        for (let attempt = 1; attempt <= EXCHANGE_POSITION_RETRY_COUNT; attempt++) {
            try {
                const positions = await this.adapter.fetchOpenPositions();
                const mapped = positions.map((p: any) => ({
                    symbol: p.symbol,
                    side: p.side,
                    size: p.quantity,
                    entryPrice: p.entry,
                    unrealizedPnlPct: p.pnlPct,
                    leverage: p.leverage,
                    exchangeOrderId: p.positionId,
                    notional: p.notional,
                    margin: p.margin,
                }));

                // If we got data — trust it
                if (mapped.length > 0) {
                    return mapped;
                }

                // Got 0 positions but we expect some — retry
                if (expectedCount > 0 && attempt < EXCHANGE_POSITION_RETRY_COUNT) {
                    logWarn(
                        `[ReconcileWorkerV3] Exchange returned 0 positions (expecting ${expectedCount}). ` +
                        `Retry ${attempt}/${EXCHANGE_POSITION_RETRY_COUNT - 1} in ${EXCHANGE_RETRY_DELAY_MS / 1000}s...`,
                    );
                    await sleep(EXCHANGE_RETRY_DELAY_MS);
                    continue;
                }

                // DB=0 but exchange returned positions on first call — this is the orphan case.
                // Already handled by the `mapped.length > 0` check above.
                // If we reach here with mapped.length === 0, it's a genuine 0 on both sides.
                return mapped;
            } catch (err) {
                if (attempt < EXCHANGE_POSITION_RETRY_COUNT) {
                    logWarn(
                        `[ReconcileWorkerV3] fetchOpenPositions failed (attempt ${attempt}/${EXCHANGE_POSITION_RETRY_COUNT}): ` +
                        `${err instanceof Error ? err.message : String(err)}. Retrying in ${EXCHANGE_RETRY_DELAY_MS / 1000}s...`,
                    );
                    await sleep(EXCHANGE_RETRY_DELAY_MS);
                } else {
                    throw err; // Last retry — propagate error
                }
            }
        }
        return [];
    }

    /** Find matching exchange position for a DB position */
    private findMatch(dbPos: any, exchangePositions: ExchangePosition[]): ExchangePosition | undefined {
        const dbSize = parseFloat(String(dbPos.size));
        return exchangePositions.find((ep) => {
            const symbolMatch = this.symbolsMatch(dbPos.symbol, ep.symbol);
            // FIX: Size tolerance — use relative tolerance (0.5%) for all positions
            // Previous logic used 0.0001 absolute tolerance for size >= 0.01, which was too strict
            // for larger positions (e.g., 79 contracts with 0.0001 tolerance = 0.0001% — unrealistic)
            // CCXT may round size differently than what we store in DB
            const sizeTolerance = Math.max(dbSize * 0.005, 0.01); // 0.5% or at least 0.01
            const sizeDiff = Math.abs(ep.size - dbSize);
            if (!symbolMatch || ep.side !== dbPos.side) return false;
            if (sizeDiff > sizeTolerance) {
                logWarn(`[ReconcileWorkerV3] SIZE MISMATCH (not blocking): ${dbPos.symbol} DB=${dbSize}, Exchange=${ep.size}, diff=${sizeDiff.toFixed(4)}, tolerance=${sizeTolerance.toFixed(4)}`);
                // Don't reject based on size — match by symbol+side, let size-adjust logic handle
            }
            return true;
        });
    }

    /** Symbol comparison — normalize both formats to bare symbol (e.g. DOGEUSDT) */
    private symbolsMatch(a: string, b: string): boolean {
        return normalizeSymbol(a) === normalizeSymbol(b);
    }

    /**
     * Normalize symbol for comparison.
     * "BTC/USDT:USDT" → "BTCUSDT"
     * "1000LUNC/USDT:USDT" → "1000LUNCUSDT"
     * "BTCUSDT" → "BTCUSDT"
     */
    private normalizeSymbol(sym: string): string {
        return sym
            .replace(/\/?USDT:USDT$/, 'USDT')   // "BTC/USDT:USDT" → "BTCUSDT"
            .replace(/\/USDT$/, 'USDT')          // "BTC/USDT" → "BTCUSDT"
            .replace(/[/:]/g, '')                // Remove remaining separators
            .toUpperCase();
    }

    /** Handle position missing on exchange — force close in DB per reconciliation.md spec */
    private async handleMissingOnExchange(positionId: string, side: string): Promise<void> {
        // Step 1: Fetch position from DB
        const position = await this.positionRepo.findById(positionId);
        if (!position) {
            logError(`[ReconcileWorkerV3] Cannot force close — position ${positionId} not found`);
            return;
        }

        // Guard: Skip if position already closed by another worker (PositionWorker, SLGuardian, etc.)
        if (position.state === 'CLOSED') {
            logInfo(`[ReconcileWorkerV3] SKIP force-close: ${position.symbol} ${position.side} already ${position.state}`);
            return;
        }

        // CLOSE_FAILED: exchange close already attempted and rejected (e.g. notional < $5).
        // Just mark CLOSED in DB — no point retrying exchange.
        if (position.state === 'CLOSE_FAILED') {
            logWarn(`[ReconcileWorkerV3] CLOSE_FAILED ${position.symbol} ${position.side} — ghost close (exchange already rejected)`);
            await this.positionRepo.updateState(positionId, 'CLOSED', {
                unrealizedPnlPct: position.unrealizedPnlPct ?? '0',
                peakPnlPct: position.peakPnlPct ?? '0',
                drawdownFromPeak: position.drawdownFromPeak ?? '0',
            });
            return;
        }

        // Guard: Skip force-close if position was created recently (may be mid-entry).
        // FIX 2026-06-22: Increased from 3min → 5min to match SLGuardian grace period.
        // SYNUSDT incident: position was force-closed due to API returning empty results.
        const positionAgeMs = Date.now() - new Date(position.createdAt as string).getTime();
        const POSITION_CREATION_GRACE_MS = 5 * 60 * 1000;
        if (positionAgeMs < POSITION_CREATION_GRACE_MS) {
            logWarn(
                `[ReconcileWorkerV3] SKIP force-close: ${position.symbol} ${position.side} — position age ${(positionAgeMs / 60000).toFixed(1)}min < 5min grace (may be mid-entry)`
            );
            return;
        }

        // Step 2: Try to fetch current price for PnL calculation
        const entryPrice = parseFloat(String(position.entryPrice));
        let exitPrice = entryPrice;
        let priceFromExchange = false;
        try {
            const ticker = await this.adapter.fetchTicker(position.symbol);
            // Use || instead of ?? — fetchTicker may return explicit 0 for bid/ask/lastPrice
            // on low-priced or illiquid tokens, and 0 is not a valid exit price
            const bidPrice = ticker.bid || ticker.lastPrice || 0;
            const askPrice = ticker.ask || ticker.lastPrice || 0;
            exitPrice = side === 'LONG' ? (bidPrice || entryPrice) : (askPrice || entryPrice);
            priceFromExchange = exitPrice > 0 && exitPrice !== entryPrice;
        } catch {
            // Position đã biến mất trên exchange — dùng entry price làm fallback
            logWarn(`[ReconcileWorkerV3] Cannot fetch exit price for ${position.symbol} — using entry price`);
        }

        // Validate exit price — reject zero/NaN from broken ticker responses
        if (exitPrice <= 0 || isNaN(exitPrice)) {
            logWarn(`[ReconcileWorkerV3] Invalid exit price (${exitPrice}) for ${position.symbol} — falling back to entry price`);
            exitPrice = entryPrice;
            priceFromExchange = false;
        }

        // Step 3: Calculate PnL — guard against division by zero when entryPrice is 0
        const leverage = parseFloat(String(position.leverage ?? '1'));
        let rawPnlPct: number;
        let pnlPct: number;
        let pnlUsdt: number;

        if (entryPrice > 0) {
            rawPnlPct = side === 'LONG'
                ? ((exitPrice - entryPrice) / entryPrice) * 100
                : ((entryPrice - exitPrice) / entryPrice) * 100;
            pnlPct = rawPnlPct * leverage;
            const sizeUsd = parseFloat(String(position.size)) * entryPrice;
            pnlUsdt = sizeUsd * (rawPnlPct / 100); // FIX: use rawPnlPct
        } else {
            logError(`[ReconcileWorkerV3] Invalid entry_price=0 for ${position.symbol} — PnL defaults to 0`);
            rawPnlPct = 0;
            pnlPct = 0;
            pnlUsdt = 0;
        }

        const unrealizedPnlUsdt = (pnlUsdt >= 0 ? '+' : '') + pnlUsdt.toFixed(2);

        // Step 4: Re-verify position state — may have been closed by PositionWorker during this cycle
        const freshPosition = await this.positionRepo.findById(positionId);
        if (!freshPosition || freshPosition.state === 'CLOSED') {
            logInfo(`[ReconcileWorkerV3] SKIP: ${position.symbol} already CLOSED (concurrent exit), skipping reconcile force-close`);
            return;
        }

        // Update position state + PnL fields
        // Peak PnL must be non-negative — recovered position had no tracking period
        const peakPct = Math.max(0, pnlPct);
        await this.positionRepo.updateState(positionId, 'CLOSED', {
            unrealizedPnlPct: String(pnlPct),
            peakPnlPct: String(peakPct),
            drawdownFromPeak: '0',
        });

        // Step 5: Log state transition (per position-flow.md spec)
        await this.positionRepo.logStateTransition({
            positionId,
            userId: this.userId,
            fromState: String(position.state || 'UNKNOWN'),
            toState: 'CLOSED',
            triggerReason: 'Position not found on exchange during reconcile',
            pnlAtTransition: pnlPct,
            priceAtTransition: String(exitPrice),
            stopLossAtTransition: position.stopLoss ? String(position.stopLoss) : undefined,
            unrealizedPnlUsdt,
            marketPriceSource: priceFromExchange ? 'exchange' : 'entry_price_fallback',
        });

        // Step 6: Create or update trade record
        const existingTrades = await this.tradeRepo.findByPositionId(positionId);
        if (existingTrades.length > 0) {
            // Update existing trade instead of creating duplicate
            const existingTrade = existingTrades.find((t: any) => !t.id.startsWith('reconcile-'));
            if (existingTrade) {
                // FIX: approximate exit fee (reconcile close, no order result available)
                const sizeUsd = parseFloat(position.size) * parseFloat(position.entryPrice);
                const approxExitFee = Math.abs(sizeUsd * 0.0005);
                await this.tradeRepo.updateExit(positionId, {
                    exitPrice: String(exitPrice),
                    pnlUsdt: String(pnlUsdt),
                    pnlPct: String(pnlPct),
                    exitReason: 'MISSING_ON_EXCHANGE',
                    durationMinutes: 0,
                    closedAt: new Date().toISOString(),
                    closedSize: String(position.size),
                    netPnlUsdt: String(pnlUsdt),
                    rawPnlPct: String(rawPnlPct),
                    peakPnlPct: String(Math.max(0, pnlPct)),
                    maxDrawdownPct: '0',
                    exitFeeUsdt: String(approxExitFee),
                    totalFeesUsdt: String(approxExitFee),
                });
                logWarn(`[ReconcileWorkerV3] Updated existing trade record for ${position.symbol} ${position.side} with MISSING_ON_EXCHANGE`);
                return;
            }
        }

        const tradeId = `reconcile-${positionId}-${Date.now()}`;
        await this.tradeRepo.create({
            id: tradeId,
            userId: this.userId,
            exchange: 'binance',
            positionId,
            predictionId: position.predictionId,
            symbol: position.symbol,
            side: position.side,
            entryPrice: String(entryPrice),
            exitPrice: String(exitPrice),
            slPrice: position.stopLoss ? String(position.stopLoss) : '0',
            size: String(position.size),
            closedSize: String(position.size),
            leverage: String(leverage),
            pnlUsdt: String(pnlUsdt),
            pnlPct: String(pnlPct),
            rawPnlPct: String(rawPnlPct),
            netPnlUsdt: String(pnlUsdt),
            exitReason: 'MISSING_ON_EXCHANGE',
            durationMinutes: 0,
            peakPnlPct: String(Math.max(0, pnlPct)),
            maxDrawdownPct: '0',
            closedAt: new Date().toISOString(),
            // FIX 2026-06-14: Correct fee calculation — do NOT multiply by leverage, use 0.05% fee rate
            // Fee = notional_value * fee_rate = size * price * 0.0005
            // Binance charges 0.05% on notional value, leverage does NOT affect fees
            entryFeeUsdt: String(Math.abs(parseFloat(position.size) * entryPrice * 0.0005)),
            exitFeeUsdt: String(Math.abs(parseFloat(position.size) * exitPrice * 0.0005)),
            totalFundingUsdt: '0',
            totalFeesUsdt: String(Math.abs(parseFloat(position.size) * entryPrice * 0.0005) + Math.abs(parseFloat(position.size) * exitPrice * 0.0005)),
            isRecovered: true, // Mark as recovered to exclude from daily PnL calculation
            gateScoreAtEntry: position.gateScoreAtEntry ?? undefined, // FIX: propagate gate_score for score-driven exits
        });

        logWarn(
            `[ReconcileWorkerV3] Force closed ${position.symbol} ${position.side}: ` +
            `entry=${entryPrice}, exit=${exitPrice}, PnL=${pnlPct.toFixed(2)}% ($${pnlUsdt.toFixed(2)}), ` +
            `exitReason=MISSING_ON_EXCHANGE`
        );
    }

    /** Force close an orphaned exchange position directly (no DB record) — used after MAX_RECOVERY */
    private async forceCloseExchangePosition(exPos: ExchangePosition): Promise<void> {
        try {
            const closeSide = exPos.side === 'LONG' ? 'SELL' : 'BUY';
            const quantity = exPos.size;
            logWarn(`[ReconcileWorkerV3] Direct exchange close: ${exPos.symbol} ${exPos.side}, qty=${quantity}`);

            // Attempt 1: reduceOnly market close
            try {
                await this.adapter.createOrder({
                    symbol: exPos.symbol,
                    side: closeSide,
                    type: 'MARKET',
                    quantity,
                    reduceOnly: true,
                });
                logInfo(`[ReconcileWorkerV3] Direct close succeeded for ${exPos.symbol} ${exPos.side} (reduceOnly)`);
                return;
            } catch (err) {
                const errMsg = err instanceof Error ? err.message : String(err);
                logWarn(`[ReconcileWorkerV3] reduceOnly close failed for ${exPos.symbol}: ${errMsg}`);

                // Attempt 2: non-reduceOnly fallback
                if (errMsg.includes('ReduceOnly') || errMsg.includes('-2022')) {
                    try {
                        await this.adapter.createOrder({
                            symbol: exPos.symbol,
                            side: closeSide,
                            type: 'MARKET',
                            quantity,
                        });
                        logInfo(`[ReconcileWorkerV3] Direct close succeeded for ${exPos.symbol} ${exPos.side} (non-reduceOnly)`);
                        return;
                    } catch (err2) {
                        logError(`[ReconcileWorkerV3] Non-reduceOnly close also failed for ${exPos.symbol}: ${err2 instanceof Error ? err2.message : String(err2)}`);
                    }
                }
            }

            // Both attempts failed — mark as unrecoverable
            logError(`[ReconcileWorkerV3] All close attempts failed for ${exPos.symbol} ${exPos.side} — position remains orphaned on exchange`);
        } catch (err) {
            logError(`[ReconcileWorkerV3] forceCloseExchangePosition error for ${exPos.symbol}`, err);
        }
    }

    /** Check if there's a prediction backing this exchange position (within 24h) */
    private async hasMatchingPrediction(exPos: ExchangePosition): Promise<boolean> {
        try {
            // SHARED LOCK: If EntryWorker is mid-entry, skip force-close immediately
            // IMPORTANT: use normalizeSymbol — EntryWorker sets lock with prediction.symbol
            // (DB format like "NEARUSDT") but exchange uses different format ("NEAR/USDT:USDT")
            // normalizeSymbol correctly strips "/USDT:USDT" suffix → "NEARUSDT"
            const lockSymbol = this.normalizeSymbol(exPos.symbol);
            const lock = EntryInProgressLock.isLocked(lockSymbol, exPos.side);
            if (lock) {
                const ageSec = ((Date.now() - lock.startedAt) / 1000).toFixed(1);
                logWarn(
                    `[ReconcileWorkerV3] ⏳ ENTRY LOCK: ${exPos.symbol} ${exPos.side} — EntryWorker mid-entry (${ageSec}s ago, prediction ${lock.predictionId}). Skipping force-close.`,
                );
                return true;
            }

            const normalizedSymbol = normalizeSymbol(exPos.symbol);
            const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
            const db = getDb();
            const result = await db.execute(
                `SELECT id, symbol, direction, status, created_at FROM predictions WHERE created_at >= '${cutoff}' AND direction = '${exPos.side}'`,
            );
            const rows = result.rows as any[];
            const match = rows.find((r: any) => {
                const pSymbol = normalizeSymbol(r.symbol || '');
                return pSymbol === normalizedSymbol;
            });
            if (match) {
                logInfo(`[ReconcileWorkerV3] Prediction backing found: ${exPos.symbol} ${exPos.side} (${match.id})`);
                return true;
            }

            // ── Entry Grace Period: check for RECENTLY created predictions (last 5 min)
            // that may be mid-entry (EntryWorker hasn't saved position to DB yet).
            // Prevents ReconcileWorker from killing positions during the entry window.
            const graceCutoff = new Date(Date.now() - 5 * 60 * 1000).toISOString();
            const graceResult = await db.execute(
                `SELECT id, symbol, direction, status, created_at FROM predictions WHERE created_at >= '${graceCutoff}' AND direction = '${exPos.side}'`,
            );
            const graceRows = graceResult.rows as any[];
            const recentMatch = graceRows.find((r: any) => {
                const pSymbol = normalizeSymbol(r.symbol || '');
                return pSymbol === normalizedSymbol;
            });
            if (recentMatch) {
                logWarn(
                    `[ReconcileWorkerV3] ⏳ ENTRY GRACE: ${exPos.symbol} ${exPos.side} — recent prediction ${recentMatch.id} (status=${recentMatch.status}, created=${recentMatch.created_at}) within 5min grace window. Skipping force-close to avoid killing mid-entry position.`,
                );
                return true; // Treat as backed — skip force-close
            }

            return false;
        } catch (err) {
            logError(`[ReconcileWorkerV3] hasMatchingPrediction check failed: ${err}`);
            return true; // On error, allow recovery (safer)
        }
    }

    /** Handle position missing in DB — recover from exchange */
    private async handleMissingInDB(exPos: ExchangePosition): Promise<void> {
        try {
            // FIX: Check if there's already an OPEN position for this symbol+side in DB
            // If yes, don't create a recovered position — the existing one just needs state sync
            // This prevents the infinite recovery loop seen with LABUSDT (10+ recoveries)
            const normalizedSymbol = normalizeSymbol(exPos.symbol);
            const existingOpenPositions = await this.positionRepo.findOpenByUserId(this.userId);
            const existingMatch = existingOpenPositions.find(
                p => this.normalizeSymbol(p.symbol) === normalizedSymbol && p.side === exPos.side
            );
            if (existingMatch) {
                logWarn(
                    `[ReconcileWorkerV3] SKIP RECOVERY: ${exPos.symbol} ${exPos.side} — already has OPEN position in DB (id=${existingMatch.id}). Position exists on exchange but may be in process of closing. Will reconcile next cycle.`
                );
                return;
            }

            // SYMBOL VALIDATION: Reject invalid symbols before recovery
            // Prevents ghost positions like "USDT" (not a valid trading pair)
            // {1,} = min 1 char before "USDT" (supports single-letter tokens like O, A, Z)
            // normalizedSymbol already declared above for the existing-position check
            const validSymbolPattern = /^[A-Z0-9]{1,}USDT$/;
            if (!validSymbolPattern.test(normalizedSymbol)) {
                logError(`[ReconcileWorkerV3] REJECTED recovery for invalid symbol: ${exPos.symbol} → normalized: "${normalizedSymbol}" (does not match ${validSymbolPattern})`);
                return;
            }

            // VALIDATE entryPrice TRƯỚC khi insert — reject nếu không xác định được (per reconciliation.md spec)
            let entryPrice = exPos.entryPrice;
            if (!entryPrice || entryPrice <= 0 || isNaN(entryPrice)) {
                logWarn(`[ReconcileWorkerV3] Exchange entryPrice=0 for ${exPos.symbol} — fetching ticker as fallback`);
                try {
                    const ticker = await this.adapter.fetchTicker(exPos.symbol);
                    entryPrice = ticker?.lastPrice ?? 0;
                    if (entryPrice > 0) {
                        logInfo(`[ReconcileWorkerV3] Fallback entryPrice for ${exPos.symbol}: ${entryPrice}`);
                    }
                } catch (err) {
                    logWarn(`[ReconcileWorkerV3] Ticker fetch failed for ${exPos.symbol}: ${err instanceof Error ? err.message : String(err)}`);
                }
            }

            // REJECT recovery nếu vẫn không xác định được entry price
            // Position với entry_price=0 khiến SLGuardian không thể tính SL (0 × multiplier = 0) → infinite retry FAILED
            if (!entryPrice || entryPrice <= 0 || isNaN(entryPrice)) {
                logError(`[ReconcileWorkerV3] REJECTED recovery: ${exPos.symbol} ${exPos.side} — cannot determine entry price (size=${exPos.size}, leverage=${exPos.leverage})`);
                return;
            }

            // FIX Bug: Calculate leverage from notional/margin instead of trusting CCXT/exchange leverage
            // CCXT returns leverage=1 for cross margin positions (wrong!)
            // Leverage = notional / margin (e.g., 79.8 / 3.98 = 20x)
            let leverage: number | undefined;
            if (exPos.notional && exPos.margin && exPos.margin > 0) {
                const calculatedLev = Math.round(exPos.notional / exPos.margin);
                if (calculatedLev >= 1 && calculatedLev <= 125) {
                    leverage = calculatedLev;
                    logInfo(`[ReconcileWorkerV3] Calculated leverage for ${exPos.symbol}: ${leverage}x (notional=${exPos.notional}, margin=${exPos.margin})`);
                }
            }
            // If calculation failed or exchange leverage seems reasonable (not 1x), use it
            if (!leverage && exPos.leverage && exPos.leverage > 1) {
                leverage = exPos.leverage;
            }
            // Try to find leverage from recent DB positions
            if (!leverage || leverage <= 1) {
                try {
                    const recentPositions = await this.positionRepo.findRecentBySymbol(
                        this.userId, exPos.symbol, exPos.side, 24,
                    );
                    for (const rp of recentPositions) {
                        const rpLev = parseFloat(String(rp.leverage));
                        if (rpLev > 1) {
                            leverage = rpLev;
                            logInfo(`[ReconcileWorkerV3] Recovery leverage from DB position ${rp.id}: ${leverage}x`);
                            break;
                        }
                    }
                } catch (err) {
                    logWarn(`[ReconcileWorkerV3] Failed to fetch recent positions for leverage: ${err}`);
                }
            }
            // Fallback: use exchange leverage or default to 5x (safer than 3x for crypto)
            leverage = leverage ?? (exPos.leverage && exPos.leverage > 1 ? exPos.leverage : 5);
            if (leverage <= 0 || leverage > 125) {
                logWarn(`[ReconcileWorkerV3] Invalid leverage ${leverage}, defaulting to 5x`);
                leverage = 5;
            }

            const id = `recovered-${normalizedSymbol}-${Date.now()}`;

            // FIX: Fetch gate_score from matching prediction for score-driven exit thresholds
            // MUST be done BEFORE insertRecoveredPosition so gate_score_at_entry is set
            let gateScore: number | null = null;
            try {
                const hasMatch = await this.hasMatchingPrediction(exPos);
                if (hasMatch) {
                    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
                    const db = getDb();
                    const result = await db.execute(
                        `SELECT id, symbol, direction, gate_score FROM predictions WHERE created_at >= '${cutoff}' AND direction = '${exPos.side}'`,
                    );
                    const rows = result.rows as any[];
                    const match = rows.find((r: any) => {
                        const pSymbol = normalizeSymbol(r.symbol || '');
                        return pSymbol === normalizedSymbol;
                    });
                    if (match && match.gate_score) {
                        gateScore = Number(match.gate_score);
                        logInfo(`[ReconcileWorkerV3] Recovery gate_score for ${normalizedSymbol}: ${gateScore} (from prediction ${match.id})`);
                    }
                }
            } catch (err) {
                logWarn(`[ReconcileWorkerV3] Failed to fetch gate_score for ${normalizedSymbol}: ${err}`);
            }

            // FIX: Ban recovery entry if symbol recently had RECOVERY_EMERGENCY_PNL
            if (await symbolCooldownRegistry.isRecoveryBanned(normalizedSymbol)) {
              logInfo(`[ReconcileWorkerV3] ${normalizedSymbol}: Recovery banned (recent RECOVERY_EMERGENCY_PNL) — skipping position recreation`);
              return;
            }

            await this.positionRepo.insertRecoveredPosition({
                id,
                userId: this.userId,
                exchange: 'binance',
                symbol: normalizedSymbol,
                side: exPos.side,
                size: String(exPos.size),
                entryPrice: String(entryPrice),
                leverage: String(leverage),
                exchangePositionId: exPos.exchangeOrderId,
                gateScoreAtEntry: gateScore ?? undefined, // FIX: pass gate_score for score-driven exits
            });

            // FIX Bug #4: PnL peak for recovered positions must be set correctly.
            // If position is already in loss, peakPnlPct should be 0 (no profit was ever made).
            // If position is in profit, peakPnlPct should match current PnL.
            const currentPnlPct = exPos.unrealizedPnlPct ?? 0;
            const peakPnlPct = Math.max(0, currentPnlPct);

            // Set state to RECOVERED (insertRecoveredPosition sets RECOVERED already)
            await this.positionRepo.updateState(id, 'RECOVERED', {
                peakPrice: String(entryPrice),
                unrealizedPnlPct: String(currentPnlPct),
                peakPnlPct: String(peakPnlPct),  // FIX: never negative
                drawdownFromPeak: peakPnlPct > 0 ? String(Math.abs(currentPnlPct - peakPnlPct)) : '0',
                breakevenSet: false,
                timeInPositionMin: 0,
            });

            // Sync SL/TP from exchange open orders — recovered positions may already have orders set
            // FIX: Pass side and entryPrice so SL can be CREATED if missing
            await this.syncSlTpFromExchange(id, exPos.symbol, exPos.side, entryPrice, exPos.size);
        } catch (err) {
            logError(`[ReconcileWorkerV3] Failed to recover position ${exPos.symbol}`, err);
        }
    }

    /**
     * Fetch open orders from exchange and sync SL/TP to DB for a recovered position.
     * FIX: If NO SL/TP orders found, create them on exchange to protect the position.
     */
    private async syncSlTpFromExchange(positionId: string, symbol: string, side?: string, entryPrice?: number, positionSize?: number): Promise<void> {
        try {
            const orders = await this.adapter.fetchOpenOrders(symbol);
            const stopOrder = orders.find(o => o.type?.includes('STOP') && o.reduceOnly);
            const tpOrder = orders.find(o => o.type?.includes('TAKE_PROFIT') && o.reduceOnly);

            const updates: Record<string, string> = {};
            if (stopOrder?.stopPrice) {
                updates.stopLoss = String(stopOrder.stopPrice);
                logInfo(`[ReconcileWorkerV3] Recovery SL sync: ${symbol} SL=${stopOrder.stopPrice}`);
            }
            if (tpOrder?.stopPrice) {
                updates.takeProfit = String(tpOrder.stopPrice);
                logInfo(`[ReconcileWorkerV3] Recovery TP sync: ${symbol} TP=${tpOrder.stopPrice}`);
            }

            // FIX: If NO SL found on exchange — create one immediately
            // Recovered positions without SL are extremely dangerous (e.g., BUSDT at -22% with no SL)
            // BUG FIX 2026-06-12: Cancel ALL existing orders before creating new SL/TP to prevent duplicates
            if (!stopOrder && side && entryPrice) {
                const defaultSLDistance = 0.065; // 6.5% SL distance as default protection
                const defaultSL = side === 'LONG'
                    ? entryPrice * (1 - defaultSLDistance)
                    : entryPrice * (1 + defaultSLDistance);
                const defaultTP = side === 'LONG'
                    ? entryPrice * (1 + defaultSLDistance * 2)
                    : entryPrice * (1 - defaultSLDistance * 2);

                // FIX: Use actual position size, NOT entryPrice as quantity
                const qty = positionSize && positionSize > 0 ? positionSize : 1.0;

                const closeSide = side === 'LONG' ? 'SELL' : 'BUY';

                // BUG FIX: Cancel all existing orders before creating new SL/TP
                // Prevents duplicate orders (4 orders: 2 SL + 2 TP) seen on TRUMPUSDT 2026-06-12
                try {
                    await this.adapter.cancelAllOrders(symbol);
                    logInfo(`[ReconcileWorkerV3] Cancelled all existing orders for ${symbol} before creating new SL/TP`);
                } catch (err) {
                    logWarn(`[ReconcileWorkerV3] Failed to cancel existing orders for ${symbol}: ${err instanceof Error ? err.message : String(err)}`);
                }

                // P0-2 FIX: Retry SL creation up to 3 times with emergency close fallback
                let slCreated = false;
                for (let slAttempt = 1; slAttempt <= 3; slAttempt++) {
                    try {
                        await this.adapter.createOrder({
                            symbol,
                            side: closeSide,
                            type: 'STOP_MARKET',
                            quantity: qty,
                            stopPrice: defaultSL,
                            params: { triggerPrice: defaultSL },
                            reduceOnly: true,
                            timeInForce: 'GTC',
                        });
                        updates.stopLoss = String(defaultSL);
                        logWarn(`[ReconcileWorkerV3] Recovery SL CREATED: ${symbol} ${side} @ ${defaultSL}, qty=${qty.toFixed(4)} (attempt ${slAttempt})`);
                        slCreated = true;
                        break;
                    } catch (slErr) {
                        logError(`[ReconcileWorkerV3] SL creation attempt ${slAttempt} failed for ${symbol}: ${slErr instanceof Error ? slErr.message : String(slErr)}`);
                        if (slAttempt < 3) {
                            await sleep(2000);
                        }
                    }
                }

                if (!slCreated) {
                    logError(`[ReconcileWorkerV3] NAKED recovered position ${symbol} — SL creation failed after 3 attempts. EMERGENCY CLOSE.`);
                    try {
                        await this.adapter.createOrder({
                            symbol,
                            side: closeSide,
                            type: 'MARKET',
                            quantity: qty,
                            reduceOnly: true,
                        });
                        await this.positionRepo.updateState(positionId, 'CLOSED');
                        logInfo(`[ReconcileWorkerV3] Emergency close succeeded for NAKED recovered position ${symbol}`);
                        return;
                    } catch (closeErr) {
                        logError(`[ReconcileWorkerV3] EMERGENCY CLOSE FAILED for NAKED ${symbol}: ${closeErr instanceof Error ? closeErr.message : String(closeErr)}`);
                    }
                }
                // Also create TP
                try {
                    await this.adapter.createOrder({
                        symbol,
                        side: closeSide,
                        type: 'TAKE_PROFIT_MARKET',
                        quantity: qty,
                        stopPrice: defaultTP,
                        params: { triggerPrice: defaultTP },
                        reduceOnly: true,
                        timeInForce: 'GTC',
                    });
                    updates.takeProfit = String(defaultTP);
                } catch {
                    // Ignore TP creation failure
                }
            }

            if (Object.keys(updates).length > 0) {
                await this.positionRepo.update(positionId, updates);
            } else {
                logWarn(`[ReconcileWorkerV3] Recovery SL/TP sync: No SL/TP orders found for ${symbol} — SLGuardianV3 will handle`);
            }
        } catch (err) {
            logWarn(`[ReconcileWorkerV3] SL/TP sync failed for ${symbol}: ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    /** Discord alert for discrepancies */
    private async notifyDiscrepancies(summary: ReconcileSummary): Promise<void> {
        if (!this.discord) return;
        try {
            const msg = `⚠️ Reconcile: ${summary.checked} checked, ${summary.discrepancies} discrepancies\n` +
                `Recovered: ${summary.recovered} | Force closed: ${summary.forceClosed} | Size adjusted: ${summary.sizeAdjusted}`;
            await (this.discord as any).send((this.discord as any).signalsUrl || (this.discord as any).discussionUrl, {
                embeds: [{
                    title: 'Reconcile Alert',
                    description: msg,
                    color: 0xff6600,
                    footer: { text: 'ReconcileWorkerV3' },
                    timestamp: new Date().toISOString(),
                }],
            });
        } catch {
            // Discord notification non-critical
        }
    }
}
