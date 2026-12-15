#!/usr/bin/env ts-node
/**
 * Gate Analysis Script — PIPPINUSDT Signal 2026-04-01 11:32:29
 * Score: 4/10 | Bias: LONG (Daily RSI oversold)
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
  console.log('🚦 [Gate] Starting PIPPINUSDT analysis...');
  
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
    ...new DiscordTools(discordWebhook, 'PIPPINUSDT').getTools()
  ];
  
  const sessionId = `gate-pippinusdt-${Date.now()}`;
  
  const interAgentTools = new InterAgentTools({
    router,
    availableTools: allTools,
    discussionChannel,
    sessionId,
    discordWebhook,
    symbol: 'PIPPINUSDT'
  });
  
  const specialistTools = interAgentTools.getTools();
  const inviteTool = specialistTools.find(t => t.name === 'invite_specialists');
  
  if (!inviteTool) {
    throw new Error('invite_specialists tool not found');
  }
  
  console.log('\n📋 [Gate] Score: 4/10 | Bias: LONG (Counter-trend play)');
  console.log('✅ Daily RSI oversold (27.9) — cơ hội reversal');
  console.log('✅ ADX daily 36.2 — strong trend');
  console.log('✅ Volume spike 1.62x + price recovery +15%');
  console.log('✅ MACD histogram positive — momentum building');
  console.log('⚠️ RSI 4h neutral (52.15) — chưa extreme');
  console.log('⚠️ Multi-TF conflict: 1h BEARISH vs 1d BULLISH');
  console.log('⚠️ EMA structure bearish (EMA50 < EMA200)');
  console.log('⚠️ Funding neutral (-0.05%) — không có squeeze signal\n');
  
  console.log('🔄 [Gate] Inviting specialists: trend, momentum, volume-oi, orderbook...');
  
  const inviteResult = await inviteTool.execute({
    topic: 'PIPPINUSDT 4h signal — Daily RSI oversold (27.9) với strong ADX (36), potential reversal',
    specialist_ids: ['trend', 'momentum', 'volume-oi', 'orderbook'],
    market_brief: {
      symbol: 'PIPPINUSDT',
      timeframe: '4h',
      price: 0.0561,
      direction: 'LONG',
      triggersMatched: ['volume_spike', 'adx_trend'],
      triggersCount: 2,
      rsi_4h: 52.15,
      rsi_1d: 27.9,
      adx_4h: 22.06,
      adx_1d: 36.2,
      volumeRatio: 1.62,
      fundingRate: -0.00049,
      ema50: 0.067,
      ema200: 0.241,
      macdHistogram: 0.000825646,
      bbWidth: 17.15,
      stochastic: { k: 54.03, d: 42.89 },
      orderbookImbalance: 0.228,
      gateScore: 4,
      gateBias: 'LONG',
      dailyTrend: 'BULLISH',
      hourlyTrend: 'BEARISH',
      recentChange: '+15% over last 3 candles',
      keyFactors: [
        'Daily RSI oversold (27.9) — cơ hội reversal mạnh',
        'ADX daily 36.2 — trend strength tốt',
        'Volume spike 1.62x + price recovery +15%',
        'MACD histogram dương — momentum building',
        'Orderbook buy pressure 22.8%'
      ],
      concerns: [
        'RSI 4h neutral (52.15) — chưa vào extreme zone',
        'Multi-TF conflict: 1h BEARISH vs 1d BULLISH',
        'EMA structure bearish (EMA50 < EMA200)',
        'Funding neutral (-0.05%) — không có squeeze signal',
        'Market regime SIDEWAYS với confidence 0.5'
      ]
    }
  });
  
  console.log('✅ [Gate] Invite result:', inviteResult);
  
  console.log('\n📢 [Gate] Sending Discord notification...');
  
  const discordTools = new DiscordTools(discordWebhook, 'PIPPINUSDT');
  const discordResult = await discordTools.getTools()[0].execute({
    channel: 'signals',
    priority: 'NORMAL',
    title: '🚦 Gate Analysis PIPPINUSDT — Score 4/10 — Reversal Opportunity',
    content: `**Score: 4/10 | Bias: LONG (Counter-trend)**

✅ **Điểm mạnh:**
• Daily RSI oversold (27.9) — cơ hội reversal mạnh
• ADX daily 36.2 — trend strength tốt
• Volume spike 1.62x + price recovery +15% (3 candles)
• MACD histogram dương — momentum building
• Orderbook buy pressure 22.8%

⚠️ **Điểm yếu:**
• RSI 4h neutral (52.15) — chưa extreme zone
• Multi-TF conflict: 1h BEARISH vs 1d BULLISH
• EMA structure bearish (EMA50 < EMA200)
• Funding neutral (-0.05%) — không squeeze signal
• Market regime SIDEWAYS

📊 **Specialists được mời:** trend, momentum, volume-oi, orderbook

🎯 **Kết luận:** Daily oversold setup có tiềm năng reversal. Cần specialists đánh giá thêm để xác nhận entry và timing.`,
    agentName: 'Gate',
    symbol: 'PIPPINUSDT'
  });
  
  console.log('✅ [Gate] Discord result:', discordResult);
  
  console.log('\n✅ [Gate] Analysis complete!');
}

main().catch(console.error);