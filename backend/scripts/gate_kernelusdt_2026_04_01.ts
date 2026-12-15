#!/usr/bin/env ts-node
/**
 * Gate Analysis Script — KERNELUSDT Signal 2026-04-01 21:32:52
 * Score: 4/10 | Bias: SHORT (RSI near overbought, ADX strong)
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
  
  console.log('\n📋 [Gate] Score: 4/10 | Bias: SHORT');
  console.log('✅ RSI near overbought (66.55) — potential reversal');
  console.log('✅ ADX strong (44.36) — trend rõ ràng');
  console.log('✅ 2 triggers matched: rsi_extreme + adx_trend');
  console.log('✅ Multi-TF alignment: cả 1h và 1D đều BEARISH');
  console.log('⚠️ Volume ratio thấp (0.177) — không có volume spike');
  console.log('⚠️ Funding neutral (-0.028%) — không squeeze signal');
  console.log('⚠️ Recent price +12.9% và +8.5% — conflict với SHORT bias');
  console.log('⚠️ Stochastic overbought nhưng K < D — potential pullback\n');
  
  console.log('🔄 [Gate] Inviting specialists: trend, momentum, volume-oi, orderbook...');
  
  const inviteResult = await inviteTool.execute({
    topic: 'KERNELUSDT 4h signal — RSI near overbought (66.55) với strong ADX (44.36), potential SHORT',
    specialist_ids: ['trend', 'momentum', 'volume-oi', 'orderbook'],
    market_brief: {
      symbol: 'KERNELUSDT',
      timeframe: '4h',
      price: 0.1178,
      direction: 'SHORT',
      triggersMatched: ['rsi_extreme', 'adx_trend'],
      triggersCount: 2,
      rsi_4h: 66.55,
      rsi_1d: 66.53,
      adx_4h: 44.36,
      adx_1d: 27.15,
      volumeRatio: 0.177,
      fundingRate: -0.00028253,
      ema50: 0.0916,
      ema200: 0.0861,
      macdHistogram: 0.00362,
      bbWidth: 79.97,
      stochastic: { k: 71.88, d: 80.32 },
      orderbookImbalance: 0.168,
      gateScore: 4,
      gateBias: 'SHORT',
      dailyTrend: 'BEARISH',
      hourlyTrend: 'BEARISH',
      recentChange: '+12.9% và +8.5% trong 2 nến gần nhất',
      keyFactors: [
        'RSI near overbought (66.55) — potential reversal zone',
        'ADX rất mạnh (44.36) — trend rõ ràng',
        'Multi-TF alignment: cả 1h và 1D đều BEARISH',
        'Stochastic overbought (K: 71.88, D: 80.32) — sell signal',
        'MACD histogram positive (0.00362) — momentum hiện tại bullish'
      ],
      concerns: [
        'Volume ratio rất thấp (0.177) — không có volume spike',
        'Funding neutral (-0.028%) — không có squeeze signal',
        'Recent price +12.9% và +8.5% — conflict với SHORT bias',
        'BB width rất rộng (79.97) — volatility cao',
        'MACD positive → SHORT có thể quá sớm, cần confirm pullback'
      ]
    }
  });
  
  console.log('✅ [Gate] Invite result:', inviteResult);
  
  console.log('\n📢 [Gate] Sending Discord notification...');
  
  const discordTools = new DiscordTools(discordWebhook, 'KERNELUSDT');
  const discordResult = await discordTools.getTools()[0].execute({
    channel: 'signals',
    priority: 'NORMAL',
    title: '🚦 Gate Analysis KERNELUSDT — Score 4/10 — Potential SHORT',
    content: `**Score: 4/10 | Bias: SHORT (Counter-recent-pump)**

✅ **Điểm mạnh:**
• RSI near overbought (66.55) — potential reversal zone
• ADX rất mạnh (44.36) — trend rõ ràng
• Multi-TF alignment: cả 1h và 1D đều BEARISH
• Stochastic overbought (K: 71.88 < D: 80.32) — sell signal
• 2 triggers matched: rsi_extreme + adx_trend

⚠️ **Điểm yếu:**
• Volume ratio rất thấp (0.177) — không có volume spike
• Funding neutral (-0.028%) — không squeeze signal
• Recent price +12.9% và +8.5% — conflict với SHORT bias
• BB width rất rộng (79.97) — volatility cao
• MACD histogram positive → SHORT có thể quá sớm

📊 **Specialists được mời:** trend, momentum, volume-oi, orderbook

🎯 **Kết luận:** Setup SHORT có tiềm năng nhưng volume không confirm. Cần specialists đánh giá thêm về timing và entry.`,
    agentName: 'Gate',
    symbol: 'KERNELUSDT'
  });
  
  console.log('✅ [Gate] Discord result:', discordResult);
  
  console.log('\n✅ [Gate] Analysis complete!');
}

main().catch(console.error);