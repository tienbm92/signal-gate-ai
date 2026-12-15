const { DbManager } = require('../backend/dist/db/dbManager');
const { loadAllConfigs } = require('../backend/dist/config/loader');
const { DiscordWebhook } = require('../backend/dist/observation/discordWebhook');
const { DiscussionChannel } = require('../backend/dist/discussion/channel');
const { AgentRouter } = require('../backend/dist/core/agentRouter');
const { InterAgentTools } = require('../backend/dist/tools/interAgentTools');
const { FileTools } = require('../backend/dist/tools/fileTools');
const { MarketTools } = require('../backend/dist/tools/marketTools');
const { MemoryTools } = require('../backend/dist/tools/memoryTools');
const { TradingTools } = require('../backend/dist/tools/tradingTools');
const { DiscordTools } = require('../backend/dist/tools/discordTools');
const { ProviderFactory } = require('../backend/dist/core/providers');
const path = require('path');

const SIGNAL_DATA = {
  type: 'NEW_SIGNAL',
  symbol: 'BTCUSDT',
  timestamp: '2026-03-30 00:14:42',
  timeframe: '4h',
  triggersMatched: ['rsi_extreme', 'adx_trend'],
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
      timeframe: '1h',
      rsi: 36.23,
      ema50: 66767.50312408067,
      ema200: 65850.6,
      macdHistogram: -70.72240258021625,
      adx: 20.117927916736356,
      volumeRatio: 0.34900135987896347,
      bbWidth: 1.6997303745444496,
      trend: 'BULLISH'
    },
    {
      timeframe: '1d',
      rsi: 39.85,
      ema50: 71369.5052372184,
      ema200: 65856.1,
      macdHistogram: -552.0856001310003,
      adx: 17.08933778210066,
      volumeRatio: 0.009500488118335683,
      bbWidth: 14.032309973733772,
      trend: 'BULLISH'
    }
  ],
  suggestedDirection: 'LONG',
  marketRegime: {
    regime: 'BULL',
    confidence: 1,
    reasoning: '2/2 TFs bullish | BTC NEUTRAL | Funding -0.00% (neutral)',
    btcTrend: 'NEUTRAL',
    fundingBias: 'NEUTRAL'
  }
};

async function main() {
  console.log('🚦 [Gate] Starting BTCUSDT analysis...');
  
  const BACKEND_ROOT = path.resolve(__dirname, '..', 'backend');
  const PROJECT_ROOT = path.resolve(BACKEND_ROOT);
  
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
  
  const sessionId = 'gate-btcusdt-' + Date.now();
  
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
  
  console.log('\n🚦 [Gate] BTCUSDT Analysis');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('📊 Score: 4/10 | Bias: LONG (CẨN TRỌNG)');
  console.log('');
  console.log('✅ Điểm tích cực:');
  console.log('   • RSI 34.32 (<35) — oversold zone');
  console.log('   • ADX 33.92 (>30) — trend mạnh');
  console.log('   • Multi-TF alignment: 1h + 1d BULLISH');
  console.log('   • MACD histogram dương (+32.9)');
  console.log('   • Open position đang lỗ -2.59% — cơ hội DCA nếu setup tốt');
  console.log('');
  console.log('⚠️ Điểm yếu:');
  console.log('   • Volume ratio 0.074 — CỰC THẤP, không confirm');
  console.log('   • Orderbook imbalance -0.72 — áp lực bán lớn');
  console.log('   • Price < EMA50/EMA200 — vẫn trong downtrend ngắn hạn');
  console.log('   • 1D ADX chỉ 17 — trend yếu ở timeframe cao');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
  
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