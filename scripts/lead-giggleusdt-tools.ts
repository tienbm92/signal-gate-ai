/**
 * Lead Analyst GIGGLEUSDT — Tool Calls
 * Vote: SHORT (MEDIUM confidence) — Distribution pattern at resistance
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const GIGGLEUSDT_DATA = {
  symbol: 'GIGGLEUSDT',
  timeframe: '1h',
  timestamp: '2026-04-15T03:37:51.010Z',
  indicators: {
    rsi: 33.83,
    ema50: 41.854,
    ema200: 41.854,
    macd: { line: 0, signal: 0, histogram: 0 },
    adx: 0,
    volumeRatio: 0.953
  },
  marketRegime: { regime: 'BULLISH', confidence: 0.5 },
  btcReference: { trend: 'BULLISH', rsi: 73.01 }
};

async function leadAnalystAnalysis() {
  const transport = new StdioClientTransport({
    command: 'npx',
    args: ['ts-node', 'src/mcp-server.ts'],
    cwd: '~/Tienbm92/IOS-APP/signal-gate-ai/backend'
  });

  const client = new Client({ name: 'lead-analyst', version: '1.0' }, {});
  await client.connect(transport);

  // 1. Get golden rules for this symbol
  const rulesResult = await client.callTool({
    name: 'get_golden_rules',
    arguments: { symbol: 'GIGGLEUSDT' }
  });

  console.log('=== GOLDEN RULES ===');
  console.log(JSON.stringify(rulesResult, null, 2));

  // 2. Get lessons for this symbol (if any)
  const lessonsResult = await client.callTool({
    name: 'get_lessons_for_symbol',
    arguments: { symbol: 'GIGGLEUSDT', limit: 3 }
  });

  console.log('\n=== LESSONS FOR GIGGLEUSDT ===');
  console.log(JSON.stringify(lessonsResult, null, 2));

  // 3. Store Lead Analyst vote to database
  const storeResult = await client.callTool({
    name: 'db_store',
    arguments: {
      agentName: 'lead-analyst',
      data: {
        sessionId: 'giggleusdt-2026-04-15-03-37',
        symbol: 'GIGGLEUSDT',
        timeframe: '1h',
        vote: 'SHORT',
        confidence: 'MEDIUM',
        analysis: `
VOTE: SHORT (MEDIUM confidence)

KEY FINDINGS:
• Distribution pattern at $52 resistance — highest volume (353K) on rejection candle
• 2 consecutive bearish candles, -10.7% decline in 2 hours
• RSI 33.83 approaching oversold — can continue down in strong downtrend
• EMA50=EMA200 anomaly — unreliable trend data, likely new listing
• Volume ratio 0.95 below average — weak participation

RISK ASSESSMENT:
• Hidden Risk: EMA data anomaly, unreliable trend signals
• Trap Alert: Rejection at $52 with massive volume = sellers controlling
• If wrong: Price could bounce from oversold RSI at $45 support

SETUP:
• Entry: Wait continuation below $45 OR bounce rejection at $50
• SL: Above $52.5
• TP: $43 → $40 (scale out)
• R/R: ~2:1

PROJECTION:
• Scenario: BEARISH (continuation to $43-40)
• Confidence: 0.65
• Invalidation: Break above $52.5 with volume > 300K
        `,
        projection: {
          scenario: 'BEARISH',
          confidence: 0.65,
          reasoning: 'Distribution pattern at $52 resistance, highest volume on rejection, 10.7% decline in 2h. Sellers controlling market.',
          invalidationLevel: 52.5
        },
        timestamp: new Date().toISOString()
      }
    }
  });

  console.log('\n=== DB STORE RESULT ===');
  console.log(JSON.stringify(storeResult, null, 2));

  // 4. Post Discord message for human
  const discordResult = await client.callTool({
    name: 'discord_post_message',
    arguments: {
      channel: 'discussion',
      priority: 'NORMAL',
      title: '🎯 Lead Analyst: GIGGLEUSDT — SHORT (Distribution at $52)',
      content: `**Vote:** SHORT | **Confidence:** MEDIUM

🚨 **Hidden Risk Detected:**
• Strong rejection at **$52** với volume cao nhất (353K)
• Smart money DISTRIBUTING — bán vào lúc giá cao
• -10.7% trong 2 giờ sau test resistance

📊 **Key Observations:**
• RSI 33.83 oversold → có thể tiếp tục đi xuống
• EMA50=EMA200 anomaly → data không reliable
• Market regime BULLISH NHƯNG coin diverge với BTC

⚠️ **Setup Thận trọng:**
• Entry: Wait continuation below $45
• SL: $52.5 (resistance zone)
• TP: $43 → $40
• R/R: ~2:1

🔮 **Projection:** BEARISH continuation
• Confidence: 65%
• Invalidation: Break $52.5 + volume > 300K

💡 **So what?** Signal có distribution pattern rõ ràng NHƯNG data anomaly (EMA/MACD zeros). Recommend WAIT for confirmation hoặc SHORT nhỏ với tight SL.`,
      agentName: 'Lead Analyst',
      symbol: 'GIGGLEUSDT'
    }
  });

  console.log('\n=== DISCORD MESSAGE RESULT ===');
  console.log(JSON.stringify(discordResult, null, 2));

  await client.close();
}

leadAnalystAnalysis().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});