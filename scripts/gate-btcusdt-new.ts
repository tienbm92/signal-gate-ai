#!/usr/bin/env ts-node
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
  type: 'NEW_SIGNAL',
  symbol: 'BTCUSDT',
  timestamp: '2026-03-30 00:14:42',
  timeframe: '4h',
  triggersMatched: [
    "rsi_extreme",
    "adx_trend"
  ],
  triggersCount: 2,
  indicators: {
    rsi: 34.32,
    ema50: 68299.43787268212,
    ema200: 69096.30358537757,
    macd: {
      line: -796.1176096588024,
      signal: -829.0205557282412,
      histogram: 32.902946069438826
    },
    adx: 33.91526996149159,
    volumeRatio: 0.07430786586682651,
    bbWidth: 5.15024952116828,
    bbUpper: 68482.85625216983,
    bbLower: 65044.363747830175,
    bbMiddle: 66763.61,
    stochastic: {
      k: 39.41161552117709,
      d: 43.383037062334644
    }
  },
  marketContext: {
    fundingRate: -8.8e-7,
    openInterestChange1h: 0,
    btcCorrelation4h: 0,
    orderbookImbalance: -0.7210480179214961
  },
  openPositions: [
    {
      symbol: 'BTC/USDT:USDT',
      side: 'LONG',
      entry: 66184.33333333,
      current: 66184.33333333,
      quantity: 0.006,
      leverage: 1,
      pnlPct: -2.59,
      durationHours: 0,
      stopLossPrice: null,
      takeProfitPrice: null
    }
  ],
  multiTf: [
    {
      timeframe: "1h",
      rsi: 36.23,
      ema50: 66767.50312408067,
      ema200: 65850.6,
      macdHistogram: -70.72240258021625,
      adx: 20.117927916736356,
      volumeRatio: 0.34900135987896347,
      bbWidth: 1.6997303745444496,
      trend: "BULLISH"
    },
    {
      timeframe: "1d",
      rsi: 39.85,
      ema50: 71369.5052372184,
      ema200: 65856.1,
      macdHistogram: -552.0856001310003,
      adx: 17.08933778210066,
      volumeRatio: 0.009500488118335683,
      bbWidth: 14.032309973733772,
      trend: "BULLISH"
    }
  ],
  recentCandles: [
    {
      time: "08:00",
      open: 66632.4,
      high: 66986.8,
      low: 66375.5,
      close: 66780.8,
      volume: 11793.427,
      change: 0.2227144752402866
    },
    {
      time: "12:00",
      open: 66780.8,
      high: 66849,
      low: 66288.1,
      close: 66500,
      volume: 16588.365,
      change: -0.42048013800374195
    },
    {
      time: "16:00",
      open: 66499.9,
      high: 66639,
      low: 66111,
      close: 66320.2,
      volume: 12137.954,
      change: -0.2702259702646126
    },
    {
      time: "20:00",
      open: 66320.3,
      high: 66767.9,
      low: 64918.2,
      close: 65977.9,
      volume: 44163.926,
      change: -0.5162823449230608
    },
    {
      time: "00:00",
      open: 65978,
      high: 66053.9,
      low: 65762.8,
      close: 65850.6,
      volume: 1648.707,
      change: -0.19309466791960073
    }
  ],
  suggestedDirection: "LONG",
  marketRegime: {
    regime: "BULL",
    confidence: 1,
    reasoning: "2/2 TFs bullish | BTC NEUTRAL | Funding -0.00% (neutral)",
    btcTrend: "NEUTRAL",
    fundingBias: "NEUTRAL"
  }
};

async function main() {
  console.log('🚦 [Gate] Starting BTCUSDT analysis (NEW SIGNAL)...');
  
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
  
  console.log('\n📋 [Gate] Score: 4/10 | Bias: LONG (CẨN TRỌNG)');
  console.log('✅ RSI 34.32 (<35) — oversold zone');
  console.log('✅ ADX 33.92 (>30) — trend mạnh');
  console.log('✅ Multi-TF alignment: 1h + 1d BULLISH');
  console.log('✅ MACD histogram dương (+32.9)');
  console.log('❌ Volume ratio 0.074 — CỰC THẤP, không confirm');
  console.log('❌ Orderbook imbalance -0.72 — áp lực bán lớn');
  console.log('❌ Price < EMA50 < EMA200 — vẫn trong downtrend ngắn hạn\n');
  
  console.log('🔄 [Gate] Inviting specialists: trend, momentum, volume-oi, orderbook...');
  
  const inviteResult = await inviteTool.execute({
    topic: 'BTCUSDT RSI oversold + ADX trend setup - cần đánh giá volume và direction',
    specialist_ids: ['trend', 'momentum', 'volume-oi', 'orderbook'],
    market_brief: {
      symbol: SIGNAL_DATA.symbol,
      timeframe: SIGNAL_DATA.timeframe,
      price: 66763.61,
      triggersMatched: SIGNAL_DATA.triggersMatched,
      triggersCount: SIGNAL_DATA.triggersCount,
      rsi: SIGNAL_DATA.indicators.rsi,
      adx: SIGNAL_DATA.indicators.adx,
      volumeRatio: SIGNAL_DATA.indicators.volumeRatio,
      fundingRate: SIGNAL_DATA.marketContext.fundingRate,
      orderbookImbalance: SIGNAL_DATA.marketContext.orderbookImbalance,
      gateScore: 4,
      gateBias: 'LONG',
      keyFactors: [
        'RSI 34.32 oversold zone (<35)',
        'ADX 33.92 trend mạnh (>30)',
        'Multi-TF alignment: 1h + 1d đều BULLISH',
        'MACD histogram dương (+32.9)',
        'Open position đang lỗ -2.59% — cơ hội DCA nếu setup tốt'
      ],
      concerns: [
        'Volume ratio cực thấp 0.074 — không có participation thật sự',
        'Orderbook imbalance -0.72 — áp lực bán lớn',
        'Price dưới EMA50 (68299) và EMA200 (69096) — vẫn trong downtrend ngắn hạn',
        '1D ADX chỉ 17 — trend yếu ở timeframe cao',
        'Lesson từ 7 trades: consensus thấp = loss, cần team đồng thuận cao'
      ]
    }
  });
  
  console.log('✅ [Gate] Invite result:', JSON.stringify(inviteResult, null, 2));
  
  console.log('\n📢 [Gate] Sending Discord notification...');
  
  const discordTools = new DiscordTools(discordWebhook, SIGNAL_DATA.symbol);
  const discordResult = await discordTools.getTools()[0].execute({
    channel: 'signals',
    priority: 'NORMAL',
    title: '[🚦 Gate] BTCUSDT — Score 4/10 — LONG setup cần confirm volume',
    content: `**Score:** 4/10 | **Bias:** LONG (CẨN TRỌNG)

✅ **Điểm tích cực:**
• RSI 34.32 — oversold zone
• ADX 33.92 — trend mạnh
• Multi-TF alignment — 1h + 1D đều BULLISH
• MACD histogram dương (+32.9)
• Open position đang lỗ -2.59% — cơ hội DCA nếu setup tốt

⚠️ **Điểm yếu:**
• Volume ratio 0.074 — CỰC THẤP, không có participation
• Orderbook imbalance -0.72 — áp lực bán lớn
• Price dưới EMA50/EMA200 — vẫn trong downtrend ngắn hạn
• 1D ADX chỉ 17 — trend yếu ở timeframe cao

📊 **Specialists được mời:** trend, momentum, volume-oi, orderbook
⚠️ **Lesson từ 7 trades:** Consensus thấp = loss. Cần team đồng thuận cao mới vào lệnh.`,
    agentName: 'Gate',
    symbol: SIGNAL_DATA.symbol
  });
  
  console.log('✅ [Gate] Discord result:', JSON.stringify(discordResult, null, 2));
  
  console.log('\n✅ [Gate] Analysis complete!');
  
  process.exit(0);
}

main().catch(console.error);