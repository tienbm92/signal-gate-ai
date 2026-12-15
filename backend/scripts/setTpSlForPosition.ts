/**
 * Script để set TP/SL cho position không có
 * Usage: npx ts-node scripts/setTpSlForPosition.ts
 */

import * as path from 'path';
import * as sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import { logInfo, logError } from '../src/observation/logger';

const DB_PATH = path.join(__dirname, '..', 'data', 'signal-gate.db');

async function main() {
    try {
        // Get current BTC price via CCXT directly (no adapter needed)
        const ccxt = require('ccxt');
        const exchange = new ccxt.binance({ enableRateLimit: false });
        const ticker = await exchange.fetchTicker('BTC/USDT:USDT');
        const currentPrice = ticker.last;

        console.log('='.repeat(60));
        console.log('📊 BTC/USDT Position TP/SL Setter');
        console.log('='.repeat(60));
        console.log(`Current Price: $${currentPrice}`);

        // Open database
        const db = await open({
            filename: DB_PATH,
            driver: sqlite3.Database
        });

        // Query position without TP/SL
        const rows = await db.all(`
            SELECT id, symbol, side, entry_price, leverage, stop_loss, take_profit
            FROM open_positions
            WHERE stop_loss IS NULL OR take_profit IS NULL
        `);

        if (rows.length === 0) {
            console.log('✅ No positions without TP/SL');
            await db.close();
            return;
        }

        console.log(`\n⚠️  Found ${rows.length} position(s) without TP/SL:\n`);

        for (const row of rows) {
            const entryPrice = row.entry_price;
            const isShort = row.side === 'SHORT';

            // Calculate TP/SL based on position side
            // For SHORT: SL above entry (2%), TP below entry (4%) for 2:1 RR
            // For LONG: SL below entry (2%), TP above entry (4%) for 2:1 RR
            const slPercent = 0.02; // 2% stop loss
            const tpPercent = 0.04; // 4% take profit (2:1 reward/risk)

            let stopLoss: number;
            let takeProfit: number;

            if (isShort) {
                stopLoss = entryPrice * (1 + slPercent);      // SL above entry
                takeProfit = entryPrice * (1 - tpPercent);    // TP below entry
            } else {
                stopLoss = entryPrice * (1 - slPercent);      // SL below entry
                takeProfit = entryPrice * (1 + tpPercent);    // TP above entry
            }

            console.log(`Position: ${row.symbol} ${row.side}`);
            console.log(`  Entry:    $${entryPrice}`);
            console.log(`  Current:  $${currentPrice}`);
            console.log(`  SL (2%):  $${stopLoss.toFixed(2)}`);
            console.log(`  TP (4%):  $${takeProfit.toFixed(2)}`);
            console.log(`  Leverage: ${row.leverage}x`);
            console.log('');

            // Update database with optimistic locking
            const version = row.version || 1;
            const newVersion = version + 1;

            const result = await db.run(`
                UPDATE open_positions
                SET stop_loss = ?, take_profit = ?, version = ?, updated_at = datetime('now')
                WHERE id = ? AND version = ?
            `, [stopLoss, takeProfit, newVersion, row.id, version]);

            if (result.changes > 0) {
                console.log(`  ✅ Updated TP/SL for ${row.symbol}`);
                logInfo(`[SetTpSl] Updated ${row.symbol}: SL=${stopLoss.toFixed(2)}, TP=${takeProfit.toFixed(2)}`);
            } else {
                console.log(`  ⚠️  No changes (version mismatch?)`);
            }
            console.log('');
        }

        await db.close();

        console.log('='.repeat(60));
        console.log('✅ Done!');
        console.log('='.repeat(60));

    } catch (err: any) {
        console.error('❌ Error:', err.message);
        logError('[SetTpSl] Script failed', err);
        process.exit(1);
    }
}

main();
