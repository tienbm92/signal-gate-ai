import { MemoryTools } from '../backend/src/tools/memoryTools';
import { DiscordTools } from '../backend/src/tools/discordTools';
import { AppDatabase } from '../backend/src/db/database';
import { initDb } from '../backend/src/db/initDb';
import { loadAllConfigs } from '../backend/src/config/loader';
import { loadSecrets } from '../backend/src/config/secrets';
import { DiscordWebhook } from '../backend/src/observation/discordWebhook';
import * as path from 'path';

async function main() {
    await initDb();
    
    const PROJECT_ROOT = path.resolve(__dirname, '../');
    const config = loadAllConfigs(path.join(PROJECT_ROOT, 'config'));
    loadSecrets();

    const memoryTools = new MemoryTools();
    const discordWebhook = new DiscordWebhook(config.discord);
    const discordTools = new DiscordTools(discordWebhook, 'STOUSDT');

    const sessionId = `stousdt_4h_${Date.now()}`;
    const symbol = 'STOUSDT';

    const gateData = {
        sessionId,
        agentName: 'Gate',
        agentRole: 'gate',
        data: {
            vote: 'SHORT',
            confidence: 'MEDIUM',
            score: 5,
            analysis: `Score: 5/10 | Bias: SHORT (moderate)

Điểm mạnh:
- ADX rất mạnh (59.39) — trend rõ ràng
- MACD bearish cross — histogram âm -0.0005
- Daily timeframe SHORT — RSI 70.58 overbought
- 3 triggers matched (rsi_extreme, macd_cross, adx_trend)

Điểm yếu:
- RSI 4h = 60.49 — KHÔNG thực sự extreme (trigger sai)
- Volume ratio = 0.48x — GẦN MỘT NỬA average, thiếu confirm
- Multi-TF conflict: 1h BULLISH vs 1d BEARISH
- BB Width = 62 — volatility cực cao, risky
- Funding neutral — không có squeeze pressure

Kết luận: Signal có trend mạnh nhưng thiếu volume confirm. RSI 4h không thực sự extreme. Cần specialists đánh giá thêm.`,
            projection: {
                suggestedBias: 'SHORT',
                priority: 'MEDIUM',
                keyFactors: ['ADX 59 very strong', 'MACD bearish cross', 'Daily RSI overbought 70.58', '3 triggers matched'],
                concerns: ['RSI 4h not extreme', 'Volume below average 0.48x', 'Multi-TF conflict', 'High BB width 62']
            }
        }
    };

    const voteResult = await memoryTools.getTools()[0].execute({ 
        agentName: 'Gate', 
        data: gateData 
    });
    console.log('Gate vote stored:', voteResult);

    const discordResult = await discordTools.getTools()[0].execute({
        channel: 'discussion',
        priority: 'NORMAL',
        title: '🚦 Gate Analysis STOUSDT — Score 5/10 — SHORT setup with concerns',
        content: `**Score: 5/10 | Bias: SHORT**

✅ **Điểm mạnh:**
• ADX rất mạnh (59.39) — trend rõ ràng
• MACD bearish cross — histogram âm
• Daily RSI overbought 70.58
• 3 triggers matched

⚠️ **Điểm yếu:**
• RSI 4h = 60.49 — KHÔNG thực sự extreme
• Volume ratio = 0.48x — thiếu confirm
• Multi-TF conflict: 1h BULLISH vs 1d BEARISH
• BB Width = 62 — volatility cao

📊 **Specialists được mời:** trend, momentum, volume-oi, orderbook

🎯 **Kết luận:** Cần đánh giá thêm — trend mạnh nhưng volume yếu`,
        agentName: 'Gate',
        symbol: symbol
    });
    console.log('Discord sent:', discordResult);
}

main().catch(console.error);