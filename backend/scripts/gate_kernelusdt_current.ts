#!/usr/bin/env ts-node
/**
 * Gate Analysis Script — KERNELUSDT Signal 2026-04-01 22:29:43
 * Score: 5/10 | Bias: SHORT (RSI near overbought + ADX strong + 1D volume spike)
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

async function main() {
  console.log('🚦 [Gate] Starting KERNELUSDT analysis...');
  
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
    ...new DiscordTools(discordWebhook, 'KERNELUSDT').getTools()
  ];
  
  const sessionId = `gate-kernelusdt-${Date.now()}`;
  
  const interAgentTools = new InterAgentTools({
    router,
    availableTools: allTools,
    discussionChannel,
    sessionId,
    discordWebhook,
    symbol: 'KERNELUSDT'
  });
  
  const specialistTools = interAgentTools.getTools();
  const inviteTool = specialistTools.find(t => t.name === 'invite_specialists');
  
  if (!inviteTool) {
    throw new Error('invite_specialists tool not found');
  }
  
  console.log('\n📋 [Gate] Score: 5/10 | Bias: SHORT');
  console.log('✅ ADX very strong (44.22) — trend clearly defined');
  console.log('✅ RSI near overbought (64.94) — reversal potential');
  console.log('✅ 1D volume spike (5.3x) — institutional participation');
  console.log('✅ 2 triggers matched: rsi_extreme + adx_trend');
  console.log('⚠️ 4h volume low (0.26x) — no confirmation on main TF');
  console.log('⚠️ BBW extremely high (79.49) — high volatility');
  console.log('⚠️ Multi-TF not aligned: 4h uptrend vs 1h/1D bearish');
  console.log('⚠️ Recent +22% pump in 8h — overdue correction potential\n');
  
  console.log('🔄 [Gate] Inviting specialists: trend, momentum, volume-oi, orderbook...');
  
  const inviteResult = await inviteTool.execute({
    topic: 'KERNELUSDT 4h signal — RSI near overbought (64.94) với strong ADX (44.22), 1D volume spike 5.3x, potential SHORT after +22% pump',
    specialist_ids: ['trend', 'momentum', 'volume-oi', 'orderbook'],
    market_brief: {
      symbol: 'KERNELUSDT',
      timeframe: '4h',
      price: 0.11597,
      direction: 'SHORT',
      triggersMatched: ['rsi_extreme', 'adx_trend'],
      triggersCount: 2,
      rsi_4h: 64.94,
      rsi_1d: 65.88,
      rsi_1h: 57.55,
      adx_4h: 44.22,
      adx_1d: 27.15,
      adx_1h: 47.93,
      volumeRatio_4h: 0.26,
      volumeRatio_1d: 5.3,
      volumeRatio_1h: 0.21,
      fundingRate: -0.0003152,
      ema50_4h: 0.0916,
      ema200_4h: 0.0861,
      macdHistogram: 0.0035,
      bbWidth: 79.49,
      stochastic: { k: 69.03, d: 79.37 },
      orderbookImbalance: 0.4278,
      gateScore: 5,
      gateBias: 'SHORT',
      dailyTrend: 'BEARISH',
      hourlyTrend: 'BEARISH',
      fourHourTrend: 'UPTREND (EMA50 > EMA200)',
      recentChange: '+22% pump in 8h (from 0.09804 to 0.12443), last candle -6.78%',
      keyFactors: [
        'ADX very strong (44.22) — trend clearly defined',
        'RSI near overbought (64.94) — reversal potential',
        '1D volume spike 5.3x — institutional participation',
        '2 triggers matched: rsi_extreme + adx_trend',
        'Recent +22% pump in 8h — overdue correction'
      ],
      concerns: [
        '4h volume very low (0.26x) — no confirmation on main TF',
        'BBW extremely high (79.49) — volatility very high, SL easy to hit',
        'Multi-TF not aligned: 4h uptrend vs 1h/1D bearish',
        'MACD histogram positive (0.0035) — current momentum bullish',
        'Stochastic K < D (69.03 < 79.37) — downtrend signal'
      ]
    }
  });
  
  console.log('✅ [Gate] Invite result:', inviteResult);
  
  console.log('\n📢 [Gate] Sending Discord notification...');
  
  const discordTools = new DiscordTools(discordWebhook, 'KERNELUSDT');
  const discordResult = await discordTools.getTools()[0].execute({
    channel: 'signals',
    priority: 'NORMAL',
    title: '🚦 Gate Analysis KERNELUSDT — Score 5/10 — SHORT Setup',
    content: `**Score: 5/10 | Bias: SHORT (Counter-recent-pump)**

✅ **Điểm mạnh:**
• ADX 44.22 → Trend rất mạnh
• RSI 64.94 → Gần overbought, tiềm năng reversal
• 1D volume spike 5.3x → Big money tham gia

⚠️ **Rủi ro:**
• Chỉ 2 triggers match → Confluence chưa đủ
• 4h volume thấp (0.26x) → Không confirm trend
• BBW cực cao (79.49) → Volatility cao, SL dễ hit
• Multi-TF không đồng thuận (4h ↑ vs 1h/1D ↓)

📊 **Specialists được mời:** trend, momentum, volume-oi, orderbook
🎯 **Setup:** SHORT sau pump +22% trong 8h`,
    agentName: 'Gate',
    symbol: 'KERNELUSDT'
  });
  
  console.log('✅ [Gate] Discord result:', discordResult);
  
  console.log('\n✅ [Gate] Analysis complete!');
}

main().catch(console.error);