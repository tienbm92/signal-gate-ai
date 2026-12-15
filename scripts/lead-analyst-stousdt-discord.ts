import axios from 'axios';
import * as dotenv from 'dotenv';
import * as path from 'path';

dotenv.config({ path: path.join(__dirname, '..', 'backend', '.env') });

async function main() {
  const webhookUrl = process.env.DISCORD_WEBHOOK_URL;
  if (!webhookUrl) {
    console.log('No Discord webhook configured');
    process.exit(0);
  }
  
  const message = {
    embeds: [{
      title: '🚫 STOUSDT — SKIP (Rule 10 Violation: BB Width 62%)',
      description: '**Lead Analyst Analysis (STOUSDT 4H)**\n\n🎯 **Vote: SKIP [LOW confidence]**',
      color: 0x888888,
      fields: [
        {
          name: '📊 Key Data',
          value: '• BB Width: **62%** — EXTREME volatility (Rule 10: NO TRADE when > 0.15)\n• Volume Ratio: 0.52x — weak momentum\n• RSI 4H: 61.5 (neutral), RSI 1D: 71.09 (overbought)\n• ADX: 59.4 — strong trend but direction unclear',
          inline: false
        },
        {
          name: '🚨 Critical Red Flags',
          value: '1. **Rule 10 Violation**: BB Width 62% >> 0.15 threshold\n2. **MTF Conflict**: 4H EMA bullish vs 1H+1D bearish\n3. **Volume Weak**: 0.52x = insufficient conviction\n4. **Orderbook Counter**: +8.3% bid bias (opposite SHORT)',
          inline: false
        },
        {
          name: '📈 Setup Quality',
          value: '3/10',
          inline: true
        },
        {
          name: '🔮 Projection',
          value: 'SIDEWAYS — no clear direction',
          inline: true
        }
      ],
      timestamp: new Date().toISOString(),
      footer: {
        text: 'Lead Analyst • 2026-03-30'
      }
    }]
  };
  
  try {
    await axios.post(webhookUrl, message);
    console.log('✅ Discord notification sent');
  } catch (err: any) {
    console.error('❌ Discord error:', err.message);
  }
  process.exit(0);
}

main();