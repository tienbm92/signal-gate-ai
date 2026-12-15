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
        analysis: `⚠️ BB Width EXTREME (62%) — VIOLATES Rule 10 (NO TRADE khi BBW > 0.15). Volume weak 0.52x = insufficient momentum. MTF CONFLICT: 4H EMA bullish (EMA50 > EMA200) vs 1H+1D bearish trend. Setup Quality: 3/10. Red flags: ① BB Width 62% extreme volatility ② Volume 0.52x weak ③ MTF alignment failed ④ Orderbook +0.083 bid bias counter SHORT. Historical lesson: leverage 5x quá cao + consensus thấp = losses. R:R undefined due to conflict.`,
        projection: {
            scenario: 'SIDEWAYS',
            reasoning: 'Volume yếu 0.52x + orderbook balance neutral = không có lực đẩy rõ ràng. BB Width 62% = extreme volatility, giá dao động rộng nhưng không có direction clear.',
            confidence: 0.6,
            invalidation_level: null,
            timeframe_candles: 4
        }
    };

    const voteResult = await memoryTools.getTools()[0].execute({ 
        agentName: 'lead_analyst', 
        data: voteData 
    });
    console.log('Vote stored:', voteResult);

    const discordResult = await discordTools.getTools()[0].execute({
        channel: 'discussion',
        priority: 'NORMAL',
        title: '🚫 STOUSDT — SKIP (Rule 10 Violation: BB Width 62%)',
        content: `**Lead Analyst Analysis (STOUSDT 4H)**

🎯 **Vote: SKIP [LOW confidence]**

📊 **Key Data:**
- BB Width: **62%** — EXTREME volatility (Rule 10: NO TRADE when > 0.15)
- Volume Ratio: 0.52x — weak momentum
- RSI 4H: 61.5 (neutral), RSI 1D: 71.09 (overbought)
- ADX: 59.4 — strong trend but direction unclear

🚨 **Critical Red Flags:**
1. **Rule 10 Violation**: BB Width 62% >> 0.15 threshold
2. **MTF Conflict**: 4H EMA bullish vs 1H+1D bearish
3. **Volume Weak**: 0.52x = insufficient conviction
4. **Orderbook Counter**: +8.3% bid bias (opposite SHORT)

**Setup Quality: 3/10** — SKIP recommended.

**Projection:** SIDEWAYS — no clear direction force.`,
        agentName: 'Lead Analyst',
        symbol: symbol
    });
    console.log('Discord sent:', discordResult);
}

main().catch(console.error);