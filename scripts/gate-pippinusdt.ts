#!/usr/bin/env ts-node
/**
 * Gate Analysis Script for PIPPINUSDT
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
  symbol: 'PIPPINUSDT',
  timestamp: '2026-03-29 18:11:48',
  timeframe: '4h',
  triggersMatched: ['rsi_extreme', 'adx_trend'],
  triggersCount: 2,
  indicators: {
    rsi: 39.33,
    ema50: 0.08019560675892308,
    ema200: 0.26148569553937107,
    macd: {
      line: -0.005203444631900166,
      signal: -0.006741695819473042,
      histogram: 0.0015382511875728765
    },
    adx: 38.3040477945498,
    volumeRatio: 0.22340966205424853,
    bbWidth: 13.363197627071402,
    bbUpper: 0.057635267167007134,
    bbLower: 0.05041573283299362,
    bbMiddle: 0.05402550000000038,
    stochastic: {
      k: 40.202702702702695,
      d: 51.689189189189165
    }
  },
  marketContext: {
    fundingRate: 0.00009109,
    openInterestChange1h: 0,
    btcCorrelation4h: 0,
    orderbookImbalance: -0.04265402843601896
  },
  openPositions: [],
  multiTf: [
    {
      timeframe: '1h',
      rsi: 42.79,
      ema50: 0.05395414897584291,
      ema200: 0.05227,
      macdHistogram: -0.0001934425332885782,
      adx: 13.042056535409602,
      volumeRatio: 0.08211172086648977,
      bbWidth: 8.237401159842916,
      trend: 'BULLISH'
    },
    {
      timeframe: '1d',
      rsi: 26.18,
      ema50: 0.2854291134373792,
      ema200: 0.05228,
      macdHistogram: -0.0008039248062561427,
      adx: 34.09984692675112,
      volumeRatio: 0.8351044693208127,
      bbWidth: 306.93950362556785,
      trend: 'BULLISH'
    }
  ],
  recentCandles: [
    {
      time: '00:00',
      open: 0.05594,
      high: 0.0572,
      low: 0.04926,
      close: 0.05242,
      volume: 769064745,
      change: -6.292456203074714
    },
    {
      time: '04:00',
      open: 0.05242,
      high: 0.05499,
      low: 0.05175,
      close: 0.05345,
      volume: 461072095,
      change: 1.964898893552072
    },
    {
      time: '08:00',
      open: 0.05346,
      high: 0.05574,
      low: 0.05321,
      close: 0.05544,
      volume: 152245102,
      change: 3.703703703703708
    },
    {
      time: '12:00',
      open: 0.05544,
      high: 0.05573,
      low: 0.05186,
      close: 0.05314,
      volume: 249357318,
      change: -4.148629148629154
    },
    {
      time: '16:00',
      open: 0.05315,
      high: 0.054,
      low: 0.052,
      close: 0.05225,
      volume: 126700305,
      change: -1.693320790216378
    }
  ],
  suggestedDirection: 'LONG',
  marketRegime: {
    regime: 'BULL',
    confidence: 1,
    reasoning: '2/2 TFs bullish | BTC NEUTRAL | Funding 0.01% (neutral)',
    btcTrend: 'NEUTRAL',
    fundingBias: 'NEUTRAL'
  }
};

async function main() {
  console.log('🚦 [Gate] Starting PIPPINUSDT analysis...');
  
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
  
  const sessionId = `gate-pippinusdt-${Date.now()}`;
  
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
  
  console.log('\n📋 [Gate] Score: 5/10 | Bias: LONG');
  console.log('✅ 2 triggers: RSI extreme + ADX trend');
  console.log('✅ 1D RSI 26.18 — oversold mạnh');
  console.log('✅ ADX 38.30 (>30) — trend strength cao');
  console.log('✅ Multi-TF: 1h & 1d đều BULLISH');
  console.log('⚠️ Volume ratio 0.22 — rất thấp');
  console.log('⚠️ 4h RSI 39.33 — chưa extreme');
  console.log('⚠️ Orderbook imbalance -0.04 — slight sell pressure\n');
  
  console.log('🔄 [Gate] Inviting specialists: trend, momentum, volume-oi, orderbook...');
  
  const inviteResult = await inviteTool.execute({
    topic: 'PIPPINUSDT 4h - RSI oversold daily + ADX trend strength cao, volume thấp cần đánh giá',
    specialist_ids: ['trend', 'momentum', 'volume-oi', 'orderbook'],
    market_brief: {
      symbol: SIGNAL_DATA.symbol,
      timeframe: SIGNAL_DATA.timeframe,
      price: 0.05225,
      triggersMatched: SIGNAL_DATA.triggersMatched,
      triggersCount: SIGNAL_DATA.triggersCount,
      rsi: SIGNAL_DATA.indicators.rsi,
      rsi1d: SIGNAL_DATA.multiTf[1].rsi,
      adx: SIGNAL_DATA.indicators.adx,
      volumeRatio: SIGNAL_DATA.indicators.volumeRatio,
      fundingRate: SIGNAL_DATA.marketContext.fundingRate,
      orderbookImbalance: SIGNAL_DATA.marketContext.orderbookImbalance,
      gateScore: 5,
      gateBias: 'LONG',
      multiTf: SIGNAL_DATA.multiTf,
      marketRegime: SIGNAL_DATA.marketRegime,
      keyFactors: [
        '1D RSI 26.18 — oversold mạnh',
        'ADX 38.30 — trend strength cao',
        'Multi-TF alignment: 1h & 1d BULLISH',
        'MACD histogram positive — bullish momentum'
      ],
      concerns: [
        'Volume rất thấp (0.22x) — không có participation',
        '4h RSI 39.33 chưa extreme',
        'Orderbook imbalance -0.04 slight sell pressure'
      ]
    }
  });
  
  console.log('✅ [Gate] Invite result:', inviteResult);
  
  console.log('\n📢 [Gate] Sending Discord notification...');
  
  const discordTools = new DiscordTools(discordWebhook, SIGNAL_DATA.symbol);
  const discordResult = await discordTools.getTools()[0].execute({
    channel: 'discussion',
    priority: 'NORMAL',
    title: '[🚦 Gate] PIPPINUSDT — Score 5/10 — Moderate LONG setup',
    content: `Score: 5/10 | Bias: LONG

✅ **Điểm tích cực:**
• 1D RSI = 26.18 (oversold mạnh)
• ADX 38.30 (trend strength cao)
• Multi-TF: 1h & 1d đều BULLISH
• MACD histogram positive — bullish momentum
• 2 triggers matched: RSI extreme + ADX trend

⚠️ **Điểm lo ngại:**
• Volume rất thấp (0.22x average) — không có participation thật sự
• 4h RSI 39.33 chưa extreme
• Orderbook imbalance -0.04 (slight sell pressure)

📊 **Specialists được mời:** trend, momentum, volume-oi, orderbook

🎯 **Action:** Đợi team phân tích chi tiết trước khi quyết định`,
    agentName: 'Gate',
    symbol: SIGNAL_DATA.symbol
  });
  
  console.log('✅ [Gate] Discord result:', discordResult);
  
  console.log('\n✅ [Gate] PIPPINUSDT analysis complete!');
}

main().catch(console.error);