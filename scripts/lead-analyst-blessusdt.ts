/**
 * Lead Analyst — BLESSUSDT Analysis & Tool Calls
 * Extreme dump -56% in 4h, RSI oversold but HIGH RISK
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

    console.log('🎯 Lead Analyst Analysis: BLESSUSDT');
    console.log('');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('');

    // 1. Get Golden Rules
    console.log('📖 Step 1: Reading Golden Rules...');
    if (goldenRulesTool) {
        const rulesResult = await goldenRulesTool.execute({ symbol: 'BLESSUSDT' });
        console.log('✅ Golden Rules:');
        console.log(rulesResult);
    } else {
        console.log('⚠️ Golden rules tool not found');
    }

    // 2. Get Lessons for Symbol
    console.log('');
    console.log('📚 Step 2: Reading Lessons for BLESSUSDT...');
    if (lessonsTool) {
        const lessonsResult = await lessonsTool.execute({ symbol: 'BLESSUSDT', limit: 3 });
        console.log('✅ Lessons:');
        console.log(lessonsResult);
    } else {
        console.log('⚠️ Lessons tool not found');
    }

    // 3. Send Discord Alert - HIGH RISK WARNING
    console.log('');
    console.log('📢 Step 3: Sending HIGH RISK Alert to Discord...');
    if (discordPostTool) {
        const discordResult = await discordPostTool.execute({
            channel: 'signals',
            priority: 'HIGH',
            title: '🚨 HIGH RISK: BLESSUSDT — SKIP (Potential Rug Pull)',
            content: `**🚨 WARNING: EXTREME DUMP DETECTED**

**Price Action:**
• Dump -56% in 4 hours (0.016 → 0.007)
• Volume spike 4.2B during crash — panic selling/liquidations
• Last candle +17.86% recovery — likely dead cat bounce

**Technical:**
• RSI 22.67 — extremely oversold BUT can continue lower
• EMA50=EMA200 anomaly — unreliable trend data (new listing?)
• Volume ratio 1.86x — elevated but from panic

**Risk Assessment:**
• 🚩 Rug Pull Pattern: Massive dump + volume spike + recovery trap
• 🚩 No clear support — price fell through all levels
• 🚩 EMA data anomaly — possibly new/poorly traded coin

**My Vote: SKIP (HIGH confidence)**
• Too risky — wait for stabilization
• If this recovers, look for entry after 12-24h consolidation
• Don't catch falling knife

**Projection:** SIDEWAYS/LOWER
• Scenario: BEARISH (0.7 confidence)
• Invalidation: If price breaks above $0.012 with strong volume

⏰ Analysis time: ${new Date().toISOString()}`,
            agentName: 'Lead Analyst',
            symbol: 'BLESSUSDT'
        });
        console.log('✅ Discord alert sent:', discordResult);
    } else {
        console.log('⚠️ Discord tool not found');
    }

    // 4. Store Lead Analyst Vote
    console.log('');
    console.log('💾 Step 4: Storing Lead Analyst Vote to Database...');
    if (dbStoreTool) {
        const storeResult = await dbStoreTool.execute({
            agentName: 'lead-analyst',
            data: {
                sessionId: 'blessusdt-2026-04-16-02-36',
                symbol: 'BLESSUSDT',
                timeframe: '1h',
                vote: 'SKIP',
                confidence: 'HIGH',
                agentRole: 'lead',
                analysis: `
VOTE: SKIP (HIGH confidence)

KEY FINDINGS:
• Extreme dump -56% in 4 hours (0.016 → 0.007)
• Volume spike 4.2B during crash — panic selling/liquidations
• RSI 22.67 extremely oversold — can continue lower
• EMA50=EMA200 anomaly — unreliable trend data
• Last candle +17.86% recovery — likely dead cat bounce

RISK ASSESSMENT:
• Hidden Risk: Rug pull pattern — massive dump + volume spike + recovery trap
• No clear support level — price fell through all levels
• EMA data anomaly suggests new/poorly traded coin
• If wrong: Price could bounce from oversold RSI, but unlikely

SETUP:
• SKIP — Too risky, wait for stabilization
• If recovery continues, consider entry after 12-24h consolidation
• Don't catch falling knife

PROJECTION:
• Scenario: BEARISH (0.7 confidence)
• Invalidation Level: $0.012 (if breaks above with strong volume)
• Reasoning: Rug pull pattern, no buyer support, panic volume
`,
                projection: {
                    scenario: 'BEARISH',
                    confidence: 0.7,
                    reasoning: 'Rug pull pattern, massive volume on dump, no clear support, EMA anomaly',
                    invalidationLevel: 0.012
                }
            }
        });
        console.log('✅ Vote stored to database:', storeResult);
    } else {
        console.log('⚠️ DB store tool not found');
    }

    console.log('');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('✅ Lead Analyst Analysis Complete');
    console.log('');
    console.log('📊 FINAL VOTE: SKIP (HIGH confidence)');
    console.log('🚨 RISK LEVEL: EXTREME (Rug Pull Pattern)');
    console.log('🔮 PROJECTION: BEARISH (0.7 confidence)');
    console.log('');
}

main().catch(console.error);