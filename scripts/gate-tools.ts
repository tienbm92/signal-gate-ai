import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

async function callTools() {
  const transport = new StdioClientTransport({
    command: 'npx',
    args: ['ts-node', 'src/mcp-server.ts']
  });
  
  const client = new Client({ name: 'gate-agent', version: '1.0' }, {});
  await client.connect(transport);
  
  // Call invite_specialists
  const inviteResult = await client.callTool({
    name: 'invite_specialists',
    arguments: {
      topic: 'KERNELUSDT SHORT setup - RSI near overbought + ADX strong trend + 1D volume spike',
      specialist_ids: ['trend', 'momentum', 'volume-oi', 'orderbook'],
      market_brief: {
        symbol: 'KERNELUSDT',
        timeframe: '4h',
        gate_score: 5,
        suggested_bias: 'SHORT',
        triggers_matched: ['rsi_extreme', 'adx_trend'],
        indicators: {
          rsi: 64.94,
          adx: 44.22,
          volume_ratio: 0.26,
          bb_width: 79.49
        },
        market_context: {
          funding_rate: -0.0003152,
          btc_correlation: 0,
          orderbook_imbalance: 0.4278
        },
        multi_tf_summary: '1D bearish with 5.3x volume, 1h bearish, 4h uptrend - mixed signals',
        recent_price_action: '+22% pump in 8h, last candle -6.78%'
      }
    }
  });
  
  console.log('=== INVITE SPECIALISTS RESULT ===');
  console.log(JSON.stringify(inviteResult, null, 2));
  
  // Call discord_post_message
  const discordResult = await client.callTool({
    name: 'discord_post_message',
    arguments: {
      title: '🚦 Gate Analysis KERNELUSDT — Score 5/10 — SHORT Setup',
      content: `**Score:** 5/10 | **Bias:** SHORT

✅ **Điểm mạnh:**
• ADX 44.22 → Trend rất mạnh
• RSI 64.94 → Gần overbought, tiềm năng reversal
• 1D volume spike 5.3x → Big money tham gia

⚠️ **Rủi ro:**
• Chỉ 2 triggers match → Confluence chưa đủ
• 4h volume thấp (0.26x) → Không confirm trend
• BBW cực cao (79.49) → Volatility cao, SL dễ hit
• Multi-TF không đồng thuận (4h ↑ vs 1h/1D ↓)

📊 **Specialists được mời:** trend, momentum, volume-oi, orderbook
🎯 **Setup:** SHORT sau pump +22% trong 8h`
    }
  });
  
  console.log('\n=== DISCORD MESSAGE RESULT ===');
  console.log(JSON.stringify(discordResult, null, 2));
  
  await client.close();
}

callTools().catch(console.error);