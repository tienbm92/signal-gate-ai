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

    const sessionId = `stousdt_4h_${Date.now()}`;
    const symbol = 'STOUSDT';

    const voteData = {
        sessionId,
        vote: 'SHORT',
        confidence: 'MEDIUM',
        agentRole: 'lead_analyst',
        analysis: 'TIMEFRAME CONFLICT phát hiện: 1D BEARISH + EMA50<EMA200 nhưng 4H EMA50>EMA200. RSI 1D = 77.67 (EXTREME OVERBOUGHT) → tín hiệu reversal mạnh. Volume 4H = 0.10x (yếu, không confirm). ADX = 57.9 trend mạnh. Market Regime = BEAR.',
        projection: {
            scenario: 'BEARISH',
            reasoning: 'RSI 1D 77.67 + 1D BEARISH trend → khả năng reversal cao trong 4-8 nến tới. Invalidation: break above 0.155.',
            confidence: 0.65,
            invalidation_level: 0.155,
            timeframe_candles: 4
        },
        keyFactors: [
            '1D RSI 77.67 = EXTREME overbought',
            'TF conflict: 1D bearish vs 4H bullish structure',
            'Volume 4H yếu (0.10x) = không confirm',
            'ADX cao = trend mạnh'
        ],
        concerns: [
            'Volume không confirm direction',
            '4H EMA50 > EMA200 (bullish structure conflict)',
            'RSI có thể tiếp tục cao hơn trước reversal'
        ]
    };

    const voteResult = await memoryTools.getTools()[0].execute({ 
        agentName: 'lead_analyst', 
        data: voteData 
    });
    console.log('Vote stored:', voteResult);

    const discordResult = await discordTools.getTools()[0].execute({
        channel: 'signals',
        priority: 'NORMAL',
        title: '⚠️ STOUSDT — SHORT (MEDIUM) — TF Conflict + Volume WEAK',
        content: `**Lead Analyst Analysis (STOUSDT 4H)**

🎯 **Vote: SHORT [MEDIUM confidence]**

📊 **Key Findings:**
- **RSI 1D = 77.67** — EXTREME overbought → reversal signal
- **1D trend = BEARISH** — EMA50 < EMA200
- **ADX = 57.9** — strong trend (bearish direction per 1D)
- **Market Regime = BEAR** (100% confidence)

🚨 **Critical Issues:**
- **TF CONFLICT**: 1D bearish vs 4H bullish (EMA50>EMA200)
- **Volume 0.10x** — extremely weak, NOT confirming any direction
- **RSI 77 can extend** — overbought can get more overbought
- **4H structure bullish** — whipsaw risk if 4H wins

🎯 **Risk/Reward:**
- Entry: ~0.1475 (limit order preferred)
- SL: 0.155 (above recent high)
- TP: 0.136-0.138
- R:R: 2.1:1

📈 **Setup Quality:** 6/10 — B setup with concerns

🔮 **Projection:** BEARISH (65% confidence)
Invalidation: Break above 0.155

**Recommendation:** Use LIMIT order. Wait for volume confirmation if possible.`,
        agentName: 'Lead Analyst',
        symbol: symbol
    });
    console.log('Discord sent:', discordResult);
}

main().catch(console.error);