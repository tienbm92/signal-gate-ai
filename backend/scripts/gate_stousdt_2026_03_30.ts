#!/usr/bin/env ts-node
/**
 * Gate Analysis Script — STOUSDT Signal 2026-03-30
 * Score: 4/10 | Bias: SHORT (moderate)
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
  symbol: 'STOUSDT',
  timestamp: '2026-03-30 16:12:16',
  timeframe: '4h',
  triggersMatched: ['rsi_extreme', 'adx_trend'],
  triggersCount: 2,
  indicators: {
    rsi: 64.05,
    ema50: 0.11285843656152517,
    ema200: 0.08384722966217105,
    macd: {
      line: 0.012407484843358602,
      signal: 0.013316002515559795,
      histogram: -0.0009085176722011933
    },
    adx: 58.49369674956652,
    volumeRatio: 0.02383818202975309,
    bbWidth: 57.632368387990866,
    bbUpper: 0.1681566468468416,
    bbLower: 0.09292335315315833,
    bbMiddle: 0.13053999999999996,
    stochastic: {
      k: 51.483333333333306,
      d: 52.922925114895975
    }
  },
  marketContext: {
    fundingRate: 0.00005,
    openInterestChange1h: 0,
    btcCorrelation4h: 0,
    orderbookImbalance: 0.060344137655062025
  },
  openPositions: [],
  multiTf: [
    {
      timeframe: '1h',
      rsi: 45.99,
      ema50: 0.13757552541349252,
      ema200: 0.13973,
      macdHistogram: -0.0008727120555949736,
      adx: 31.72329485135173,
      volumeRatio: 0.11039694361206098,
      bbWidth: 13.705957717421896,
      trend: 'BEARISH'
    },
    {
      timeframe: '1d',
      rsi: 72.56,
      ema50: 0.081680265745824,
      ema200: 0.13971,
      macdHistogram: 0.006094181693681927,
      adx: 48.7497389568008,
      volumeRatio: 1.5987282158673093,
      bbWidth: 105.3271675936086,
      trend: 'BEARISH'
    }
  ],
  suggestedDirection: 'SHORT',
  marketRegime: {
    regime: 'BEAR',
    confidence: 1,
    reasoning: '2/2 TFs bearish | BTC NEUTRAL | Funding 0.01% (neutral)',
    btcTrend: 'NEUTRAL',
    fundingBias: 'NEUTRAL'
  }
};

async function main() {
  console.log('🚦 [Gate] Starting STOUSDT analysis...');
  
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
  
  const sessionId = `gate-stousdt-${Date.now()}`;
  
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
  
  console.log('\n📋 [Gate] Score: 4/10 | Bias: SHORT (moderate)');
  console.log('✅ ADX 58.49 rất mạnh — trend rõ ràng');
  console.log('✅ 1D RSI overbought 72.56 — potential reversal');
  console.log('⚠️ Volume ratio cực thấp 0.024 — thiếu participation');
  console.log('⚠️ 4H RSI chỉ 64.05 — chưa thực sự extreme\n');
  
  console.log('🔄 [Gate] Inviting specialists: trend, momentum, volume-oi...');
  
  const inviteResult = await inviteTool.execute({
    topic: 'STOUSDT 4h SHORT Setup - Strong ADX 58.49, Daily RSI overbought 72.56, weak volume 0.024x concern',
    specialist_ids: ['trend', 'momentum', 'volume-oi'],
    market_brief: {
      symbol: SIGNAL_DATA.symbol,
      timeframe: SIGNAL_DATA.timeframe,
      price: 0.13989,
      direction: 'SHORT',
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
      gateBias: 'SHORT',
      keyFactors: [
        'ADX 58.49 rất mạnh — trend rõ ràng',
        'Daily RSI overbought 72.56 — potential reversal',
        '2 triggers matched: rsi_extreme + adx_trend',
        'Multi-TF: 1h + 1d đều BEARISH',
        '4h candle đã drop -6.6% trước đó'
      ],
      concerns: [
        'Volume ratio cực thấp 0.024x — thiếu participation',
        'RSI 4h = 64.05 — chưa thực sự extreme',
        '4H price trên cả EMA50 & EMA200 → cấu trúc vẫn bullish',
        'Funding rate neutral 0.005% — không có squeeze',
        'Multi-TF conflict: 4H bullish structure vs 1D overbought'
      ]
    }
  });
  
  console.log('✅ [Gate] Invite result:', inviteResult);
  
  console.log('\n📢 [Gate] Sending Discord notification...');
  
  const discordTools = new DiscordTools(discordWebhook, SIGNAL_DATA.symbol);
  const discordResult = await discordTools.getTools()[0].execute({
    channel: 'discussion',
    priority: 'NORMAL',
    title: '[🚦 Gate] STOUSDT — Score 4/10 — SHORT setup with concerns',
    content: `**Score: 4/10 | Bias: SHORT (moderate)**

✅ **Điểm tích cực:**
• ADX rất mạnh (58.49) — trend rõ ràng
• Daily RSI overbought (72.56) — potential reversal
• 2 triggers matched: rsi_extreme + adx_trend
• Multi-TF: 1h + 1d đều BEARISH

⚠️ **Điểm yếu:**
• Volume ratio cực thấp (0.024x) — thiếu participation
• RSI 4h = 64.05 — chưa thực sự extreme
• 4H price trên cả EMA50 & EMA200 → cấu trúc bullish
• Funding rate neutral — không có squeeze signal

📊 **Specialists được mời:** trend, momentum, volume-oi
🎯 **Kết luận:** Signal có tiềm năng SHORT nhưng cần thêm confirm`,
    agentName: 'Gate',
    symbol: SIGNAL_DATA.symbol
  });
  
  console.log('✅ [Gate] Discord result:', discordResult);
  
  console.log('\n✅ [Gate] Analysis complete!');
}

main().catch(console.error);