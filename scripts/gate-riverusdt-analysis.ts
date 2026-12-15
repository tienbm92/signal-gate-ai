#!/usr/bin/env ts-node
/**
 * Gate Analysis Script — RIVERUSDT Signal Analysis
 * Score: 3/10 — Bias: LONG (có điều kiện)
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
  timestamp: '2026-03-29 09:51:33',
  timeframe: '4h',
  triggersMatched: ['rsi_extreme', 'adx_trend'],
  triggersCount: 2,
  indicators: {
    rsi: 31.99,
    ema50: 18.646411600072724,
    ema200: 18.308061354508222,
    macd: {
      line: -1.9652699490035346,
      signal: -2.207834865099254,
      histogram: 0.2425649160957195
    },
    adx: 24.839089651745137,
    volumeRatio: 0.29357096577048397,
    bbWidth: 53.964915823464864,
    bbUpper: 19.090288757534033,
    bbLower: 10.977311242465971,
    bbMiddle: 15.033800000000003,
    stochastic: {
      k: 25.367350234135337,
      d: 26.22853759621079
    }
  },
  marketContext: {
    fundingRate: -0.00044229,
    openInterestChange1h: 0,
    btcCorrelation4h: 0,
    orderbookImbalance: 0.3146951390840123
  },
  openPositions: [],
  multiTf: [
    {
      timeframe: '1h',
      rsi: 44.56,
      ema50: 14.668518474314142,
      ema200: 13.73,
      macdHistogram: -0.024527593788928062,
      adx: 16.100401402842067,
      volumeRatio: 0.3409161130680569,
      bbWidth: 9.321751268251766,
      trend: 'BULLISH'
    },
    {
      timeframe: '1d',
      rsi: 41.52,
      ema50: 18.22831608045116,
      ema200: 13.723,
      macdHistogram: -1.3962341021708125,
      adx: 18.29924066027245,
      volumeRatio: 0.37886142192646177,
      bbWidth: 91.36233591532826,
      trend: 'BULLISH'
    }
  ],
  recentCandles: [
    {
      time: '16:00',
      open: 14.57,
      high: 14.91,
      low: 14.027,
      close: 14.422,
      volume: 2865543.6,
      change: -1.0157858613589545
    },
    {
      time: '20:00',
      open: 14.421,
      high: 14.437,
      low: 13.624,
      close: 13.875,
      volume: 2086453.2,
      change: -3.786145204909503
    },
    {
      time: '00:00',
      open: 13.875,
      high: 14.5,
      low: 13.272,
      close: 13.933,
      volume: 3812288.5,
      change: 0.4180180180180168
    },
    {
      time: '04:00',
      open: 13.934,
      high: 14.688,
      low: 13.566,
      close: 13.673,
      volume: 3415677.4,
      change: -1.8731161188459828
    },
    {
      time: '08:00',
      open: 13.672,
      high: 14.063,
      low: 13.353,
      close: 13.723,
      volume: 1246253.6,
      change: 0.3730251609128156
    }
  ]
};

async function main() {
  console.log('🚦 [Gate] Starting RIVERUSDT analysis...');
  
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
  
  console.log('\n📋 [Gate] Score: 3/10 | Bias: LONG (có điều kiện)');
  console.log('✅ RSI 31.99 — oversold zone (<35)');
  console.log('✅ Stochastic K: 25.37 — cũng oversold → double oversold');
  console.log('✅ ADX 24.84 (>20) — trend moderate');
  console.log('✅ 1h + 1D bullish alignment → 4h oversold trong uptrend');
  console.log('✅ Funding rate âm nhẹ (-0.044%) → bearish sentiment ngắn hạn');
  console.log('⚠️ Volume ratio CHỈ 0.29 — thấp hơn average, không có spike');
  console.log('⚠️ Triggers count: chỉ 2/5');
  console.log('⚠️ RIVERUSDT có lịch sử thua lỗ nhiều → cần thận trọng\n');
  
  console.log('🔄 [Gate] Inviting specialists: trend, momentum, volume-oi, orderbook...');
  
  const inviteResult = await inviteTool.execute({
    topic: 'RIVERUSDT 4h - RSI oversold + Stochastic oversold + Multi-TF bullish alignment',
    specialist_ids: ['trend', 'momentum', 'volume-oi', 'orderbook'],
    market_brief: {
      symbol: SIGNAL_DATA.symbol,
      timeframe: SIGNAL_DATA.timeframe,
      price: 13.723,
      triggersMatched: SIGNAL_DATA.triggersMatched,
      triggersCount: SIGNAL_DATA.triggersCount,
      rsi: SIGNAL_DATA.indicators.rsi,
      stochastic: SIGNAL_DATA.indicators.stochastic,
      adx: SIGNAL_DATA.indicators.adx,
      volumeRatio: SIGNAL_DATA.indicators.volumeRatio,
      fundingRate: SIGNAL_DATA.marketContext.fundingRate,
      orderbookImbalance: SIGNAL_DATA.marketContext.orderbookImbalance,
      bbWidth: SIGNAL_DATA.indicators.bbWidth,
      multiTf: SIGNAL_DATA.multiTf,
      gateScore: 3,
      gateBias: 'LONG',
      openPosition: null,
      keyFactors: [
        'RSI 31.99 oversold + Stochastic K 25.37 oversold → Double oversold',
        'ADX 24.84 > 20 → Trend moderate đang hình thành',
        '1h và 1D đều BULLISH → Multi-TF alignment tốt',
        'Funding rate âm nhẹ (-0.044%) → bearish sentiment ngắn hạn, có thể squeeze',
        'Orderbook imbalance 0.315 → bid side stronger'
      ],
      concerns: [
        'Volume ratio chỉ 0.29 → KHÔNG có volume spike, không có confirmation từ participation',
        'Triggers count: chỉ 2/5 (moderate)',
        'RIVERUSDT có history loss cao (9 loss lessons) → cần thận trọng',
        'BB width rất rộng (53.96) → volatility cao'
      ]
    }
  });
  
  console.log('✅ [Gate] Invite result:', inviteResult);
  
  console.log('\n📢 [Gate] Sending Discord notification...');
  
  const discordTools = new DiscordTools(discordWebhook, SIGNAL_DATA.symbol);
  const discordResult = await discordTools.getTools()[0].execute({
    channel: 'discussion',
    priority: 'NORMAL',
    title: '[🚦 Gate] RIVERUSDT — Score 3/10 — Oversold bounce setup',
    content: `Score: 3/10 | Bias: LONG (có điều kiện)

✅ **Điểm tích cực:**
- RSI 31.99 + Stochastic K 25.37 → Double oversold
- ADX 24.84 → Trend moderate
- 1h + 1D bullish alignment → 4h oversold trong uptrend
- Funding rate âm (-0.044%) → potential squeeze
- Orderbook imbalance 0.315 → bid side stronger

⚠️ **Điểm yếu:**
- Volume ratio CHỈ 0.29 → KHÔNG có volume spike
- Triggers: chỉ 2/5
- RIVERUSDT có history loss cao (9 losses)
- BB width rất rộng (53.96) → volatility cao

📊 **Specialists được mời:** trend, momentum, volume-oi, orderbook
🎯 **Action:** Đánh giá thêm, đặc biệt cần volume confirmation`,
    agentName: 'Gate',
    symbol: SIGNAL_DATA.symbol
  });
  
  console.log('✅ [Gate] Discord result:', discordResult);
  
  console.log('\n✅ [Gate] RIVERUSDT analysis complete!');
}

main().catch(console.error);