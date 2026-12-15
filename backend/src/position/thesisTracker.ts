/**
 * ThesisTracker — Theo dõi thesis của mỗi position
 *
 * Purpose: Mỗi entry phải có "lý do" — để sau này check thesis còn đúng không
 */

import { pgAdapter } from '../db/pgAdapter';
import { logInfo, logWarn, logError } from '../observation/logger';

/** Entry signals — lý do WHY chúng ta entry */
export interface EntrySignals {
    rsi?: { value: number; signal: 'overbought' | 'oversold' };
    macd?: { crossover: 'bullish' | 'bearish'; value: number };
    priceAction?: 'rejected_at_resistance' | 'bounced_at_support' | 'breakout' | 'breakdown';
    volume?: 'spike' | 'decline' | 'normal';
}

export interface InvalidationLevels {
    resistanceBreak?: number;
    supportBreak?: number;
    rsiReversal?: number;
}

export interface PositionThesis {
    predictionId: string;
    symbol: string;
    direction: 'LONG' | 'SHORT';
    entryPrice: number;
    entrySignals: EntrySignals;
    invalidationLevels: InvalidationLevels;
    createdAt: string;
    updatedAt?: string;
}

export interface ThesisStatus {
    weakening: { rsiDivergence: boolean; volumeDecline: boolean; momentumLoss: boolean };
    invalid: { resistanceBroke: boolean; supportBroke: boolean };
    drawdown: { fromPeak: number };
}

export class ThesisTracker {
    /**
     * Lưu thesis khi entry
     */
    async saveThesis(thesis: PositionThesis): Promise<void> {
        try {
            const thesisJson = JSON.stringify(thesis);
            await pgAdapter.run(
                `UPDATE positions SET thesis_json = ? WHERE prediction_id = ?`,
                [thesisJson, thesis.predictionId]
            );
            logInfo(`[ThesisTracker] Saved thesis for ${thesis.symbol} (${thesis.direction})`);
        } catch (err) {
            logError(`[ThesisTracker] Failed to save thesis for ${thesis.predictionId}`, err);
            throw err;
        }
    }

    /**
     * Lấy thesis từ DB
     */
    async getThesis(predictionId: string): Promise<PositionThesis | null> {
        try {
            const row: any = await pgAdapter.get(
                `SELECT thesis_json FROM positions WHERE prediction_id = ? AND thesis_json IS NOT NULL`,
                [predictionId]
            );

            if (row?.thesis_json) {
                return JSON.parse(row.thesis_json);
            }

            return null;
        } catch (err) {
            logError(`[ThesisTracker] Failed to get thesis for ${predictionId}`, err);
            return null;
        }
    }

    /**
     * Lấy tất cả thesis của open positions
     */
    async getAllOpenTheses(): Promise<PositionThesis[]> {
        try {
            const rows: any[] = await pgAdapter.all(
                `SELECT thesis_json FROM positions WHERE thesis_json IS NOT NULL`
            );

            return rows
                .map(row => row.thesis_json)
                .filter(Boolean)
                .map(json => JSON.parse(json));
        } catch (err) {
            logError('[ThesisTracker] Failed to get all open theses', err);
            return [];
        }
    }

    /**
     * Cập nhật thesis
     */
    async updateThesis(predictionId: string, updates: Partial<PositionThesis>): Promise<void> {
        try {
            const existing = await this.getThesis(predictionId);
            if (!existing) {
                logWarn(`[ThesisTracker] Cannot update — thesis not found for ${predictionId}`);
                return;
            }

            const updated: PositionThesis = { ...existing, ...updates, updatedAt: new Date().toISOString() };
            await this.saveThesis(updated);
            logInfo(`[ThesisTracker] Updated thesis for ${predictionId}`);
        } catch (err) {
            logError(`[ThesisTracker] Failed to update thesis for ${predictionId}`, err);
            throw err;
        }
    }

    /**
     * Xóa thesis khi position đóng
     */
    async clearThesis(predictionId: string): Promise<void> {
        try {
            await pgAdapter.run(
                `UPDATE positions SET thesis_json = NULL WHERE prediction_id = ?`,
                [predictionId]
            );
            logInfo(`[ThesisTracker] Cleared thesis for ${predictionId}`);
        } catch (err) {
            logError(`[ThesisTracker] Failed to clear thesis for ${predictionId}`, err);
        }
    }
}
