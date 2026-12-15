#!/usr/bin/env ts-node
/**
 * Gate Analysis for SENTUSDT — Score 4/10
 */

import { DbManager } from '../backend/src/db/dbManager';
import { loadAllConfigs } from '../backend/src/config/loader';
import { DiscordWebhook } from '../backend/src/observation/discordWebhook';
import { DiscussionChannel } from '../backend/src/discussion/channel';
import { AgentRouter } from '../backend/src/core/agentRouter';
import { InterAgentTools } from '../backend/src/tools/interAgentTools';
import { FileTools } from '../backend/src/tools/fileTools';
import { MarketTools } from '../backend/src/tools/marketTools';
import { MemoryTools } from '../backend/src/tools/memoryTools';
import { TradingTools } from '../backend/src/tools/tradingTools';
import { DiscordTools } from '../backend/src/tools/discordTools';
import { ProviderFactory } from '../backend/src/core/providers';
import * as path from 'path';

const SIGNAL_DATA = {
  symbol: 'SENTUSDT',
  timestamp: '2026-03-29 23:51:18',
  timeframe: '4h',
  triggersMatched: ['volume_spike', 'adx_trend'],
  triggersCount: 2,
  indicators: {
    rsi: 54.25,
    ema50: 0.01852900512003464,
    ema200: 0.020767114823962943,
    adx: 45.28962536965704,
    volumeRatio: 1.9600882146750647,
    bbWidth: 27.51714266932272,
    stochastic: { k: 60.70640176600441, d: 76.65930831493746 }
  },
  marketContext: {
    fundingRate: -0.00139638,
    btcCorrelation4h: 0,
    orderbookImbalance: 0.04853548656213473
  },
  multiTf: [
    { timeframe: '1h', rsi: 55.05, trend: 'BEARISH', adx: 41.26 },
    { timeframe: '1d', rsi: 40.65, trend: 'BULLISH', adx: 13.03, volumeRatio: 9.21 }
  ],
  recentCandles: [
    { time: '04:00', change: 0.92 },
    { time: '08:00', change: 11.73 },
    { time: '12:00', change: 5.49 },
    { time: '16:00', change: -1.75 },
    { time: '20:00', change: -3.62 }
  ]
};

async function main() {
  console.log('🚦 [Gate] Starting SENTUSDT analysis...');
  
  const BACKEND_ROOT = path.resolve(__dirname, '..', 'backend');
  const PROJECT_ROOT = path.resolve(BACKEND_ROOT, '..');
  
  const dbManager = DbManager.getInstance();
  await dbManager.initialize();
  
  const config = loadAllConfigs(path.join(BACKEND_ROOT, 'config'));
  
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
  
  const sessionId = `gate-${Date.now()}-SENTUSDT`;
  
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
  
  console.log('\n📋 [Gate] Score: 4/10 | Bias: NEUTRAL/SKIP');
  console.log('✅ ADX 4h = 45.3 (trend rất mạnh)');
  console.log('✅ Volume daily 9.2x (pump thật)');
  console.log('✅ Pump +21% trong 2 nến');
  console.log('⚠️ RSI 54 — neutral, không có edge');
  console.log('⚠️ 1h BEARISH vs 1d BULLISH — timeframe conflict');
  console.log('⚠️ Daily ADX = 13 (yếu)');
  console.log('⚠️ Funding -0.14% — slight bearish bias\n');
  
  console.log('🔄 [Gate] Inviting specialists: trend, momentum, volume-oi...');
  
  const inviteResult = await inviteTool.execute({
    topic: 'SENTUSDT - Pump +21% with pullback, ADX 4h strong (45.3) but daily weak (13), timeframe conflict 1h BEARISH vs 1d BULLISH, volume spike 9.2x daily',
    specialist_ids: ['trend', 'momentum', 'volume-oi'],
    market_brief: {
      symbol: SIGNAL_DATA.symbol,
      timeframe: SIGNAL_DATA.timeframe,
      price: 0.01837,
      triggersMatched: SIGNAL_DATA.triggersMatched,
      triggersCount: SIGNAL_DATA.triggersCount,
      rsi: SIGNAL_DATA.indicators.rsi,
      adx: SIGNAL_DATA.indicators.adx,
      volumeRatio: SIGNAL_DATA.indicators.volumeRatio,
      fundingRate: SIGNAL_DATA.marketContext.fundingRate,
      gateScore: 4,
      gateBias: 'NEUTRAL',
      multiTf: SIGNAL_DATA.multiTf,
      keyFactors: [
        'ADX 4h = 45.3 (trend rất mạnh)',
        'Volume daily spike 9.2x (pump thật)',
        'Pump +21% trong 2 nến gần đây',
        'Pullback đang diễn ra (từ 0.0197 → 0.01837)'
      ],
      concerns: [
        'RSI 54 — neutral, không ở vùng extreme',
        'Timeframe conflict: 1h BEARISH vs 1d BULLISH',
        'Daily ADX = 13 (rất yếu, không trend rõ ràng)',
        'Funding -0.14% — slight bearish bias',
        'Đã pump mạnh → rủi ro đuổi theo cao'
      ]
    }
  });
  
  console.log('✅ [Gate] Invite result:', inviteResult);
  
  console.log('\n📢 [Gate] Sending Discord notification...');
  
  const discordTools = new DiscordTools(discordWebhook, SIGNAL_DATA.symbol);
  const discordResult = await discordTools.getTools()[0].execute({
    channel: 'discussion',
    priority: 'NORMAL',
    title: '[🚦 Gate] SENTUSDT — Score 4/10 — Pump with Pullback',
    content: `Score: 4/10 | Bias: NEUTRAL/SKIP

✅ **Điểm mạnh:**
• ADX 4h = 45.3 (trend rất mạnh)
• Volume daily spike 9.2x (pump thật)
• Pump +21% trong 2 nến

⚠️ **Điểm yếu:**
• RSI 54 — neutral, không có edge
• Timeframe conflict: 1h BEARISH vs 1d BULLISH
• Đã pump mạnh → rủi ro đuổi theo cao
• Daily ADX = 13 (yếu)

📊 **Specialists mời:** trend, momentum, volume-oi`,
    agentName: 'Gate',
    symbol: SIGNAL_DATA.symbol
  });
  
  console.log('✅ [Gate] Discord result:', discordResult);
  
  console.log('\n✅ [Gate] SENTUSDT analysis complete!');
}

main().catch(console.error);