/**
 * AlertManager — System-level Discord alerts
 *
 * Sends alerts for:
 *   - Process crash/restart (PM2 event or watchdog death)
 *   - Balance drop > threshold in 1 hour
 *   - Reconcile force-close
 *   - Entry fail streak > N consecutive failures
 *   - Grace period exceeded
 *
 * Uses existing DiscordWebhook for delivery, adds dedup/cooldown logic.
 */

import { DiscordWebhook } from './discordWebhook';
import { logInfo, logWarn } from './logger';

export interface AlertManagerOpts {
    cooldownMs?: number;       // Minimum time between same-type alerts (default 15 min)
    balanceDropPct?: number;   // Threshold for balance drop alerts (default 5%)
    entryFailStreak?: number;  // Consecutive failures before alert (default 5)
}

export class AlertManager {
    private discord: DiscordWebhook | null = null;
    private cooldowns: Map<string, number> = new Map();
    private opts: Required<AlertManagerOpts>;

    constructor(discord?: DiscordWebhook, opts?: AlertManagerOpts) {
        this.discord = discord ?? null;
        this.opts = {
            cooldownMs: opts?.cooldownMs ?? 15 * 60 * 1000,
            balanceDropPct: opts?.balanceDropPct ?? 5,
            entryFailStreak: opts?.entryFailStreak ?? 5,
        };
    }

    setDiscord(discord: DiscordWebhook): void {
        this.discord = discord;
    }

    // ── Cooldown check ──
    private canSend(type: string): boolean {
        const last = this.cooldowns.get(type) || 0;
        if (Date.now() - last < this.opts.cooldownMs) {
            return false;
        }
        this.cooldowns.set(type, Date.now());
        return true;
    }

    // ── Process crash ──
    async onProcessCrash(pid: number | string, reason: string, rss?: string): Promise<void> {
        if (!this.canSend('process_crash')) return;
        logWarn(`[AlertManager] Process crash: PID ${pid} — ${reason}`);
        await this.sendError(
            'Process Crash',
            `PID: ${pid}\nReason: ${reason}\nRSS: ${rss ?? 'unknown'}`,
        );
    }

    // ── Balance drop ──
    async onBalanceDrop(beforeUsd: number, afterUsd: number, pctDrop: number): Promise<void> {
        if (pctDrop < this.opts.balanceDropPct) return;
        if (!this.canSend(`balance_drop_${Math.round(pctDrop)}`)) return;
        logWarn(`[AlertManager] Balance drop: $${beforeUsd.toFixed(2)} → $${afterUsd.toFixed(2)} (${pctDrop.toFixed(1)}%)`);
        await this.sendError(
            'Balance Drop Detected',
            `Before: $${beforeUsd.toFixed(2)}\nAfter: $${afterUsd.toFixed(2)}\nDrop: ${pctDrop.toFixed(1)}%\nThreshold: ${this.opts.balanceDropPct}%`,
        );
    }

    // ── Reconcile force-close ──
    async onReconcileForceClose(symbol: string, side: string, reason: string): Promise<void> {
        const key = `reconcile_force_close_${symbol}_${side}`;
        if (!this.canSend(key)) return;
        logWarn(`[AlertManager] Reconcile force-close: ${symbol} ${side} — ${reason}`);
        await this.sendError(
            `Reconcile Force-Close: ${symbol} ${side}`,
            `Reason: ${reason}\nAction: Position force-closed via reconcile`,
        );
    }

    // ── Entry fail streak ──
    async onEntryFailStreak(streak: number, lastError: string): Promise<void> {
        if (streak < this.opts.entryFailStreak) return;
        if (!this.canSend(`entry_fail_streak_${streak}`)) return;
        logWarn(`[AlertManager] Entry fail streak: ${streak} consecutive failures`);
        await this.sendError(
            `Entry Fail Streak: ${streak}`,
            `Consecutive failures: ${streak}\nLast error: ${(lastError || '').slice(0, 500)}`,
        );
    }

    // ── Grace period exceeded ──
    async onGracePeriodExceeded(symbol: string, side: string, elapsedMs: number): Promise<void> {
        if (!this.canSend(`grace_exceeded_${symbol}_${side}`)) return;
        logWarn(`[AlertManager] Grace period exceeded: ${symbol} ${side} (${(elapsedMs / 1000).toFixed(0)}s)`);
        await this.sendMonitor(
            `Grace Period Exceeded: ${symbol} ${side}`,
            `Elapsed: ${(elapsedMs / 1000).toFixed(0)}s\nAction: Review needed`,
        );
    }

    // ── System ready ──
    async onSystemReady(mode: string, exchange: string): Promise<void> {
        if (!this.discord) return;
        logInfo(`[AlertManager] System ready: ${mode} on ${exchange}`);
        await this.sendMonitor(
            'System Ready',
            `Mode: ${mode}\nExchange: ${exchange}\nTime: ${new Date().toISOString()}`,
        );
    }

    // ── Internal send helpers ──
    private async sendError(title: string, message: string): Promise<void> {
        if (!this.discord) return;
        try {
            await this.discord.postSystemAlert(message, 'critical');
        } catch (err) {
            logWarn(`[AlertManager] Failed to send error alert: ${title}`);
        }
    }

    private async sendMonitor(title: string, message: string): Promise<void> {
        if (!this.discord) return;
        try {
            await this.discord.postSystemAlert(message, 'warning');
        } catch (err) {
            logWarn(`[AlertManager] Failed to send monitor alert: ${title}`);
        }
    }

    // ── Cleanup expired cooldowns ──
    cleanup(): void {
        const now = Date.now();
        const MAX_COOLDOWN_AGE = this.opts.cooldownMs * 4;
        for (const [key, ts] of this.cooldowns.entries()) {
            if (now - ts > MAX_COOLDOWN_AGE) {
                this.cooldowns.delete(key);
            }
        }
    }
}
