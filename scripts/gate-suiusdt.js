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
  symbol: 'SUIUSDT',
  timestamp: '2026-03-29 08:52:17',
  timeframe: '4h',
  triggersMatched: ['rsi_extreme', 'adx_trend'],
  triggersCount: 2,
  indicators: {
    rsi: 32.95,
    ema50: 0.919855297234491,
    ema200: 0.9454034096209368,
    adx: 32.30033228143374,
    volumeRatio: 0.18224257543397793,
    bbWidth: 10.759070167543216,
    stochastic: { k: 31.01659751037339, d: 32.77047992789067 }
  },
  marketContext: {
    fundingRate: -0.00009781,
    openInterestChange1h: 0,
    btcCorrelation4h: 0,
    orderbookImbalance: 0.1232021248668097
  },
  openPositions: [],
  multiTf: [
    { timeframe: '1h', rsi: 35.27, trend: 'BULLISH', adx: 34.66 },
    { timeframe: '1d', rsi: 38.16, trend: 'BULLISH', adx: 16.99 }
  ]
};

async function main() {
  console.log('🚦 [Gate] Starting SUIUSDT analysis...');
  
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
  
  const sessionId = 'gate-suiusdt-' + Date.now();
  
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
  
  console.log('\n🚦 [Gate] SUIUSDT Analysis');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('📊 Score: 4/10 | Bias: NEUTRAL -> LONG tiềm năng');
  console.log('');
  console.log('✅ Điểm mạnh:');
  console.log('   • RSI oversold (32.95) - vùng đảo chiều tiềm năng');
  console.log('   • ADX mạnh (32.30) - trend có sức');
  console.log('   • Multi-TF bullish (1h + 1d đều BULLISH)');
  console.log('');
  console.log('⚠️ Điểm yếu:');
  console.log('   • Volume thấp (0.18x) - không confirm move');
  console.log('   • 4h structure bearish (EMA50 < EMA200)');
  console.log('   • MACD bearish - momentum chưa đảo chiều');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
  
  console.log('🔄 [Gate] Inviting specialists: trend, momentum, volume-oi...');
  
  const inviteResult = await inviteTool.execute({
    topic: 'SUIUSDT 4h - RSI oversold + ADX trend mạnh, cần đánh giá volume confirmation',
    specialist_ids: ['trend', 'momentum', 'volume-oi'],
    market_brief: {
      symbol: SIGNAL_DATA.symbol,
      timeframe: SIGNAL_DATA.timeframe,
      price: 0.8632,
      triggersMatched: SIGNAL_DATA.triggersMatched,
      triggersCount: SIGNAL_DATA.triggersCount,
      rsi: SIGNAL_DATA.indicators.rsi,
      adx: SIGNAL_DATA.indicators.adx,
      volumeRatio: SIGNAL_DATA.indicators.volumeRatio,
      fundingRate: SIGNAL_DATA.marketContext.fundingRate,
      gateScore: 4,
      gateBias: 'NEUTRAL',
      multiTfSummary: '1h BULLISH (RSI 35.27, ADX 34.66) | 1d BULLISH (RSI 38.16, ADX 17.0)',
      keyFactors: [
        'RSI 32.95 - oversold, vùng đảo chiều tiềm năng',
        'ADX 32.30 (>30) - trend mạnh',
        'Multi-TF bullish alignment (1h + 1d)',
        'Funding rate nhẹ âm (-0.01%)'
      ],
      concerns: [
        'Volume ratio 0.18x - rất thấp, không confirm',
        '4h structure bearish (EMA50 < EMA200)',
        'MACD histogram âm - momentum chưa đảo',
        'Daily ADX yếu (17.0) - trend chưa mạnh trên khung lớn'
      ]
    }
  });
  
  console.log('✅ [Gate] Specialists invited:', JSON.stringify(inviteResult, null, 2));
  
  console.log('\n📢 [Gate] Sending Discord notification...');
  
  const discordTools = new DiscordTools(discordWebhook, SIGNAL_DATA.symbol);
  const discordResult = await discordTools.getTools()[0].execute({
    channel: 'discussion',
    priority: 'NORMAL',
    title: '[🚦 Gate] SUIUSDT — Score 4/10 — RSI Oversold Setup',
    content: '**Score:** 4/10 | **Bias:** NEUTRAL -> LONG tiềm năng\n\n✅ **Điểm mạnh:**\n• RSI oversold (32.95) - vùng đảo chiều tiềm năng\n• ADX mạnh (32.30) - trend có sức\n• Multi-TF bullish (1h + 1d đều BULLISH)\n\n⚠️ **Điểm yếu:**\n• Volume thấp (0.18x) - không confirm move\n• 4h structure bearish (EMA50 < EMA200)\n• MACD bearish - momentum chưa đảo chiều\n\n📊 **Specialists được mời:** trend, momentum, volume-oi\n🎯 **Action:** Chờ specialists đánh giá thêm trước khi quyết định',
    agentName: 'Gate',
    symbol: SIGNAL_DATA.symbol
  });
  
  console.log('✅ [Gate] Discord notification sent:', JSON.stringify(discordResult, null, 2));
  
  console.log('\n✅ [Gate] Analysis complete!');
}

main().catch(console.error);