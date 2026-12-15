#!/usr/bin/env ts-node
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
  type: 'NEW_SIGNAL',
  symbol: 'BTCUSDT',
  timestamp: '2026-03-29 04:38:02',
  timeframe: '4h',
  triggersMatched: ['macd_cross', 'adx_trend'],
  triggersCount: 2,
  indicators: {
    rsi: 40.13,
    ema50: 68755.24796803051,
    ema200: 69279.11741148488,
    macd: {
      line: -865.1744501793873,
      signal: -893.1753280876125,
      histogram: 28.000877908225107
    },
    adx: 30.530243023706102,
    volumeRatio: 0.07449486602588748,
    bbWidth: 8.546352744102585,
    bbUpper: 70474.13676037925,
    bbLower: 64697.99323962079,
    bbMiddle: 67586.06500000002,
    stochastic: {
      k: 35.08251640717266,
      d: 30.257987615517038
    }
  },
  marketContext: {
    fundingRate: -0.00002796,
    openInterestChange1h: 0,
    btcCorrelation4h: 0,
    orderbookImbalance: 0.8584547704151775
  },
  openPositions: [],
  multiTf: [
    {
      timeframe: '1h',
      rsi: 52.33,
      ema50: 67101.06330695585,
      ema200: 66778.6,
      macdHistogram: 33.5110461879454,
      adx: 20.54296945046532,
      volumeRatio: 0.466068256359167,
      bbWidth: 1.4504582532731707,
      trend: 'BULLISH'
    },
    {
      timeframe: '1d',
      rsi: 42.27,
      ema50: 71582.5643320812,
      ema200: 66778.6,
      macdHistogram: -474.0214075485569,
      adx: 16.53961621434657,
      volumeRatio: 0.09294254110548054,
      bbWidth: 12.550863355657176,
      trend: 'BULLISH'
    }
  ],
  recentCandles: [
    {
      time: '12:00',
      open: 66288.4,
      high: 67284,
      low: 66191.7,
      close: 66982.3,
      volume: 31909.105,
      change: 1.04678948352956
    },
    {
      time: '16:00',
      open: 66982.4,
      high: 67065,
      low: 66644,
      close: 66873,
      volume: 11262.952,
      change: -0.16332648576341574
    },
    {
      time: '20:00',
      open: 66873,
      high: 66978,
      low: 66233.6,
      close: 66334.8,
      volume: 12697.695,
      change: -0.8048091157866359
    },
    {
      time: '00:00',
      open: 66334.8,
      high: 67100,
      low: 66235.6,
      close: 66875.7,
      volume: 15037.104,
      change: 0.8154091065323091
    },
    {
      time: '04:00',
      open: 66875.7,
      high: 66907.5,
      low: 66737.1,
      close: 66778.6,
      volume: 1881.43,
      change: -0.14519474188680084
    }
  ]
};

async function main() {
  console.log('🚦 [Gate] Starting BTCUSDT analysis...');
  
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
  
  const sessionId = `gate-${Date.now()}`;
  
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
  
  console.log('\n📋 [Gate] Score: 3/10 | Bias: NEUTRAL → nhẹ LONG');
  console.log('✅ ADX 30.53 (>30) — trend mạnh');
  console.log('✅ MACD cross bullish (histogram +28)');
  console.log('✅ Multi-TF alignment: 1h + 1d BULLISH');
  console.log('✅ Orderbook imbalance 0.86 — áp lực mua cao');
  console.log('❌ Volume ratio 0.074 — RẤT THẤP, không confirm');
  console.log('❌ RSI 40.13 — neutral zone');
  console.log('❌ Price < EMA200 — vẫn dưới trend dài hạn\n');
  
  console.log('🔄 [Gate] Inviting specialists: trend, momentum, orderbook...');
  
  const inviteResult = await inviteTool.execute({
    topic: 'BTCUSDT 4h - MACD cross + ADX trend mạnh nhưng VOLUME RẤT THẤP',
    specialist_ids: ['trend', 'momentum', 'orderbook'],
    market_brief: {
      symbol: SIGNAL_DATA.symbol,
      timeframe: SIGNAL_DATA.timeframe,
      price: 66778.6,
      triggersMatched: SIGNAL_DATA.triggersMatched,
      triggersCount: SIGNAL_DATA.triggersCount,
      rsi: SIGNAL_DATA.indicators.rsi,
      adx: SIGNAL_DATA.indicators.adx,
      volumeRatio: SIGNAL_DATA.indicators.volumeRatio,
      fundingRate: SIGNAL_DATA.marketContext.fundingRate,
      gateScore: 3,
      gateBias: 'NEUTRAL',
      keyFactors: [
        'ADX 30.53 - trend mạnh (>=30)',
        'MACD cross bullish - histogram +28',
        'Multi-TF alignment: 1h + 1d đều BULLISH',
        'Orderbook imbalance 0.86 - áp lực mua cao',
        'Volume ratio 0.074 - RẤT THẤP, không confirm signal'
      ],
      concerns: [
        'Volume cực thấp (chỉ 7.4% average) - không có participation',
        'RSI 40.13 neutral - không oversold/overbought',
        'Price < EMA200 (69279) - vẫn dưới trend dài hạn',
        'MACD vẫn trong vùng âm - chỉ mới bắt đầu cross'
      ]
    }
  });
  
  console.log('✅ [Gate] Invite result:', JSON.stringify(inviteResult, null, 2));
  
  console.log('\n📢 [Gate] Sending Discord notification...');
  
  const discordTools = new DiscordTools(discordWebhook, SIGNAL_DATA.symbol);
  const discordResult = await discordTools.getTools()[0].execute({
    channel: 'discussion',
    priority: 'NORMAL',
    title: '[🚦 Gate] BTCUSDT — Score 3/10 — Low Volume Setup',
    content: `**Score:** 3/10 | **Bias:** NEUTRAL → nhẹ LONG

✅ **Điểm tích cực:**
• ADX 4h = 30.53 (>30) — trend mạnh
• MACD cross bullish (histogram +28)
• Multi-TF alignment: 1h + 1d đều BULLISH
• Orderbook imbalance 0.86 — áp lực mua cao

❌ **Điểm tiêu cực:**
• Volume ratio = 0.074 — RẤT THẤP (không confirm)
• RSI 40.13 — neutral zone, không oversold/overbought
• Price < EMA200 (69279) — vẫn dưới trend dài hạn

📊 **Specialists được mời:** trend, momentum, orderbook
⚠️ **Cần verify:** Volume participation, trend structure, entry timing`,
    agentName: 'Gate',
    symbol: SIGNAL_DATA.symbol
  });
  
  console.log('✅ [Gate] Discord result:', JSON.stringify(discordResult, null, 2));
  
  console.log('\n✅ [Gate] Analysis complete!');
  
  process.exit(0);
}

main().catch(console.error);