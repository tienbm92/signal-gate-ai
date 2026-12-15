/**
 * Pre-Flight Safety Check — Kiểm tra TRƯỚC khi execute trade
 * Check: max positions, daily loss limit, margin, duplicate
 */

import { SafetyConfig } from '../types/config';
import { TradeDecision, ExecutionResult } from '../types/agent';
import { OpenPosition } from '../types/market';
import { logInfo, logWarn } from '../observation/logger';
import { CapitalManager } from './capitalManager';
import type { ExchangeAdapter } from '../adapters/types';

export interface PreFlightResult {
    passed: boolean;
    checks: Array<{
        name: string;
        passed: boolean;
        message: string;
    }>;
    blockedReason?: string;
}

export class PreFlightCheck {
    private config: SafetyConfig;
    private capitalManager?: CapitalManager;
    private adapter: ExchangeAdapter;

    constructor(config: SafetyConfig, capitalManager: CapitalManager | undefined, adapter: ExchangeAdapter) {
        this.config = config;
        this.capitalManager = capitalManager;
        this.adapter = adapter;
    }

    /** Run tất cả pre-flight checks */
    async check(
        decision: TradeDecision,
        openPositions: OpenPosition[],
        dailyPnlPct: number,
        dailyTradeCount: number,
    ): Promise<PreFlightResult> {
        // Auto-pass cho SKIP decisions — không cần check safety
        if (decision.action === 'SKIP') {
            return {
                passed: true,
                checks: [{
                    name: 'skip_decision',
                    passed: true,
                    message: 'SKIP decision — no safety checks needed'
                }]
            };
        }

        const checks: PreFlightResult['checks'] = [];

        // 1. Max open positions
        const posCheck = openPositions.length < this.config.maxOpenPositions;
        checks.push({
            name: 'max_positions',
            passed: posCheck,
            message: posCheck
                ? `${openPositions.length}/${this.config.maxOpenPositions} positions open`
                : `BLOCKED: ${openPositions.length} >= ${this.config.maxOpenPositions} max positions`,
        });

        // 2. Daily loss limit
        const lossCheck = dailyPnlPct > -this.config.dailyLossLimitPct;
        checks.push({
            name: 'daily_loss_limit',
            passed: lossCheck,
            message: lossCheck
                ? `Daily PnL: ${dailyPnlPct.toFixed(2)}% (limit: -${this.config.dailyLossLimitPct}%)`
                : `BLOCKED: Daily loss ${dailyPnlPct.toFixed(2)}% exceeds -${this.config.dailyLossLimitPct}% limit`,
        });

        // 3. Max leverage
        const levCheck = decision.leverage <= this.config.maxLeverage;
        checks.push({
            name: 'max_leverage',
            passed: levCheck,
            message: levCheck
                ? `Leverage ${decision.leverage}x <= ${this.config.maxLeverage}x max`
                : `BLOCKED: Leverage ${decision.leverage}x > ${this.config.maxLeverage}x max`,
        });

        // 4. Stop-loss required
        const slCheck = !this.config.stopLossRequired || decision.stopLoss > 0;
        checks.push({
            name: 'stop_loss',
            passed: slCheck,
            message: slCheck
                ? `Stop-loss set: ${decision.stopLoss}`
                : 'BLOCKED: Stop-loss required but not set',
        });

        // 5. Max trades per day
        const tradeCountCheck = dailyTradeCount < this.config.maxTradesPerDay;
        checks.push({
            name: 'max_daily_trades',
            passed: tradeCountCheck,
            message: tradeCountCheck
                ? `Daily trades: ${dailyTradeCount}/${this.config.maxTradesPerDay}`
                : `BLOCKED: ${dailyTradeCount} >= ${this.config.maxTradesPerDay} max daily trades`,
        });

        // 6. Duplicate position check
        const hasDuplicate = openPositions.some(
            p => p.symbol === decision.symbol && p.side === (decision.action === 'LONG' ? 'LONG' : 'SHORT')
        );
        const dupeCheck = !hasDuplicate;
        checks.push({
            name: 'duplicate_position',
            passed: dupeCheck,
            message: dupeCheck
                ? `No duplicate ${decision.action} position on ${decision.symbol}`
                : `BLOCKED: Already have ${decision.action} position on ${decision.symbol}`,
        });

        // 7. Testnet check
        if (this.config.testnetFirst) {
            checks.push({
                name: 'testnet_mode',
                passed: true,
                message: 'Running in testnet mode — safe to proceed',
            });
        }

        // 8. Entry Price Deviation Check — chặn lệnh limit entry quá lệch vs market
        const maxEntryDeviation = this.config.maxEntryDeviationPct ?? 0.05; // 5% default
        try {
            const ticker = await this.adapter.fetchTicker(decision.symbol);
            const marketPrice = ticker.lastPrice ?? 0;
            if (marketPrice > 0 && decision.entry > 0) {
                const deviation = Math.abs(decision.entry - marketPrice) / marketPrice;
                const entryDeviationOk = deviation <= maxEntryDeviation;
                checks.push({
                    name: 'entry_price_deviation',
                    passed: entryDeviationOk,
                    message: entryDeviationOk
                        ? `Entry deviation ${(deviation * 100).toFixed(2)}% <= ${(maxEntryDeviation * 100).toFixed(0)}% threshold`
                        : `BLOCKED: Entry price ${deviation.toFixed(2)}% away from market (${decision.entry} vs ${marketPrice})`,
                });
            } else {
                checks.push({
                    name: 'entry_price_deviation',
                    passed: true,
                    message: 'Market price unavailable — skipped entry deviation check',
                });
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            checks.push({
                name: 'entry_price_deviation',
                passed: true,
                message: `Fetch market price failed: ${msg.slice(0, 80)} — skipped`,
            });
        }

        // ─── Capital Management Checks ──────────────────
        if (this.capitalManager) {
            // 8. R:R ratio check
            const rrResult = this.capitalManager.checkRiskReward(
                decision.entry, decision.stopLoss, decision.takeProfit, decision.action,
            );
            checks.push({
                name: 'risk_reward_ratio',
                passed: rrResult.passed,
                message: rrResult.message,
            });

            // 9. Capital state evaluation (drawdown + cooldown + win rate)
            const capitalDecision = this.capitalManager.evaluate(this.config.maxPositionPct);
            checks.push({
                name: 'capital_state',
                passed: capitalDecision.allowTrade,
                message: capitalDecision.allowTrade
                    ? `Capital [${capitalDecision.tier}]: ${capitalDecision.adjustedPositionPct}% position`
                    : `BLOCKED [${capitalDecision.tier}]: ${capitalDecision.reason}`,
            });
        }

        const passed = checks.every(c => c.passed);
        const blocked = checks.find(c => !c.passed);

        if (passed) {
            logInfo(`[PreFlight] All ${checks.length} checks passed for ${decision.symbol} ${decision.action}`);
        } else {
            logWarn(`[PreFlight] BLOCKED: ${blocked?.message}`);
        }

        return {
            passed,
            checks,
            blockedReason: blocked?.message,
        };
    }
}
