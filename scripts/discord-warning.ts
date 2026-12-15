import axios from 'axios';
import * as dotenv from 'dotenv';

dotenv.config();

async function main() {
  const webhookUrl = process.env.DISCORD_WEBHOOK_URL;
  if (!webhookUrl) {
    console.log('No Discord webhook configured');
    process.exit(0);
  }
  
  const message = {
    embeds: [{
      title: '⚠️ Lead Analyst Warning: NIGHTUSDT — SKIP',
      description: 'Setup yếu, nhiều red flags. Không khuyến nghị trade.',
      color: 0xFF9900,
      fields: [
        {
          name: '🚨 Red Flags',
          value: '• TF conflict: 1D bullish (ADX 14) vs 1H bearish (ADX 47)\n• Overbought: RSI 67.85 + Stoch 77/82\n• Volume weak: 0.39x average\n• Structure: EMA50 < EMA200 (bearish)',
          inline: false
        },
        {
          name: '📊 Setup Quality',
          value: '3.2/10 (Setup C)',
          inline: true
        },
        {
          name: '🎯 R:R',
          value: '1.8:1 (acceptable nhưng risk cao)',
          inline: true
        },
        {
          name: '💡 Recommendation',
          value: 'Chờ pullback về EMA50 (0.047) với RSI 40-50, hoặc breakout BB Upper với volume >1.5x',
          inline: false
        }
      ],
      timestamp: new Date().toISOString()
    }]
  };
  
  await axios.post(webhookUrl, message);
  console.log('Discord notification sent');
  process.exit(0);
}

main();