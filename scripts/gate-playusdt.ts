import { DiscordTools } from '../backend/src/tools/discordTools';
import { FileTools } from '../backend/src/tools/fileTools';
import { MarketTools } from '../backend/src/tools/marketTools';
import { MemoryTools } from '../backend/src/tools/memoryTools';
import { TradingTools } from '../backend/src/tools/tradingTools';
import { DbManager } from '../backend/src/db/dbManager';
import * as path from 'path';
import * as fs from 'fs';

async function main() {
    const BACKEND_ROOT = path.resolve(__dirname, '..', 'backend');

    // Initialize DB
    const dbManager = DbManager.getInstance();
    const db = await dbManager.initialize();
    
    // Load schema
    const schemaPath = path.join(BACKEND_ROOT, 'src', 'db', 'schema.sql');
    if (fs.existsSync(schemaPath)) {
        const schemaSql = fs.readFileSync(schemaPath, 'utf-8');
        await db.exec(schemaSql);
    }

    // Load config
    const { loadAllConfigs } = await import('../backend/src/config/loader');
    const { loadSecrets } = await import('../backend/src/config/secrets');
    loadAllConfigs(path.join(BACKEND_ROOT, 'config'));
    loadSecrets();

    // Initialize tools
    const fileTools = new FileTools();
    const marketTools = new MarketTools();
    const memoryTools = new MemoryTools();
    const tradingTools = new TradingTools();
    const discordTools = new DiscordTools();

    const allTools = [
        ...fileTools.getTools(),
        ...marketTools.getTools(),
        ...memoryTools.getTools(),
        ...tradingTools.getTools(),
        ...discordTools.getTools()
    ];

    console.log('🚦 Gate Analysis: PLAYUSDT — Score 2/10 — SKIP');
    console.log('');
    console.log('❌ BB Width 85.08 >> 15 — VI PHẬM RULE #10 (volatility cực cao)');
    console.log('❌ Volume ratio 0.14 — dưới average, không có participation');
    console.log('❌ RSI 54.68 neutral — không extreme để entry');
    console.log('❌ Multi-TF mâu thuẫn (1h bullish vs 1d bearish)');
    console.log('❌ Chỉ 2 triggers matched, không đủ confluence');
    console.log('');
    console.log('🚫 SKIP — Hard anti-pattern violation (BB Width > 0.15)');
    console.log('');
    console.log('📢 Posting SKIP notification to Discord...');

    // Call discord_post_message - SKIP notification
    const discordTool = allTools.find(t => t.name === 'discord_post_message');
    if (discordTool) {
        const discordResult = await discordTool.execute({
            channel: 'signals',
            priority: 'NORMAL',
            title: '[🚦 Gate] PLAYUSDT — Score 2/10 — SKIP (BB Width vi phạm Rule #10)',
            content: `**Score:** 2/10 | **Bias:** SKIP

❌ **Lý do SKIP:**
• BB Width 85.08 >> 15 — VI PHẠM RULE #10 (volatility cực cao)
• Volume ratio 0.14 — dưới average, không có participation
• RSI 54.68 neutral — không extreme
• Multi-TF mâu thuẫn (1h bullish vs 1d bearish)

📊 Chỉ 2 triggers matched, không đủ confluence.
🚫 Không mời specialists vì signal vi phạm hard anti-pattern.

**Rule #10:** NO TRADE khi BB Width > 0.15`
        });
        console.log('✅ Discord result:', JSON.stringify(discordResult, null, 2));
    } else {
        console.log('⚠️ discord_post_message tool not found');
    }

    // Store gate decision in DB
    await db.run(`
        INSERT INTO gate_decisions (symbol, timestamp, score, bias, action, triggers_matched, key_factors, concerns)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `, [
        'PLAYUSDT',
        '2026-03-30 22:08:26',
        2,
        'SKIP',
        'SKIP',
        JSON.stringify(['macd_cross', 'adx_trend']),
        JSON.stringify(['ADX 37.35 trend mạnh', 'EMA50 > EMA200 bullish']),
        JSON.stringify(['BB Width 85.08 >> 15 (Rule #10 violation)', 'Volume ratio 0.14 thấp', 'RSI 54.68 neutral', 'Multi-TF mâu thuẫn'])
    ]);

    console.log('\n✅ Gate decision saved to DB and Discord notified!');
}

main().catch(console.error);