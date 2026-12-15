#!/usr/bin/env ts-node
/**
 * Gate Analysis Script — NOMUSDT Signal 2026-03-31 08:59:48
 * Score: 3/10 | Bias: NEUTRAL (Volume cực thấp)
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
  symbol: 'NOMUSDT',
  timestamp: '2026-03-31 08:59:48',
  timeframe: '4h',
  triggersMatched: ['adx_trend', 'ema_proximity'],
  triggersCount: 2,
  indicators: {
    rsi: 59.62,
    ema50: 0.0026902258709564798,
    ema200: 0.0032996007062043747,
    macd: {
      line: 0.00029261420622403314,
      signal: 0.0002593550651988252,
      histogram: 0.00003325914102520795
    },
    adx: 58.17895784053338,
    volumeRatio: 0.04079101289403542,
    bbWidth: 65.98120752159991,
    bbUpper: 0.003881064789551425,
    bbLower: 0.001955535210448575,
    bbMiddle: 0.0029183,
    stochastic: {
      k: 49.737720553171194,
      d: 49.86488634557299
    }
  },
  marketContext: {
    fundingRate: 0.00005,
    openInterestChange1h: 0,
    btcCorrelation4h: 0,
    orderbookImbalance: 0.053409777432664896
  },
  openPositions: [],
  multiTf: [
    {
      timeframe: '1h',
      rsi: 50.84,
      ema50: 0.0030868561918873843,
      ema200: 0.003289,
      macdHistogram: -0.00003284821467294955,
      adx: 34.17138242000242,
      volumeRatio: 0.2742835748135341,
      bbWidth: 9.558890191473633,
      trend: 'BEARISH'
    },
    {
      timeframe: '1d',
      rsi: 52.4,
      ema50: 0.0039117676326924965,
      ema200: 0.003289,
      macdHistogram: 0.00018458270311849466,
      adx: 27.326047371977353,
      volumeRatio: 0.8990859626326595,
      bbWidth: 72.97798278464028,
      trend: 'BULLISH'
    }
  ],
  recentCandles: [
    { time: '16:00', open: 0.003395, high: 0.0035, low: 0.003266, close: 0.003289, volume: 9834931242, change: -3.1222385861561177 },
    { time: '20:00', open: 0.003289, high: 0.00363, low: 0.003266, close: 0.003535, volume: 12425355767, change: 7.479477044694441 },
    { time: '00:00', open: 0.003536, high: 0.003841, low: 0.003212, close: 0.003272, volume: 12196612899, change: -7.466063348416287 },
    { time: '04:00', open: 0.003272, high: 0.003372, low: 0.003203, close: 0.003314, volume: 3936548532, change: 1.2836185819070884 },
    { time: '08:00', open: 0.003314, high: 0.003339, low: 0.003255, close: 0.003289, volume: 727518110, change: -0.7543753771876971 }
  ],
  suggestedDirection: null,
  marketRegime: {
    regime: 'SIDEWAYS',
    confidence: 0.5,
    reasoning: '0/2 TFs neutral/sideways | BTC NEUTRAL | Funding 0.01% (neutral)',
    btcTrend: 'NEUTRAL',
    fundingBias: 'NEUTRAL'
  }
};

async function main() {
  console.log('🚦 [Gate] Starting NOMUSDT analysis (v2)...');
  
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
  
  const sessionId = `gate-nomusdt-v2-${Date.now()}`;
  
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
  
  console.log('\n📋 [Gate] Score: 3/10 | Bias: NEUTRAL (Volume cực thấp)');
  console.log('✅ ADX 58.18 rất mạnh — trend rõ ràng');
  console.log('✅ MACD bullish — histogram dương');
  console.log('✅ Orderbook slight buy pressure 5.3%');
  console.log('⚠️ VOLUME RATIO CỰC THẤP 0.04x — KHÔNG CÓ PARTICIPATION');
  console.log('⚠️ Multi-TF mismatch: 1h BEARISH vs 1d BULLISH');
  console.log('⚠️ RSI 59.62 — neutral, không extreme');
  console.log('⚠️ Market regime SIDEWAYS\n');
  
  console.log('🔄 [Gate] Inviting specialists: trend, momentum, volume-oi...');
  
  const inviteResult = await inviteTool.execute({
    topic: 'NOMUSDT 4h signal — ADX strong but volume extremely low',
    specialist_ids: ['trend', 'momentum', 'volume-oi'],
    market_brief: {
      symbol: SIGNAL_DATA.symbol,
      timeframe: SIGNAL_DATA.timeframe,
      price: 0.003289,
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
      gateScore: 3,
      gateBias: 'NEUTRAL',
      keyFactors: [
        'ADX rất mạnh 58.18 — trend rõ ràng',
        'MACD bullish — histogram dương +0.000033',
        '2 triggers matched: adx_trend + ema_proximity',
        'Orderbook slight buy pressure 5.3%'
      ],
      concerns: [
        'VOLUME RATIO CỰC THẤP 0.04x — KHÔNG CÓ PARTICIPATION THẬT SỰ',
        'Multi-TF mismatch: 1h BEARISH vs 1d BULLISH',
        'RSI 59.62 neutral — không ở vùng extreme',
        'Market regime SIDEWAYS với confidence 0.5',
        'Last candle volume chỉ 727M vs avg 9-12B'
      ]
    }
  });
  
  console.log('✅ [Gate] Invite result:', inviteResult);
  
  console.log('\n📢 [Gate] Sending Discord notification...');
  
  const discordTools = new DiscordTools(discordWebhook, SIGNAL_DATA.symbol);
  const discordResult = await discordTools.getTools()[0].execute({
    channel: 'signals',
    priority: 'NORMAL',
    title: '[🚦 Gate] NOMUSDT — Score 3/10 — ADX strong nhưng volume cực thấp',
    content: `**Score: 3/10 | Bias: NEUTRAL**

✅ **Điểm tích cực:**
• ADX rất mạnh (58.18) — trend rõ ràng
• MACD bullish — histogram dương +0.000033
• 2 triggers matched: adx_trend + ema_proximity
• Orderbook slight buy pressure 5.3%

⚠️ **Điểm yếu (RED FLAGS):**
• **VOLUME RATIO CỰC THẤP 0.04x — KHÔNG CÓ PARTICIPATION THẬT SỰ**
• Multi-TF mismatch: 1h BEARISH vs 1d BULLISH
• RSI 59.62 — neutral, không ở vùng extreme
• Market regime SIDEWAYS với confidence 0.5
• Last candle volume chỉ 727M vs avg 9-12B (giảm 94%)

📊 **Specialists được mời:** trend, momentum, volume-oi
🎯 **Kết luận:** ADX mạnh NHƯNG volume cực thấp = không confirm move. Có thể là trap hoặc low-liquidity. Cần đánh giá thêm.`,
    agentName: 'Gate',
    symbol: SIGNAL_DATA.symbol
  });
  
  console.log('✅ [Gate] Discord result:', discordResult);
  
  console.log('\n✅ [Gate] Analysis complete!');
}

main().catch(console.error);