/**
 * FreezeController — Auto-Freeze Trigger cho Signal Gate AI
 *
 * Tự động stop hệ thống khi phát hiện critical conditions:
 * 1. Memory RSS > threshold (default 1000 MB)
 * 2. Double-Entry detected
 * 3. Orphan position (emergency close failed)
 *
 * Flow: detect → notify Discord → call enforce_freeze_flow.sh freeze
 */

import { exec } from 'child_process';
import { promisify } from 'util';
import * as path from 'path';
import { logInfo, logWarn, logError } from './logger';

const execAsync = promisify(exec);

export type FreezeTrigger = 'MEMORY_LIMIT' | 'DOUBLE_ENTRY' | 'ORPHAN_POSITION';

export class FreezeController {
    private isFrozen = false;
    private discordWebhook: any = null;
    private projectRoot: string;

    constructor(projectRoot?: string) {
        this.projectRoot = projectRoot ?? path.join(__dirname, '..', '..');
    }

    setDiscordWebhook(discord: any): void {
        this.discordWebhook = discord;
    }

    /**
     * Check process memory — gọi từ health check scheduler
     * @returns true nếu đã trigger freeze
     */
    checkMemory(thresholdMB: number = 1000): boolean {
        if (this.isFrozen) return false;

        const memUsage = process.memoryUsage();
        const rssMB = Math.round(memUsage.rss / 1024 / 1024);

        if (rssMB > thresholdMB) {
            logError(
                `[FreezeController] 🚨 CRITICAL: Memory ${rssMB} MB > ${thresholdMB} MB threshold — triggering freeze`,
            );
            void this.triggerFreeze('MEMORY_LIMIT', `Memory RSS ${rssMB} MB exceeds ${thresholdMB} MB`);
            return true;
        }

        return false;
    }

    /**
     * Check double-entry — gọi từ EntryWorker sau khi entry thành công
     * @returns true nếu phát hiện double-entry và đã trigger freeze
     */
    async checkDoubleEntry(symbol: string, side: string, database: any): Promise<boolean> {
        if (this.isFrozen) return false;

        try {
            // Check pending predictions for duplicates
            const allPredictions = await database.getPendingPredictions();
            const pendingForSymbol = allPredictions.filter(
                (p: any) => p.symbol === symbol && p.status === 'PENDING',
            );

            if (pendingForSymbol.length > 1) {
                logError(
                    `[FreezeController] 🚨 CRITICAL: Double-Entry detected for ${symbol} ${side} ` +
                    `(${pendingForSymbol.length} pending predictions) — triggering freeze`,
                );
                void this.triggerFreeze(
                    'DOUBLE_ENTRY',
                    `${pendingForSymbol.length} pending predictions for ${symbol} ${side}`,
                );
                return true;
            }

            // Also check open positions for duplicates
            const allPositions = await database.getOpenPositions();
            const positionsForSymbol = allPositions.filter(
                (p: any) => p.symbol.includes(symbol) || symbol.includes(p.symbol),
            );

            if (positionsForSymbol.length > 1) {
                logError(
                    `[FreezeController] 🚨 CRITICAL: Double-Position detected for ${symbol} ` +
                    `(${positionsForSymbol.length} open positions) — triggering freeze`,
                );
                void this.triggerFreeze(
                    'DOUBLE_ENTRY',
                    `${positionsForSymbol.length} open positions for ${symbol}`,
                );
                return true;
            }
        } catch (err) {
            logWarn('[FreezeController] Failed to check double-entry', err);
        }

        return false;
    }

    /**
     * Trigger freeze — stop system + notify Discord
     */
    async triggerFreeze(reason: FreezeTrigger, details: string): Promise<void> {
        if (this.isFrozen) {
            logInfo('[FreezeController] Already frozen — ignoring duplicate trigger');
            return;
        }

        this.isFrozen = true;

        // 1. Log
        logError(
            `[FreezeController] 🚨 AUTO-FREEZE TRIGGERED: ${reason} — ${details}`,
        );

        // 2. Notify Discord
        await this.notifyDiscord(reason, details);

        // 3. Execute freeze script
        try {
            const freezeScript = path.join(this.projectRoot, 'scripts', 'enforce_freeze_flow.sh');
            logInfo(`[FreezeController] Executing freeze script: ${freezeScript}`);
            const { stdout } = await execAsync(`bash ${freezeScript} freeze`);
            logInfo(`[FreezeController] Freeze script output: ${stdout.trim()}`);
        } catch (err: any) {
            logError('[FreezeController] Freeze script failed', err);
        }
    }

    /**
     * Check if system is currently frozen
     */
    getIsFrozen(): boolean {
        return this.isFrozen;
    }

    /**
     * Reset freeze state — called after restart
     */
    reset(): void {
        this.isFrozen = false;
        logInfo('[FreezeController] Freeze state reset');
    }

    /**
     * Notify Discord về freeze event
     */
    private async notifyDiscord(reason: FreezeTrigger, details: string): Promise<void> {
        if (!this.discordWebhook) return;

        try {
            const severity = 'critical';
            const emoji = reason === 'MEMORY_LIMIT' ? '🧠' : reason === 'DOUBLE_ENTRY' ? '🔁' : '💀';

            if (typeof this.discordWebhook.postSystemAlert === 'function') {
                await this.discordWebhook.postSystemAlert(
                    `${emoji} AUTO-FREEZE: ${reason} — ${details}`,
                    severity,
                );
            }
        } catch (err) {
            logWarn('[FreezeController] Failed to notify Discord', err);
        }
    }
}

// Singleton export
export const freezeController = new FreezeController();
