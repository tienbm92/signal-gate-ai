import { MemoryTools } from '../backend/src/tools/memoryTools';
import { DiscordTools } from '../backend/src/tools/discordTools';
import { initDb } from '../backend/src/db/initDb';
import { loadAllConfigs } from '../backend/src/config/loader';
import { loadSecrets } from '../backend/src/config/secrets';
import * as path from 'path';

async function main() {
    await initDb();
    
    const PROJECT_ROOT = path.resolve(__dirname, '../');
    loadAllConfigs(path.join(PROJECT_ROOT, 'backend', 'config'));
    loadSecrets();

    const memoryTools = new MemoryTools();
    const discordTools = new DiscordTools();

    const sessionId = `sirenusdt_4h_${Date.now()}`;
    const symbol = 'SIRENUSDT';

    // Vote data based on Lead Analyst analysis
    const voteData = {
        sessionId,
        vote: 'SKIP',
        confidence: 'LOW',
        agentRole: 'lead_analyst',
        analysis: 'Setup RỦI RO CAO: RSI oversold (24.82) nhưng BB Width cực rộng (232.81) = volatility bất thường. Volume ratio thấp (0.398) KHÔNG xác nhận sức mạnh. Giá dưới cả EMA50 và EMA200 trên 4H = bearish structure. Pattern pump +14% → dump -18% = WHALE MANIPULATION. R:R không đạt threshold (<1.5:1).',
        projection: {
            scenario: 'SIDEWAYS',
            reasoning: 'RSI oversold có thể bounce nhưng volatility cực cao + volume thấp = không predict được. Whale manipulation pattern. Chờ đợi thanh khoản tốt hơn.',
            confidence: 0.55,
            invalidation_level: 0.22,
            timeframe_candles: 6
        },
        keyFactors: [
            'RSI 24.82 = oversold (tín hiệu bounce tiềm năng)',
            'BB Width 232.81 = VOLATILITY CỰC CAO (red flag)',
            'Volume 0.398x = THẤP, không confirm',
            'Pattern: pump +14% → dump -18% = whale manipulation'
        ],
        concerns: [
            'BB Width quá rộng > 100 = market bất ổn định',
            'Volume thấp = fake move có thể',
            'Giá dưới EMA50/EMA200 = bearish structure',
            'R:R ratio không đạt (<1.5:1)',
            'Orderbook imbalance -0.065 = slight sell pressure'
        ],
        riskRewardRatio: 0.8,
        setupQuality: 3,
        invalidationDistance: 17.6
    };

    // Store vote in database
    const voteResult = await memoryTools.getTools()[0].execute({ 
        agentName: 'lead_analyst', 
        data: voteData 
    });
    console.log('✅ Vote stored:', voteResult);

    // Send warning message to Discord
    const discordResult = await discordTools.getTools()[0].execute({
        channel: 'signals',
        priority: 'CRITICAL',
        title: '⚠️ SIRENUSDT — SKIP (LOW) — Rủi ro cao, Whale manipulation',
        content: `**Lead Analyst Warning (SIRENUSDT 4H)**

🚫 **Vote: SKIP [LOW confidence]**

📊 **Setup Quality: 3/10 — KHÔNG ĐỦ ĐIỀU KIỆN**

✅ **Điểm mạnh (Temptation):**
• RSI 24.82 = oversold (bounce signal)
• Stochastic K=3.14 = cực kỳ oversold
• Market regime BULL (1D + 1H alignment)

❌ **RED FLAGS (Nghiêm trọng):**
• **BB Width = 232.81** — volatility CỰC CAO, vi phạm Golden Rule #10
• **Volume 0.398x** — THẤP, KHÔNG confirm move
• **Giá dưới EMA50/EMA200** — bearish structure 4H
• **Pump +14% → Dump -18%** — WHALE MANIPULATION pattern
• **R:R = 0.8:1** — KHÔNG ĐÁNG RISK

🧠 **Lead Analyst Insight:**
Setup có RSI oversold nhưng đây là BẪY. BB Width quá rộng + volume thấp = market không ổn định. Pattern pump-dump cho thấy whale đang thao túng giá. 

Chờ đợi:
1. BB Width thu hẹp < 100
2. Volume ratio > 0.7x
3. Giá test lại EMA50

**LỜI KHUYÊN: KHÔNG TRADE — BẢO VỆ VỐN LÀ ƯU TIÊN**`,
        agentName: 'Lead Analyst',
        symbol: symbol
    });
    console.log('✅ Discord sent:', discordResult);

    console.log('\n🎯 Lead Analyst Analysis Complete for SIRENUSDT');
}

main().catch(console.error);