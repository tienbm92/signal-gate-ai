#!/usr/bin/env ts-node
/**
 * Gate Analysis Script — DUSDT Signal 2026-03-31
 * Score: 3/10 | Bias: SKIP (BBW vi pham Rule #10)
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
  symbol: 'DUSDT',
  timestamp: '2026-03-31 07:10:26',
  timeframe: '4h',
  triggersMatched: ['rsi_extreme', 'adx_trend', 'ema_proximity'],
  triggersCount: 3,
  indicators: {
    rsi: 61.52,
    ema50: 0.005930086385600539,
    ema200: 0.006605825562440817,
    macd: {
      line: 0.00037204636224975277,
      signal: 0.00024754417182929194,
      histogram: 0.00012450219042046083
    },
    adx: 40.59504885305306,
    volumeRatio: 0.9231038164974181,
    bbWidth: 55.96556840482128,
    bbUpper: 0.007540169722677128,
    bbLower: 0.004242930277322878,
    bbMiddle: 0.005891550000000003,
    stochastic: {
      k: 54.41980070716811,
      d: 55.341262187935264
    }
  },
  marketContext: {
    fundingRate: -0.00088854,
    openInterestChange1h: 0,
    btcCorrelation4h: 0,
    orderbookImbalance: -0.02355940500207972
  },
  openPositions: [],
  multiTf: [
    {
      timeframe: '1h',
      rsi: 49.09,
      ema50: 0.006405013124794379,
      ema200: 0.006659,
      macdHistogram: -0.00008175771272033342,
      adx: 32.83020999113512,
      volumeRatio: 0.04606839596375481,
      bbWidth: 19.001126111860785,
      trend: 'BEARISH'
    },
    {
      timeframe: '1d',
      rsi: 53.59,
      ema50: 0.007443486258485577,
      ema200: 0.006662,
      macdHistogram: 0.0001375044596137933,
      adx: 20.39139239512998,
      volumeRatio: 2.9730505470060407,
      bbWidth: 42.48076699888886,
      trend: 'BULLISH'
    }
  ],
  recentCandles: [
    { time: '12:00', open: 0.007784, high: 0.00808, low: 0.007122, close: 0.007286, volume: 6315265056, change: -6.397738951695789 },
    { time: '16:00', open: 0.007285, high: 0.007404, low: 0.00654, close: 0.006838, volume: 2641486770, change: -6.135895676046664 },
    { time: '20:00', open: 0.006838, high: 0.006911, low: 0.006528, close: 0.006743, volume: 1500455858, change: -1.3892951155308637 },
    { time: '00:00', open: 0.00674, high: 0.00762, low: 0.006429, close: 0.006667, volume: 3380103714, change: -1.083086053412465 },
    { time: '04:00', open: 0.006667, high: 0.007074, low: 0.00652, close: 0.006662, volume: 1258509145, change: -0.07499625018748757 }
  ],
  suggestedDirection: 'SHORT',
  marketRegime: {
    regime: 'SIDEWAYS',
    confidence: 0.5,
    reasoning: '0/2 TFs neutral/sideways | BTC NEUTRAL | Funding -0.09% (neutral)',
    btcTrend: 'NEUTRAL',
    fundingBias: 'NEUTRAL'
  }
};

async function main() {
  console.log('🚦 [Gate] Starting DUSDT analysis...');
  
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
  
  const sessionId = `gate-dusdt-${Date.now()}`;
  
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
  
  console.log('\n📋 [Gate] Score: 3/10 | Bias: SKIP (BBW vi pham Rule #10)');
  console.log('✅ 3 triggers matched: rsi_extreme + adx_trend + ema_proximity');
  console.log('✅ ADX 40.6 rất mạnh — trend rõ ràng');
  console.log('✅ Price action bearish: -14.4% trong 5 nến');
  console.log('⚠️ BBWidth cực cao 55.97 — VI PHẠM RULE #10 (NO TRADE)');
  console.log('⚠️ Volume ratio 0.92x — dưới average, không confirm');
  console.log('⚠️ Multi-TF mismatch: 1h BEARISH vs 1d BULLISH\n');
  
  console.log('🔄 [Gate] Inviting specialists: trend, momentum, volume-oi...');
  
  const inviteResult = await inviteTool.execute({
    topic: 'DUSDT 4h - 3 triggers với ADX mạnh 40.6, NHƯNG BBWidth 55.97 vi phạm Rule #10. Cần đánh giá trend strength và volume confirmation',
    specialist_ids: ['trend', 'momentum', 'volume-oi'],
    market_brief: {
      symbol: SIGNAL_DATA.symbol,
      timeframe: SIGNAL_DATA.timeframe,
      price: 0.006662,
      direction: 'SKIP',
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
      gateScore: 3,
      gateBias: 'SKIP',
      keyFactors: [
        '3 triggers matched: rsi_extreme + adx_trend + ema_proximity',
        'ADX rất mạnh 40.6 — trend rõ ràng',
        'Price action bearish: -14.4% trong 5 nến (5 nến đỏ liên tiếp)',
        '1h BEARISH (ADX 32.8) — short-term trend mạnh',
        'MACD histogram dương +0.000125 — bullish momentum'
      ],
      concerns: [
        'BBWidth cực cao 55.97 > 0.15 — VI PHẠM GOLDEN RULE #10 (NO TRADE)',
        'Volume ratio 0.92x — dưới average, KHÔNG confirm move',
        'Multi-TF conflict: 1h BEARISH vs 1d BULLISH',
        'RSI 61.52 — không thực sự extreme (chưa > 65 overbought)',
        'Funding rate neutral -0.089% — không có squeeze signal'
      ]
    }
  });
  
  console.log('✅ [Gate] Invite result:', inviteResult);
  
  console.log('\n📢 [Gate] Sending Discord notification...');
  
  const discordTools = new DiscordTools(discordWebhook, SIGNAL_DATA.symbol);
  const discordResult = await discordTools.getTools()[0].execute({
    channel: 'discussion',
    priority: 'NORMAL',
    title: '[🚦 Gate] DUSDT — Score 3/10 — BBW vi phạm Rule #10',
    content: `**Score: 3/10 | Bias: SKIP (chờ BBW giảm)**

✅ **Điểm tích cực:**
• 3 triggers matched: rsi_extreme + adx_trend + ema_proximity
• ADX rất mạnh (40.6) — trend rõ ràng
• Price action bearish: -14.4% trong 5 nến đỏ liên tiếp
• 1h BEARISH (ADX 32.8) — short-term trend mạnh
• MACD histogram dương +0.000125 — bullish momentum

⚠️ **Điểm yếu (RED FLAGS):**
• **BBWidth cực cao 55.97 > 0.15 — VI PHẠM GOLDEN RULE #10 (NO TRADE)**
• **Volume ratio 0.92x — dưới average, KHÔNG confirm move**
• Multi-TF conflict: 1h BEARISH vs 1d BULLISH
• RSI 61.52 — không thực sự extreme (chưa > 65 overbought)
• Funding rate neutral -0.089% — không có squeeze signal

📊 **Specialists được mời:** trend, momentum, volume-oi
🎯 **Kết luận:** Signal có 3 triggers + ADX mạnh NHƯNG BBW > 0.15 = Golden Rule vi phạm. Volume không confirm. Đợi BBW giảm hoặc có volume spike mới reconsider.`,
    agentName: 'Gate',
    symbol: SIGNAL_DATA.symbol
  });
  
  console.log('✅ [Gate] Discord result:', discordResult);
  
  console.log('\n✅ [Gate] Analysis complete!');
}

main().catch(console.error);