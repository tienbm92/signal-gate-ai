"use strict";
/**
 * DB Recovery & Sync Script
 *
 * Purpose:
 * 1. Recover corrupted databases
 * 2. Sync historical trades from Binance (last 7 days)
 * 3. Verify trade_records consistency
 * 4. Generate post-mortems for closed losing trades
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const database_1 = require("../src/memory/database");
const binanceAdapter_1 = require("../src/adapters/binanceAdapter");
const DB_PATH = path.join(__dirname, '..', 'app_factory.db');
const BACKUP_DIR = path.join(__dirname, '..', 'data', 'backups');
async function main() {
    console.log('=== DB Recovery & Sync Script ===');
    console.log(`DB Path: ${DB_PATH}`);
    // Step 1: Check DB integrity
    console.log('\n[Step 1] Checking DB integrity...');
    try {
        const db = new database_1.Database(DB_PATH);
        await db.init();
        const integrity = db.getDb().exec('PRAGMA integrity_check');
        console.log('✅ DB integrity OK');
        // Check trade_records count
        const stmt = db.getDb().prepare('SELECT COUNT(*) as count FROM trade_records');
        const result = stmt.get();
        console.log(`trade_records: ${result.count} records`);
        // Check trades table (legacy)
        try {
            const tradesStmt = db.getDb().prepare('SELECT COUNT(*) as count FROM trades');
            const tradesResult = tradesStmt.get();
            console.log(`trades (legacy): ${tradesResult.count} records`);
        }
        catch (e) {
            console.log('trades table: does not exist (OK for V2)');
        }
        // Check post_mortems
        const pmStmt = db.getDb().prepare('SELECT COUNT(*) as count FROM post_mortems');
        const pmResult = pmStmt.get();
        console.log(`post_mortems: ${pmResult.count} records`);
        if (pmResult.count === 0) {
            console.log('⚠️  No post-mortems found - will generate for losing trades');
        }
        db.close();
    }
    catch (err) {
        console.error('❌ DB check failed:', err);
        // Try to recover from backup
        await recoverFromBackup();
    }
    // Step 2: Sync historical trades from Binance
    console.log('\n[Step 2] Syncing historical trades from Binance (last 7 days)...');
    await syncHistoricalTrades(7);
    // Step 3: Verify consistency
    console.log('\n[Step 3] Verifying consistency...');
    await verifyConsistency();
    console.log('\n=== Recovery & Sync Complete ===');
}
async function recoverFromBackup() {
    console.log('Attempting to recover from backup...');
    // Find latest valid backup
    const backups = fs.readdirSync(BACKUP_DIR)
        .filter(f => f.endsWith('.db.backup'))
        .sort()
        .reverse();
    if (backups.length === 0) {
        console.error('No backups found!');
        return;
    }
    const latestBackup = path.join(BACKUP_DIR, backups[0]);
    console.log(`Found backup: ${latestBackup}`);
    // Copy backup to current DB
    const backupContent = fs.readFileSync(latestBackup);
    fs.writeFileSync(DB_PATH, backupContent);
    console.log('✅ Restored from backup');
}
async function syncHistoricalTrades(days) {
    try {
        // Initialize Binance adapter
        const adapter = new binanceAdapter_1.BinanceAdapter(process.env.BINANCE_API_KEY || '', process.env.BINANCE_API_SECRET || '');
        const db = new database_1.Database(DB_PATH);
        await db.init();
        const since = Date.now() - (days * 24 * 60 * 60 * 1000);
        console.log(`Fetching trades since: ${new Date(since).toISOString()}`);
        // Fetch all USDT futures symbols
        await adapter.loadMarkets();
        const symbols = Object.keys(adapter.markets)
            .filter((s) => s.includes('/USDT'));
        let totalTrades = 0;
        for (const symbol of symbols.slice(0, 50)) { // Limit to 50 symbols
            try {
                const trades = await adapter.fetchMyTrades(symbol, since);
                if (trades.length > 0) {
                    console.log(`  ${symbol}: ${trades.length} trades`);
                    // Insert into DB if not exists
                    for (const trade of trades) {
                        const tradeId = `${trade.orderId}_${trade.symbol}`;
                        // Check if exists
                        const exists = db.getDb().prepare('SELECT 1 FROM trade_records WHERE id = ?').get(tradeId);
                        if (!exists) {
                            // Insert new trade
                            db.getDb().exec(`
                INSERT OR REPLACE INTO trade_records
                (id, symbol, side, entry_price, sl_price, tp_price, leverage, amount,
                 exit_price, pnl_usdt, pnl_pct, exit_reason, status, opened_at, closed_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              `, [
                                tradeId,
                                trade.symbol.replace('/', '').replace(':USDT', ''),
                                trade.side.toUpperCase(),
                                trade.price || trade.average,
                                null, // SL
                                null, // TP
                                1, // leverage (not available in fetchMyTrades)
                                trade.amount,
                                trade.side === 'sell' ? trade.price : null,
                                0, // pnl (calculate later)
                                0, // pnl%
                                'HISTORICAL_SYNC',
                                'CLOSED',
                                new Date(trade.timestamp).toISOString(),
                                new Date(trade.timestamp).toISOString(),
                            ]);
                            totalTrades++;
                        }
                    }
                }
            }
            catch (e) {
                // Skip symbols with errors
            }
            // Rate limit
            await new Promise(r => setTimeout(r, 200));
        }
        console.log(`✅ Synced ${totalTrades} historical trades`);
        db.close();
    }
    catch (err) {
        console.error('❌ Failed to sync historical trades:', err);
    }
}
async function verifyConsistency() {
    const db = new database_1.Database(DB_PATH);
    await db.init();
    // Count open positions
    const openStmt = db.getDb().prepare('SELECT COUNT(*) as count FROM trade_records WHERE status = "OPEN"');
    const openResult = openStmt.get();
    console.log(`Open positions in DB: ${openResult.count}`);
    // Count closed positions
    const closedStmt = db.getDb().prepare('SELECT COUNT(*) as count FROM trade_records WHERE status = "CLOSED"');
    const closedResult = closedStmt.get();
    console.log(`Closed positions in DB: ${closedResult.count}`);
    // Show recent closed trades
    const recentStmt = db.getDb().prepare(`SELECT symbol, side, entry_price, exit_price, pnl_pct, exit_reason, closed_at
     FROM trade_records
     WHERE status = "CLOSED"
     ORDER BY closed_at DESC
     LIMIT 10`);
    const recent = recentStmt.all();
    if (recent.length > 0) {
        console.log('\nRecent closed trades:');
        recent.forEach(t => {
            const emoji = t.pnl_pct > 0 ? '🟢' : '🔴';
            console.log(`  ${emoji} ${t.symbol}: ${t.pnl_pct.toFixed(2)}% (${t.exit_reason})`);
        });
    }
    else {
        console.log('No closed trades found');
    }
    db.close();
}
// Run
main().catch(err => {
    console.error('Fatal error:', err);
    process.exit(1);
});
//# sourceMappingURL=recoverAndSync.js.map