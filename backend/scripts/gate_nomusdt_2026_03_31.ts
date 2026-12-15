#!/usr/bin/env ts-node
/**
 * Gate Analysis Script — NOMUSDT Signal 2026-03-31
 * Score: 3/10 | Bias: NEUTRAL (BBWidth cao)
 */

import { DbManager } from '../src/db/dbManager';
import { loadAllConfigs } from '../src/config/loader';
import { loadSecrets } from '../src/config/secrets';
import { DiscordWebhook } from '../src/observation/discordWebhook';
import { DiscussionChannel } from '../src/discussion/channel';
import { AgentRouter } from '../src/core/agentRouter';
import { InterAgentTools } from '../src/tools/interAgentTools';
import { FileTools } from '../src/tools/fileTools';
import { MarketTools } from '../src/tools/marketTools';
import { MemoryTools } from '../src/tools/memoryTools';
import { TradingTools } from '../src/tools/tradingTools';
import { DiscordTools } from '../src/tools/discordTools';
import { ProviderFactory } from '../src/core/providers';
import * as path from 'path';

const SIGNAL_DATA = {
  symbol: 'NOMUSDT',
  timestamp: '2026-03-31 02:58:30',
  timeframe: '4h',
  triggersMatched: ['adx_trend', 'ema_proximity'],
  triggersCount: 2,
  indicators: {
    rsi: 59.28,
    ema50: 0.002638779095500471,
    ema200: 0.0033001567413545956,
    macd: {
      line: 0.00030677419544976976,
      signal: 0.00023798309240019182,
      histogram: 0.00006879110304957794
    },
    adx: 56.412611406419025,
    volumeRatio: 0.6173989121276446,
    bbWidth: 80.71599810074015,
    bbUpper: 0.003889039437687654,
    bbLower: 0.0016525605623123462,
    bbMiddle: 0.0027708,
    stochastic: {
      k: 48.25941821649977,
      d: 53.49194889004762
    }
  },
  marketContext: {
    fundingRate: -0.00010655,
    openInterestChange1h: 0,
    btcCorrelation4h: 0,
    orderbookImbalance: 0.07073910569070191
  },
  openPositions: [],
  multiTf: [
    {
      timeframe: '1h',
      rsi: 49.97,
      ema50: 0.003038272144751904,
      ema200: 0.003261,
      macdHistogram: -0.000036547888692761065,
      adx: 35.818817540231784,
      volumeRatio: 0.4677985176579675,
      bbWidth: 10.72720773580533,
      trend: 'BEARISH'
    },
    {
      timeframe: '1d',
      rsi: 52.05,
      ema50: 0.0039106695934768105,
      ema200: 0.003261,
      macdHistogram: 0.00018279580853160037,
      adx: 27.326047371977353,
      volumeRatio: 0.5880349909919637,
      bbWidth: 72.82446464982691,
      trend: 'BULLISH'
    }
  ],
  suggestedDirection: null,
  marketRegime: {
    regime: 'SIDEWAYS',
    confidence: 0.5,
    reasoning: '0/2 TFs neutral/sideways | BTC NEUTRAL | Funding -0.01% (neutral)',
    btcTrend: 'NEUTRAL',
    fundingBias: 'NEUTRAL'
  }
};

async function main() {
  console.log('🚦 [Gate] Starting NOMUSDT analysis...');
  
  const BACKEND_ROOT = path.resolve(__dirname, '..');
  const PROJECT_ROOT = path.resolve(BACKEND_ROOT, '..');
  
  const dbManager = DbManager.getInstance();
  await dbManager.initialize();
  
  const config = loadAllConfigs(path.join(BACKEND_ROOT, 'config'));
  loadSecrets();
  
  const discordWebhook = new DiscordWebhook(config.discord);
  const discussionChannel = new DiscussionChannel(PROJECT_ROOT);
  const router = new AgentRouter(new ProviderFactory(PROJECT_ROOT));
  
  const allTools = [
    ...new FileTools().getTools(),
    ...new MarketTools().getTools(),
    ...new MemoryTools().getTools(),
    ...new TradingTools().getTools(),
    ...new DiscordTools(discordWebhook, SIGNAL_DATA.symbol).getTools()
  ];
  
  const sessionId = `gate-nomusdt-${Date.now()}`;
  
  const interAgentTools = new InterAgentTools({
    router,
    availableTools: allTools,
    discussionChannel,
    sessionId,
    discordWebhook,
    symbol: SIGNAL_DATA.symbol
  });
  
  const specialistTools = interAgentTools.getTools();
  const inviteTool = specialistTools.find(t => t.name === 'invite_specialists');
  
  if (!inviteTool) {
    throw new Error('invite_specialists tool not found');
  }
  
  console.log('\n📋 [Gate] Score: 3/10 | Bias: NEUTRAL (BBWidth cao)');
  console.log('✅ ADX 56.41 rất mạnh — trend rõ ràng');
  console.log('✅ MACD bullish — histogram dương');
  console.log('⚠️ BBWidth cực cao 80.7 — VI PHẠM RULE #10');
  console.log('⚠️ Volume ratio thấp 0.62x — thiếu participation');
  console.log('⚠️ Multi-TF mismatch: 1h BEARISH vs 1d BULLISH\n');
  
  console.log('🔄 [Gate] Inviting specialists: trend, momentum, volume-oi...');
  
  const inviteResult = await inviteTool.execute({
    topic: 'NOMUSDT 4h - ADX trend signal với BBWidth cao, cần đánh giá trend strength và volume confirmation',
    specialist_ids: ['trend', 'momentum', 'volume-oi'],
    market_brief: {
      symbol: SIGNAL_DATA.symbol,
      timeframe: SIGNAL_DATA.timeframe,
      price: 0.003258,
      direction: 'NEUTRAL',
      triggersMatched: SIGNAL_DATA.triggersMatched,
      triggersCount: SIGNAL_DATA.triggersCount,
      rsi: SIGNAL_DATA.indicators.rsi,
      rsi1h: SIGNAL_DATA.multiTf[0].rsi,
      rsi1d: SIGNAL_DATA.multiTf[1].rsi,
      adx: SIGNAL_DATA.indicators.adx,
      adx1h: SIGNAL_DATA.multiTf[0].adx,
      adx1d: SIGNAL_DATA.multiTf[1].adx,
      volumeRatio: SIGNAL_DATA.indicators.volumeRatio,
      fundingRate: SIGNAL_DATA.marketContext.fundingRate,
      ema50: SIGNAL_DATA.indicators.ema50,
      ema200: SIGNAL_DATA.indicators.ema200,
      macdHistogram: SIGNAL_DATA.indicators.macd.histogram,
      bbWidth: SIGNAL_DATA.indicators.bbWidth,
      stochastic: SIGNAL_DATA.indicators.stochastic,
      gateScore: 3,
      gateBias: 'NEUTRAL',
      keyFactors: [
        'ADX rất mạnh 56.41 — trend rõ ràng',
        'MACD bullish — histogram dương +0.0000687',
        '2 triggers matched: adx_trend + ema_proximity',
        'Orderbook slight buy pressure 7%'
      ],
      concerns: [
        'BBWidth cực cao 80.7 > 0.15 — VI PHẠM RULE #10',
        'Volume ratio thấp 0.62x — không confirm',
        'Multi-TF mismatch: 1h BEARISH vs 1d BULLISH',
        'RSI neutral 59.28 — không extreme',
        'Funding rate neutral — không có squeeze signal'
      ]
    }
  });
  
  console.log('✅ [Gate] Invite result:', inviteResult);
  
  console.log('\n📢 [Gate] Sending Discord notification...');
  
  const discordTools = new DiscordTools(discordWebhook, SIGNAL_DATA.symbol);
  const discordResult = await discordTools.getTools()[0].execute({
    channel: 'discussion',
    priority: 'NORMAL',
    title: '[🚦 Gate] NOMUSDT — Score 3/10 — ADX trend nhưng BBWidth cao',
    content: `**Score: 3/10 | Bias: NEUTRAL**

✅ **Điểm tích cực:**
• ADX rất mạnh (56.41) — trend rõ ràng
• MACD bullish — histogram dương
• 2 triggers matched: adx_trend + ema_proximity
• Orderbook slight buy pressure 7%

⚠️ **Điểm yếu:**
• **BBWidth cực cao 80.7 > 0.15 — VI PHẠM RULE #10**
• Volume ratio thấp (0.62x) — không confirm
• Multi-TF mismatch: 1h BEARISH vs 1d BULLISH
• RSI neutral 59.28 — không extreme
• Funding rate neutral — không squeeze signal

📊 **Specialists được mời:** trend, momentum, volume-oi
🎯 **Kết luận:** Signal có trend mạnh NHƯNG BBWidth cực cao = volatile bất thường. Cần đánh giá thêm.`,
    agentName: 'Gate',
    symbol: SIGNAL_DATA.symbol
  });
  
  console.log('✅ [Gate] Discord result:', discordResult);
  
  console.log('\n✅ [Gate] Analysis complete!');
}

main().catch(console.error);