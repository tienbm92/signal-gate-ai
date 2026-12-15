#!/usr/bin/env ts-node
/**
 * Gate Analysis Script — ONUSDT Signal 2026-03-31
 * Score: 4/10 | Bias: NEUTRAL/SKIP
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
  symbol: 'ONUSDT',
  timestamp: '2026-03-30 18:36:21',
  timeframe: '4h',
  triggersMatched: ['adx_trend', 'ema_proximity'],
  triggersCount: 2,
  indicators: {
    rsi: 41.5,
    ema50: 0.11448733907373923,
    ema200: 0.09954233239030517,
    macd: {
      line: -0.005143918612670939,
      signal: -0.0026103692800921864,
      histogram: -0.0025335493325787527
    },
    adx: 29.5314120538245,
    volumeRatio: 0.22984383771835418,
    bbWidth: 103.96854271780991,
    bbUpper: 0.193290556628828,
    bbLower: 0.06106544337117181,
    bbMiddle: 0.1271779999999999,
    stochastic: {
      k: 21.882300589609514,
      d: 28.505210071568925
    }
  },
  marketContext: {
    fundingRate: 0.00035437,
    openInterestChange1h: 0,
    btcCorrelation4h: 0,
    orderbookImbalance: 0.1491453893226419
  },
  openPositions: [],
  multiTf: [
    {
      timeframe: '1h',
      rsi: 38.94,
      ema50: 0.11147844818211405,
      ema200: 0.09994,
      macdHistogram: -0.0010624368336723037,
      adx: 15.524341681140458,
      volumeRatio: 0.2810446241821859,
      bbWidth: 17.876809591621978,
      trend: 'BULLISH'
    },
    {
      timeframe: '1d',
      rsi: 49.79,
      ema50: 0.09682907669536375,
      ema200: 0.09995,
      macdHistogram: -0.0000030104251592692408,
      adx: 40.72330334120343,
      volumeRatio: 1.7369929975813234,
      bbWidth: 73.37766499125763,
      trend: 'BEARISH'
    }
  ],
  recentCandles: [
    { time: '00:00', open: 0.1049, high: 0.11558, low: 0.09837, close: 0.11276, volume: 135651223, change: 7.492850333651102 },
    { time: '04:00', open: 0.11271, high: 0.12242, low: 0.10717, close: 0.11289, volume: 212210632, change: 0.15970188980569566 },
    { time: '08:00', open: 0.1129, high: 0.11448, low: 0.10862, close: 0.11255, volume: 62355256, change: -0.3100088573959283 },
    { time: '12:00', open: 0.11259, high: 0.1141, low: 0.10417, close: 0.10487, volume: 60687346, change: -6.85673683275601 },
    { time: '16:00', open: 0.10488, high: 0.10506, low: 0.09617, close: 0.09978, volume: 66091251, change: -4.862700228832959 }
  ],
  suggestedDirection: null,
  marketRegime: {
    regime: 'SIDEWAYS',
    confidence: 0.5,
    reasoning: '0/2 TFs neutral/sideways | BTC NEUTRAL | Funding 0.04% (neutral)',
    btcTrend: 'NEUTRAL',
    fundingBias: 'NEUTRAL'
  }
};

async function main() {
  console.log('🚦 [Gate] Starting ONUSDT analysis...');
  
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
  
  const sessionId = `gate-onusdt-${Date.now()}`;
  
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
  console.log('✅ Stochastic oversold (K=21.88) — potential bounce');
  console.log('✅ 1D ADX mạnh (40.72) — trend rõ ràng');
  console.log('✅ 1D volume spike (1.74x) — có participation');
  console.log('⚠️ 4H volume RẤT THẤP (0.23x) — không có participation thật');
  console.log('⚠️ Multi-TF MÂU THUẪN: 1h bullish vs 1d bearish');
  console.log('⚠️ RSI trung tính (41.5) — không extreme\n');
  
  console.log('🔄 [Gate] Inviting specialists: trend, momentum, volume-oi...');
  
  const inviteResult = await inviteTool.execute({
    topic: 'ONUSDT 4h - ADX trend + EMA proximity setup, stochastic oversold, volume weakness concern',
    specialist_ids: ['trend', 'momentum', 'volume-oi'],
    market_brief: {
      symbol: SIGNAL_DATA.symbol,
      timeframe: SIGNAL_DATA.timeframe,
      price: 0.09978,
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
      gateScore: 4,
      gateBias: 'NEUTRAL',
      keyFactors: [
        'Stochastic oversold (K=21.88) — potential bounce',
        '1D ADX strong (40.72) — clear trend',
        '1D volume spike (1.74x) — real participation',
        '2 triggers matched: adx_trend + ema_proximity',
        'Price gần EMA50 — setup tiềm năng'
      ],
      concerns: [
        '4H volume RẤT THẤP (0.23x) — không có participation thật',
        'Multi-TF conflict: 1h bullish vs 1d bearish',
        'RSI trung tính (41.5) — không extreme',
        'BB Width rất rộng (104%) = volatile cao',
        'Funding rate neutral — không có squeeze signal'
      ]
    }
  });
  
  console.log('✅ [Gate] Invite result:', JSON.stringify(inviteResult, null, 2));
  
  console.log('\n📢 [Gate] Sending Discord notification...');
  
  const discordTools = new DiscordTools(discordWebhook, SIGNAL_DATA.symbol);
  const discordResult = await discordTools.getTools()[0].execute({
    channel: 'discussion',
    priority: 'NORMAL',
    title: '[🚦 Gate] ONUSDT — Score 4/10 — Mixed signals, TF conflict',
    content: `**Score: 4/10 | Bias: NEUTRAL/SKIP**

✅ **Điểm tích cực:**
• Stochastic oversold (K=21.88) — potential bounce
• 1D ADX mạnh (40.72) — trend rõ ràng
• 1D volume spike (1.74x) — có participation
• 2 triggers matched: adx_trend + ema_proximity

⚠️ **Điểm yếu:**
• 4H volume RẤT THẤP (0.23x) — không có participation thật
• Multi-TF conflict: 1h bullish vs 1d bearish
• RSI trung tính (41.5) — không extreme
• BB Width rất rộng (104%) = volatile cao

📊 **Specialists được mời:** trend, momentum, volume-oi
🔍 **Action:** Chờ specialists đánh giá thêm về hướng trend`
  });
  
  console.log('✅ [Gate] Discord result:', discordResult);
  
  console.log('\n🏁 [Gate] Analysis complete.');
}

main().catch(console.error);