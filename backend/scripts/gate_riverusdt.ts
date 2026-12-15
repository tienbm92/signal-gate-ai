import { MemoryTools } from '../src/tools/memoryTools';
import { DiscordTools } from '../src/tools/discordTools';
import { InterAgentTools } from '../src/tools/interAgentTools';
import { AppDatabase } from '../src/db/database';
import { initDb } from '../src/db/initDb';
import { loadAllConfigs } from '../src/config/loader';
import { loadSecrets } from '../src/config/secrets';
import { DiscordWebhook } from '../src/observation/discordWebhook';
import { DiscussionChannel } from '../src/discussion/channel';
import { AgentRouter } from '../src/core/agentRouter';
import { ProviderFactory } from '../src/core/providers';
import { FileTools } from '../src/tools/fileTools';
import { MarketTools } from '../src/tools/marketTools';
import { TradingTools } from '../src/tools/tradingTools';
import * as path from 'path';

const SIGNAL_DATA = {
  symbol: 'RIVERUSDT',
  timestamp: '2026-03-29 09:06:48',
  timeframe: '4h',
  triggersMatched: ['rsi_extreme', 'adx_trend'],
  triggersCount: 2,
  indicators: {
    rsi: 32.66,
    ema50: 18.649705717719783,
    ema200: 18.308897175403743,
    adx: 24.839089651745137,
    volumeRatio: 0.24223917174832135,
    bbWidth: 53.879796379189884,
    stochastic: { k: 26.723720329404188, d: 26.680660961300408 }
  },
  marketContext: {
    fundingRate: -0.00050416,
    openInterestChange1h: 0,
    btcCorrelation4h: 0,
    orderbookImbalance: -0.0660394427356614
  },
  openPositions: [],
  multiTf: [
    { timeframe: '1h', rsi: 45.28, trend: 'BULLISH', adx: 16.100401402842067 },
    { timeframe: '1d', rsi: 41.6, trend: 'BULLISH', adx: 18.29924066027245 }
  ],
  price: 13.807
};

async function main() {
  await initDb();
  
  const PROJECT_ROOT = path.resolve(__dirname, '../../');
  const config = loadAllConfigs(path.join(PROJECT_ROOT, 'config'));
  loadSecrets();

  const memoryTools = new MemoryTools();
  const discordWebhook = new DiscordWebhook(config.discord);
  const discordTools = new DiscordTools(discordWebhook, SIGNAL_DATA.symbol);
  const discussionChannel = new DiscussionChannel(PROJECT_ROOT);
  const router = new AgentRouter(new ProviderFactory(PROJECT_ROOT));
  
  const sessionId = `riverusdt_4h_${Date.now()}`;
  const symbol = SIGNAL_DATA.symbol;

  console.log('🚦 [Gate] Starting analysis for RIVERUSDT...');
  console.log('\n📋 [Gate] Score: 3/10 | Bias: NEUTRAL');
  console.log('✅ RSI 32.66 oversold — tiềm năng reversal');
  console.log('✅ ADX 24.84 moderate trend');
  console.log('✅ Stochastic 26.7 oversold');
  console.log('❌ Volume ratio 0.24x — WEAK');
  console.log('❌ BB Width 53.88 — VI PHẠM rule #10');
  console.log('⚠️ Price dưới EMA50/200 — bearish\n');

  // 1. Store Gate vote
  const voteData = {
    sessionId,
    vote: 'SKIP',
    confidence: 'LOW',
    agentRole: 'gate',
    analysis: `Score: 3/10 - Oversold setup với volume yếu. RSI 32.66 oversold tiềm năng reversal. ADX 24.84 moderate trend. Stochastic 26.7 oversold. Multi-TF bullish alignment. BUT: Volume ratio 0.24x KHÔNG ĐỦ để confirm reversal. BB Width 53.88 VI PHẠM Rule #10. Price dưới EMA50/200 structure bearish. RIVERUSDT đã thua -3.64% trước đó.`,
    projection: {
      scenario: 'NEUTRAL',
      reasoning: 'Oversold conditions present nhưng volume quá yếu để confirm reversal. BB width cao = volatility bất thường theo Rule #10.',
      confidence: 0.3,
      invalidation_level: 13.272,
      timeframe_candles: 4
    },
    gateScore: 3,
    triggersMatched: SIGNAL_DATA.triggersMatched
  };

  const voteResult = await memoryTools.getTools()[0].execute({ 
    agentName: 'gate', 
    data: voteData 
  });
  console.log('✅ Vote stored:', voteResult);

  // 2. Invite Specialists
  const allTools = [
    ...new FileTools().getTools(),
    ...new MarketTools().getTools(),
    ...new MemoryTools().getTools(),
    ...new TradingTools().getTools(),
    ...new DiscordTools(discordWebhook, symbol).getTools()
  ];

  const interAgentTools = new InterAgentTools({
    router,
    availableTools: allTools,
    discussionChannel,
    sessionId,
    discordWebhook,
    symbol
  });

  const specialistTools = interAgentTools.getTools();
  const inviteTool = specialistTools.find(t => t.name === 'invite_specialists');

  if (inviteTool) {
    console.log('🔄 [Gate] Inviting specialists: trend, momentum, volume-oi...');
    
    const inviteResult = await inviteTool.execute({
      topic: 'RIVERUSDT 4h - RSI oversold setup với volume yếu, cần đánh giá reversal potential',
      specialist_ids: ['trend', 'momentum', 'volume-oi'],
      market_brief: {
        symbol: SIGNAL_DATA.symbol,
        timeframe: SIGNAL_DATA.timeframe,
        price: SIGNAL_DATA.price,
        triggersMatched: SIGNAL_DATA.triggersMatched,
        triggersCount: SIGNAL_DATA.triggersCount,
        rsi: SIGNAL_DATA.indicators.rsi,
        adx: SIGNAL_DATA.indicators.adx,
        volumeRatio: SIGNAL_DATA.indicators.volumeRatio,
        bbWidth: SIGNAL_DATA.indicators.bbWidth,
        stochastic: SIGNAL_DATA.indicators.stochastic,
        fundingRate: SIGNAL_DATA.marketContext.fundingRate,
        orderbookImbalance: SIGNAL_DATA.marketContext.orderbookImbalance,
        multiTf: SIGNAL_DATA.multiTf,
        gateScore: 3,
        gateBias: 'NEUTRAL',
        keyFactors: [
          'RSI 32.66 oversold - tiềm năng reversal',
          'ADX 24.84 moderate trend strength',
          'Stochastic 26.7 oversold',
          'Multi-TF bullish alignment (1h + 1d)'
        ],
        concerns: [
          'Volume ratio 0.24x - KHÔNG ĐỦ để confirm reversal',
          'BB Width 53.88 > 15 - VI PHẠM Rule #10',
          'Price dưới EMA50/200 - structure bearish',
          'Funding rate neutral -0.05%',
          'Orderbook slight sell pressure -0.066',
          'Previous loss on RIVERUSDT -3.64%'
        ]
      }
    });
    console.log('✅ [Gate] Invite result:', inviteResult);
  }

  // 3. Send Discord message
  const discordResult = await discordTools.getTools()[0].execute({
    channel: 'discussion',
    priority: 'NORMAL',
    title: '🚦 Gate Analysis RIVERUSDT — Score 3/10 — Oversold nhưng Volume Yếu',
    content: `**Score:** 3/10 | **Bias:** NEUTRAL

✅ **Điểm tích cực:**
- RSI 32.66 oversold - tiềm năng reversal
- ADX 24.84 moderate trend strength
- Stochastic 26.7 oversold
- Multi-TF bullish alignment (1h + 1d)

❌ **Điểm yếu:**
- **Volume ratio 0.24x** - KHÔNG ĐỦ để confirm reversal
- **BB Width 53.88 > 0.15** - Vi phạm Rule #10 (volatility cao)
- Price dưới EMA50/200 - structure bearish
- Funding rate neutral, orderbook slight sell pressure

⚠️ **Learning:** RIVERUSDT đã thua -3.64% trước đó

📊 **Specialists được mời:** trend, momentum, volume-oi

#RIVERUSDT #Gate #Score3`,
    agentName: 'Gate',
    symbol: symbol
  });
  console.log('✅ Discord sent:', discordResult);

  console.log('\n✅ [Gate] Analysis complete!');
}

main().catch(console.error);