#!/usr/bin/env node
/**
 * Patch CCXT barrel file — chỉ giữ lại Binance exchanges
 * 
 * Giảm heap usage ~15-20MB bằng cách loại bỏ 100+ unused exchange modules
 * 
 * Patches:
 *   1. require('./src/xxx.js') lines — comment out
 *   2. require('./src/pro/xxx.js') lines — comment out  
 *   3. const exchanges = { ... } entries — remove
 *   4. const pro = { ... } entries — remove
 *   5. exports.xxx = xxx["default"] lines — remove
 * 
 * Usage: node scripts/patch-ccxt.js
 * Re-run on npm install (idempotent via backup/restore)
 */

const fs = require('fs');
const path = require('path');

const CCXT_FILE = path.join(__dirname, '..', 'node_modules', 'ccxt', 'dist', 'cjs', 'ccxt.js');
const BACKUP_FILE = CCXT_FILE + '.backup';

// Exchanges to keep (Binance family only)
const KEEP_SPOT = new Set(['binance', 'binanceusdm', 'binancecoinm', 'binanceus']);
const KEEP_PRO = new Set(['binance']); // pro/websocket only has some exchanges

function patchCcxt() {
    console.log('[Patch CCXT] Starting...');
    console.log(`Target: ${CCXT_FILE}`);
    
    if (!fs.existsSync(CCXT_FILE)) {
        console.error('[Patch CCXT] File not found:', CCXT_FILE);
        process.exit(1);
    }
    
    // Always restore from backup first (idempotent)
    let content;
    if (fs.existsSync(BACKUP_FILE)) {
        content = fs.readFileSync(BACKUP_FILE, 'utf8');
        console.log('[Patch CCXT] Restored from backup');
    } else {
        content = fs.readFileSync(CCXT_FILE, 'utf8');
        fs.writeFileSync(BACKUP_FILE, content, 'utf8');
        console.log('[Patch CCXT] Backup created');
    }
    
    const lines = content.split('\n');
    const patchedLines = [];
    
    let stats = {
        requireCommented: 0,
        proRequireCommented: 0,
        exchangesEntriesRemoved: 0,
        proEntriesRemoved: 0,
        exportsRemoved: 0,
    };
    
    let inExchangesBlock = false;
    let inProBlock = false;
    let braceDepth = 0;
    
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmed = line.trim();
        
        // ── 1. Comment out require('./src/xxx.js') for non-Binance ──
        const requireMatch = trimmed.match(/^var (\w+) = require\('\.\/src\/(\w+)\.js'\);$/);
        if (requireMatch) {
            const exchangeName = requireMatch[2];
            if (!KEEP_SPOT.has(exchangeName)) {
                patchedLines.push(`// PATCHED: ${trimmed}`);
                stats.requireCommented++;
                continue;
            }
        }
        
        // ── 1b. Comment out pro requires: var xxx$1 = require('./src/pro/xxx.js') ──
        const proRequireMatch = trimmed.match(/^var (\w+)\$1 = require\('\.\/src\/pro\/(\w+)\.js'\);$/);
        if (proRequireMatch) {
            const exchangeName = proRequireMatch[2];
            if (!KEEP_PRO.has(exchangeName)) {
                patchedLines.push(`// PATCHED-PRO: ${trimmed}`);
                stats.proRequireCommented++;
                continue;
            }
        }
        
        // ── 2. Track exchanges/pro block entries ──
        if (trimmed.startsWith('const exchanges = {')) {
            inExchangesBlock = true;
            braceDepth = 1;
            patchedLines.push(line);
            continue;
        }
        if (trimmed.startsWith('const pro = {')) {
            inProBlock = true;
            braceDepth = 1;
            patchedLines.push(line);
            continue;
        }
        
        if (inExchangesBlock) {
            // Check if line is an entry like 'xxx': xxx["default"], or 'xxx': xxx$1["default"],
            const entryMatch = trimmed.match(/^'(\w+)': [\w$]+\["default"\],?$/);
            if (entryMatch) {
                const exchangeName = entryMatch[1];
                if (!KEEP_SPOT.has(exchangeName)) {
                    // Skip this line (remove from exchanges object)
                    stats.exchangesEntriesRemoved++;
                    continue;
                }
            }
            // Check for closing brace
            if (trimmed === '};' || trimmed === '};' || (trimmed.startsWith('}') && !trimmed.includes(':'))) {
                inExchangesBlock = false;
            }
        }
        
        if (inProBlock) {
            // FIX: Allow $ in variable name (e.g., binance$1)
            const entryMatch = trimmed.match(/^'(\w+)': [\w$]+\["default"\],?$/);
            if (entryMatch) {
                const exchangeName = entryMatch[1];
                if (!KEEP_PRO.has(exchangeName)) {
                    stats.proEntriesRemoved++;
                    continue;
                }
            }
            if (trimmed === '};' || (trimmed.startsWith('}') && !trimmed.includes(':'))) {
                inProBlock = false;
            }
        }
        
        // ── 3. Comment out exports.xxx for non-Binance ──
        const exportMatch = trimmed.match(/^exports\.(\w+) = (\w+)\["default"\];$/);
        if (exportMatch) {
            const exportName = exportMatch[1];
            // Keep these exports always
            const KEEP_EXPORTS = new Set(['Exchange', 'Precise', 'functions', 'exchanges', 'pro', 'version', 'default']);
            if (!KEEP_EXPORTS.has(exportName) && !KEEP_SPOT.has(exportName)) {
                patchedLines.push(`// PATCHED-EXPORT: ${trimmed}`);
                stats.exportsRemoved++;
                continue;
            }
        }
        
        patchedLines.push(line);
    }
    
    const result = patchedLines.join('\n');
    
    // Write patched file
    fs.writeFileSync(CCXT_FILE, result, 'utf8');
    
    console.log(`[Patch CCXT] ✅ Patched successfully`);
    console.log(`[Patch CCXT] Spot requires commented: ${stats.requireCommented}`);
    console.log(`[Patch CCXT] Pro requires commented: ${stats.proRequireCommented}`);
    console.log(`[Patch CCXT] Exchanges entries removed: ${stats.exchangesEntriesRemoved}`);
    console.log(`[Patch CCXT] Pro entries removed: ${stats.proEntriesRemoved}`);
    console.log(`[Patch CCXT] Exports removed: ${stats.exportsRemoved}`);
    console.log(`[Patch CCXT] Original: ${Buffer.byteLength(content)} bytes → Patched: ${Buffer.byteLength(result)} bytes`);
    console.log(`[Patch CCXT] Expected memory savings: ~15-20 MB`);
}

try {
    patchCcxt();
} catch (err) {
    console.error('[Patch CCXT] Error:', err);
    process.exit(1);
}
