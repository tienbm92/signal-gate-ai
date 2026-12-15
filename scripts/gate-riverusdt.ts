#!/usr/bin/env ts-node
/**
 * Gate Analysis Script for RIVERUSDT
 * Score: 3/10 - Oversold setup với volume yếu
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
  console.log('🚦 [Gate] Starting analysis for RIVERUSDT...');
  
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
  
  const sessionId = `gate-riverusdt-${Date.now()}`;
  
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
  
  console.log('\n📋 [Gate] Score: 3/10 | Bias: NEUTRAL');
  console.log('✅ RSI 32.66 oversold — tiềm năng reversal');
  console.log('✅ ADX 24.84 moderate trend');
  console.log('✅ Stochastic 26.7 oversold');
  console.log('❌ Volume ratio 0.24x — WEAK, không confirm');
  console.log('❌ BB Width 53.88 — VI PHẠM rule #10');
  console.log('⚠️ Price dưới EMA50/200 — structure bearish\n');
  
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
  
  console.log('\n📢 [Gate] Sending Discord notification...');
  
  const discordTools = new DiscordTools(discordWebhook, SIGNAL_DATA.symbol);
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
    symbol: SIGNAL_DATA.symbol
  });
  
  console.log('✅ [Gate] Discord result:', discordResult);
  
  console.log('\n✅ [Gate] Analysis complete!');
}

main().catch(console.error);