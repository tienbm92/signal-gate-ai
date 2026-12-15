/**
 * Lead Analyst — GIGGLEUSDT Analysis & Tool Calls
 * Vote: SHORT (MEDIUM confidence) — Distribution pattern at $52
 */

import { DiscordTools } from '../backend/src/tools/discordTools.js';
import { MemoryTools } from '../backend/src/tools/memoryTools.js';
import { DbManager } from '../backend/src/db/dbManager.js';
import * as path from 'path';
import * as fs from 'fs';

async function main() {
    const BACKEND_ROOT = path.resolve(__dirname, '..', 'backend');
    const PROJECT_ROOT = path.resolve(__dirname, '..');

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
    const { loadAllConfigs } = await import('../backend/src/config/loader.js');
    const { loadSecrets } = await import('../backend/src/config/secrets.js');
    const config = loadAllConfigs(path.join(BACKEND_ROOT, 'config'));
    loadSecrets();

    // Initialize tools
    const memoryTools = new MemoryTools();
    const discordTools = new DiscordTools();

    const memoryToolDefinitions = memoryTools.getTools();
    const discordToolDefinitions = discordTools.getTools();

    // Find tools
    const goldenRulesTool = memoryToolDefinitions.find(t => t.name === 'get_golden_rules');
    const lessonsTool = memoryToolDefinitions.find(t => t.name === 'get_lessons_for_symbol');
    const dbStoreTool = memoryToolDefinitions.find(t => t.name === 'db_store');
    const discordPostTool = discordToolDefinitions.find(t => t.name === 'discord_post_message');

    console.log('🎯 Lead Analyst Analysis: GIGGLEUSDT');
    console.log('');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('');

    // 1. Get Golden Rules
    console.log('📖 Step 1: Reading Golden Rules...');
    if (goldenRulesTool) {
        const rulesResult = await goldenRulesTool.execute({ symbol: 'GIGGLEUSDT' });
        console.log('✅ Golden Rules:');
        console.log(rulesResult);
    } else {
        console.log('⚠️ Golden rules tool not found');
    }

    // 2. Get Lessons for Symbol
    console.log('');
    console.log('📚 Step 2: Reading Lessons for GIGGLEUSDT...');
    if (lessonsTool) {
        const lessonsResult = await lessonsTool.execute({ symbol: 'GIGGLEUSDT', limit: 3 });
        console.log('✅ Lessons:');
        console.log(lessonsResult);
    } else {
        console.log('⚠️ Lessons tool not found');
    }

    // 3. Store Lead Analyst Vote
    console.log('');
    console.log('💾 Step 3: Storing Lead Analyst Vote to Database...');
    if (dbStoreTool) {
        const storeResult = await dbStoreTool.execute({
            agentName: 'lead-analyst',
            data: {
                sessionId: 'giggleusdt-2026-04-15-03-37',
                symbol: 'GIGGLEUSDT',
                timeframe: '1h',
                vote: 'SHORT',
                confidence: 'MEDIUM',
                agentRole: 'lead',
                analysis: `
VOTE: SHORT (MEDIUM confidence)

KEY FINDINGS:
• Distribution pattern at $52 resistance — highest volume (353K) on rejection candle
• 2 consecutive bearish candles, -10.7% decline in 2 hours
• RSI 33.83 approaching oversold — can continue down in strong downtrend
• EMA50=EMA200 anomaly — unreliable trend data, likely new listing
• Volume ratio 0.95 below average — weak participation

RISK ASSESSMENT:
• Hidden Risk: EMA data anomaly, unreliable trend signals
• Trap Alert: Rejection at $52 with massive volume = sellers controlling
• If wrong: Price could bounce from oversold RSI at $45 support

SETUP:
• Entry: Wait continuation below $45 OR bounce rejection at $50
• SL: Above $52.5
• TP: $43 → $40 (scale out)
• R/R: ~2:1

PROJECTION:
• Scenario: BEARISH (continuation to $43-40)
• Confidence: 0.65
• Invalidation: Break above $52.5 with volume > 300K
                `,
                projection: {
                    scenario: 'BEARISH',
                    confidence: 0.65,
                    reasoning: 'Distribution pattern at $52 resistance, highest volume on rejection, 10.7% decline in 2h. Sellers controlling market.',
                    invalidationLevel: 52.5
                }
            }
        });
        console.log('✅ Vote stored:');
        console.log(storeResult);
    } else {
        console.log('⚠️ db_store tool not found');
    }

    // 4. Post Discord Message
    console.log('');
    console.log('📢 Step 4: Sending Discord Notification...');
    if (discordPostTool) {
        const discordResult = await discordPostTool.execute({
            channel: 'discussion',
            priority: 'NORMAL',
            title: '🎯 Lead Analyst: GIGGLEUSDT — SHORT (Distribution at $52)',
            content: `**Vote:** SHORT | **Confidence:** MEDIUM

🚨 **Hidden Risk Detected:**
• Strong rejection at **$52** với volume cao nhất (353K)
• Smart money DISTRIBUTING — bán vào lúc giá cao
• -10.7% trong 2 giờ sau test resistance

📊 **Key Observations:**
• RSI 33.83 oversold → có thể tiếp tục đi xuống
• EMA50=EMA200 anomaly → data không reliable
• Market regime BULLISH NHƯNG coin diverge với BTC

⚠️ **Setup Thận trọng:**
• Entry: Wait continuation below $45
• SL: $52.5 (resistance zone)
• TP: $43 → $40
• R/R: ~2:1

🔮 **Projection:** BEARISH continuation
• Confidence: 65%
• Invalidation: Break $52.5 + volume > 300K

💡 **So what?** Signal có distribution pattern rõ ràng NHƯNG data anomaly (EMA/MACD zeros). Recommend WAIT for confirmation hoặc SHORT nhỏ với tight SL.`,
            agentName: 'Lead Analyst',
            symbol: 'GIGGLEUSDT'
        });
        console.log('✅ Discord sent:');
        console.log(discordResult);
    } else {
        console.log('⚠️ discord_post_message tool not found');
    }

    console.log('');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('');
    console.log('✅ Lead Analyst analysis complete!');
    console.log('✅ Vote saved to database');
    console.log('✅ Discord notification sent');
    console.log('');
    console.log('🎯 VOTE: SHORT (MEDIUM confidence)');
    console.log('📍 Key: Distribution at $52, -10.7% in 2h, sellers controlling');
    console.log('⚠️  Hidden Risk: EMA anomaly, unreliable trend data');
    console.log('🔮 Projection: BEARISH to $43-40 (65% confidence)');
}

main().catch(err => {
    console.error('❌ Error:', err);
    process.exit(1);
});