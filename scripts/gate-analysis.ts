#!/usr/bin/env ts-node
/**
 * Gate Analysis Script — Phân tích signal và gọi MCP tools
 * Sử dụng: npx ts-node scripts/gate-analysis.ts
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
  symbol: 'WLDUSDT',
  timestamp: '2026-03-29 01:56:37',
  timeframe: '4h',
  triggersMatched: ['rsi_extreme', 'adx_trend'],
  triggersCount: 2,
  indicators: {
    rsi: 38.35,
    ema50: 0.3015536519465069,
    ema200: 0.34744905530046505,
    adx: 31.420605527693116,
    volumeRatio: 0.49450500263550257,
    bbWidth: 28.48891663176406,
    stochastic: { k: 50.936329588014964, d: 49.39145880441958 }
  },
  marketContext: {
    fundingRate: 0.00009935,
    openInterestChange1h: 0,
    btcCorrelation4h: 0,
    orderbookImbalance: -0.15516978032593534
  },
  openPositions: [{
    symbol: 'WLD/USDT:USDT',
    side: 'LONG',
    entry: 0.2716,
    pnlPct: -0.92,
    hasSL: false,
    hasTP: false
  }],
  multiTf: [
    { timeframe: '1h', rsi: 51.62, trend: 'BULLISH', adx: 25.42 },
    { timeframe: '1d', rsi: 33.56, trend: 'BULLISH', adx: 20.31 }
  ]
};

async function main() {
  console.log('🚦 [Gate] Starting analysis...');
  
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
  
  console.log('\n📋 [Gate] Score: 4/10 | Bias: NEUTRAL');
  console.log('✅ ADX 31.4 (>30) — trend mạnh');
  console.log('⚠️ Volume ratio 0.49 — dưới average');
  console.log('⚠️ Position hiện tại KHÔNG có SL/TP — RISK CAO\n');
  
  console.log('🔄 [Gate] Inviting specialists: trend, momentum, volume-oi...');
  
  const inviteResult = await inviteTool.execute({
    topic: 'WLDUSDT 4h - ADX trend mạnh + RSI gần oversold, cần đánh giá thêm',
    specialist_ids: ['trend', 'momentum', 'volume-oi'],
    market_brief: {
      symbol: SIGNAL_DATA.symbol,
      timeframe: SIGNAL_DATA.timeframe,
      price: 0.2703,
      triggersMatched: SIGNAL_DATA.triggersMatched,
      triggersCount: SIGNAL_DATA.triggersCount,
      rsi: SIGNAL_DATA.indicators.rsi,
      adx: SIGNAL_DATA.indicators.adx,
      volumeRatio: SIGNAL_DATA.indicators.volumeRatio,
      fundingRate: SIGNAL_DATA.marketContext.fundingRate,
      gateScore: 4,
      gateBias: 'NEUTRAL',
      openPosition: SIGNAL_DATA.openPositions[0],
      keyFactors: [
        'ADX > 30 - trend mạnh',
        'RSI 38.35 - gần oversold',
        'Volume thấp - không có participation',
        'Đang có position LONG không SL/TP'
      ],
      concerns: [
        'Volume dưới average',
        'Position hiện tại không có stop-loss',
        'Multi-timeframe không alignment'
      ]
    }
  });
  
  console.log('✅ [Gate] Invite result:', inviteResult);
  
  console.log('\n📢 [Gate] Sending Discord notification...');
  
  const discordTools = new DiscordTools(discordWebhook, SIGNAL_DATA.symbol);
  const discordResult = await discordTools.getTools()[0].execute({
    channel: 'discussion',
    priority: 'NORMAL',
    title: '[🚦 Gate] WLDUSDT — Score 4/10 — Signal chưa đủ mạnh',
    content: `Score: 4/10 | Bias: NEUTRAL

✅ **Điểm tích cực:**
- ADX 31.4 (>30) — trend mạnh
- RSI 38.35 — gần oversold

⚠️ **Điểm cần xem thêm:**
- Volume ratio 0.49 — dưới average
- Multi-timeframe không alignment rõ ràng
- Đang có position LONG -0.92% **KHÔNG có SL/TP** — RISK CAO

📊 **Specialists được mời:** trend, momentum, volume-oi
🎯 **Action:** Cần đánh giá thêm, đặc biệt quản lý risk cho position hiện tại`,
    agentName: 'Gate',
    symbol: SIGNAL_DATA.symbol
  });
  
  console.log('✅ [Gate] Discord result:', discordResult);
  
  console.log('\n✅ [Gate] Analysis complete!');
}

main().catch(console.error);