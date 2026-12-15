import { ProviderFactory } from '../backend/src/core/providers';
import { AgentRouter } from '../backend/src/core/agentRouter';
import { DiscussionChannel } from '../backend/src/discussion/channel';
import { InterAgentTools } from '../backend/src/tools/interAgentTools';
import { DiscordWebhook } from '../backend/src/observation/discordWebhook';
import { loadAllConfigs } from '../backend/src/config/loader';
import { loadSecrets } from '../backend/src/config/secrets';
import * as path from 'path';

async function main() {
    const BACKEND_ROOT = path.resolve(__dirname, 'backend');
    const PROJECT_ROOT = __dirname;

    loadAllConfigs(path.join(BACKEND_ROOT, 'config'));
    loadSecrets();

    const factory = new ProviderFactory(PROJECT_ROOT);
    const router = new AgentRouter(factory);
    const discussionChannel = new DiscussionChannel(BACKEND_ROOT);
    const sessionId = `gate-BTCUSDT-${Date.now()}`;

    const secrets = getSecrets();
    const discordWebhook = secrets.discord?.enabled
        ? new DiscordWebhook(secrets.discord?.webhooks || {})
        : undefined;

    const interAgentTools = new InterAgentTools({
        router,
        availableTools: [],
        discussionChannel,
        sessionId,
        discordWebhook,
        symbol: 'BTCUSDT'
    });

    const marketBrief = {
        symbol: 'BTCUSDT',
        timeframe: '4h',
        price: 68090.7,
        score: 3,
        triggersMatched: ['bollinger_squeeze', 'ema_proximity'],
        triggersCount: 2,
        indicators: {
            rsi: 53.09,
            adx: 17.51,
            volumeRatio: 0.657,
            macdHistogram: 218.16,
            ema50: 68077.43,
            ema200: 68765.39,
            bbWidth: 4.91,
            stochastic: { k: 64.26, d: 77.85 }
        },
        multiTf: {
            '1h': { trend: 'BEARISH', rsi: 48.52, adx: 26.03 },
            '4h': { trend: 'SIDEWAYS', rsi: 53.09, adx: 17.51 },
            '1d': { trend: 'BULLISH', rsi: 46.87, adx: 15.42 }
        },
        marketContext: {
            fundingRate: 0.00000169,
            orderbookImbalance: 0.6338,
            btcCorrelation: 0
        },
        keyFactors: [
            'BB squeeze forming - breakout imminent',
            'MACD histogram strong positive (+218)',
            'Orderbook imbalance bullish (0.63)',
            'Price near EMA50 (proximity)'
        ],
        concerns: [
            'Volume ratio low (0.66x) - below average',
            'ADX weak (17.51) - no clear trend',
            'RSI neutral (53) - not oversold/overbought',
            'Multi-TF divergence: 1h bearish vs 1d bullish'
        ]
    };

    console.log('=== INVITING SPECIALISTS ===');
    console.log('Session:', sessionId);
    console.log('Symbol: BTCUSDT');
    console.log('Score: 3/10');
    console.log('Bias: NEUTRAL');
    console.log('');

    const result = await interAgentTools.getTools()[0].execute({
        topic: 'BB Squeeze - Breakout imminent nhưng chưa rõ hướng, volume thấp, cần đánh giá thêm',
        specialist_ids: ['trend', 'momentum', 'volume-oi'],
        market_brief: marketBrief
    });

    console.log('=== RESULT ===');
    console.log(result);

    const messages = await discussionChannel.readSession(sessionId);
    console.log('\n=== DISCUSSION HISTORY ===');
    for (const msg of messages) {
        console.log(`[${msg.agentName}] ${msg.vote} (${msg.confidence}): ${msg.content.substring(0, 100)}...`);
    }

    process.exit(0);
}

function getSecrets(): any {
    const secretsPath = path.join(process.cwd(), 'config', 'secrets.yaml');
    try {
        const fs = require('fs');
        const yaml = require('yaml');
        const content = fs.readFileSync(secretsPath, 'utf8');
        return yaml.parse(content);
    } catch {
        return {};
    }
}

main().catch(err => {
    console.error('Error:', err);
    process.exit(1);
});