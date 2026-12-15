import { MemoryTools } from '../backend/src/tools/memoryTools';
import { DiscordTools } from '../backend/src/tools/discordTools';
import { AppDatabase } from '../backend/src/db/database';
import { initDb } from '../backend/src/db/initDb';
import { loadAllConfigs } from '../backend/src/config/loader';
import { loadSecrets } from '../backend/src/config/secrets';
import * as path from 'path';

async function main() {
    await initDb();
    
    const PROJECT_ROOT = path.resolve(__dirname, '../');
    const config = loadAllConfigs(path.join(PROJECT_ROOT, 'config'));
    loadSecrets();

    const memoryTools = new MemoryTools();
    const discordTools = new DiscordTools();

    const sessionId = `stousdt_4h_${Date.now()}`;
    const symbol = 'STOUSDT';

    const voteData = {
        sessionId,
        vote: 'SKIP',
        confidence: 'LOW',
        agentRole: 'lead_analyst',
        analysis: `⛔ VIOLATION Rule 10: BB Width 57.69% >> 0.15 threshold = NO TRADE. 

**Market Regime**: BEAR (confidence 1.0) — All TFs aligned bearish.

**Multi-TF Analysis**:
• 1D: RSI 73.29 (OVERBOUGHT), ADX 48.75, trend BEARISH, MACD histogram +0.006
• 4H: RSI 65.13, ADX 58.49 (strong trend), MACD histogram -0.00084 (bearish)
• 1H: RSI 47.78 (neutral), ADX 31.72, trend BEARISH

**Setup Quality**: 2/10 — Rule violation + weak volume

**Critical Red Flags**:
1. BB Width 57.69% — EXTREME volatility, Rule 10 violation
2. Volume Ratio 0.083x — SEVERELY WEAK, no participation
3. 1D MACD still positive — momentum divergence
4. R:R ~1.45:1 marginal

**Lessons Applied**:
- Previous losses with 5x leverage + low consensus
- Need higher conviction threshold

**Contrarian Check**: Nếu SHORT sai → price bounce từ support, volume sẽ spike. Với volume 0.08x, move không có follow-through.

**Decision**: SKIP — Rule 10 violation trumps all other factors.`,
        projection: {
            scenario: 'SIDEWAYS',
            reasoning: 'Volume cực thấp 0.08x = không có áp lực bán. BB Width 57% = volatility cao, giá dao động rộng nhưng không có direction. Market chờ đợi catalyst.',
            confidence: 0.55,
            invalidation_level: null,
            timeframe_candles: 4
        },
        riskRewardRatio: 1.45,
        setupQuality: 2,
        invalidationDistance: null
    };

    const voteResult = await memoryTools.getTools()[0].execute({ 
        agentName: 'lead_analyst', 
        data: voteData 
    });
    console.log('✅ Vote stored:', voteResult);

    const discordResult = await discordTools.getTools()[0].execute({
        channel: 'signals',
        priority: 'NORMAL',
        title: '🚫 STOUSDT 4H — SKIP (Rule 10 Violation)',
        content: `**Lead Analyst Vote: SKIP [LOW confidence]**

⛔ **VIOLATION Rule 10**: BB Width 57.69% >> 0.15 = **NO TRADE**

📊 **Key Data**:
• Market Regime: BEAR (all TFs aligned)
• 1D RSI: 73.29 (OVERBOUGHT) — supports SHORT thesis
• ADX 4H: 58.49 — strong trend
• MACD 4H: bearish cross
• Volume Ratio: **0.083x** — EXTREMELY WEAK

🚨 **Red Flags**:
1. BB Width 57.69% = Rule 10 violation
2. Volume 0.083x = no participation
3. 1D MACD still positive = momentum divergence
4. R:R marginal (~1.45:1)

📈 **Setup Quality**: 2/10

🔮 **Projection**: SIDEWAYS — Volatility cao nhưng không có direction do volume yếu.

⚠️ **Action**: Chờ BB Width giảm dưới 15% và volume confirm trước khi vào lệnh.`,
        agentName: 'Lead Analyst',
        symbol: symbol
    });
    console.log('✅ Discord sent:', discordResult);
}

main().catch(console.error);