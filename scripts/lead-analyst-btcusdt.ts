import axios from 'axios';
import * as dotenv from 'dotenv';
import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import * as path from 'path';

dotenv.config();

const DB_PATH = path.join(process.cwd(), 'backend', 'data', 'signal-gate.db');

async function main() {
  const webhookUrl = process.env.DISCORD_WEBHOOK_SIGNALS || process.env.DISCORD_WEBHOOK_URL;
  const symbol = 'BTCUSDT';
  const vote = 'SKIP';
  const confidence = 'MEDIUM';
  const setupQuality = 4;
  const sessionId = `btcusdt-4h-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}`;

  const analysis = [
    'Multi-TF alignment: MIXED (1d/1h bullish weak, 4h bearish with reversal hints)',
    'Red flags: Volume 0.287 (extremely weak), Orderbook -0.57 (sell pressure), EMA structure bearish',
    'MACD bullish cross shallow (-874/-895), RSI 39.37 not oversold extreme',
    'Setup quality: 4/10 - Volume + Orderbook are major concerns'
  ].join('\n');

  const projection = JSON.stringify({
    scenario: 'SKIP - Chờ confirmation',
    reasoning: 'Volume cực yếu (0.287) + Orderbook sell pressure (-0.57) = không có conviction. Chờ RSI < 30 hoặc volume > 1.0',
    invalidation_level: 67300,
    target: null,
    stop_loss: null,
    risk_reward: 0.78
  });

  if (webhookUrl) {
    const message = {
      embeds: [{
        title: '📊 Lead Analyst: BTCUSDT (4h) — SKIP',
        description: 'Setup yếu, nhiều red flags. Volume cực thấp là concern lớn nhất.',
        color: 0x888888,
        fields: [
          {
            name: '🎯 Multi-TF Analysis',
            value: '| TF | Trend | RSI | ADX |\n|---|---|---|---|\n| 1d | BULLISH | 41.93 | 16.54 |\n| 1h | BULLISH | 49.28 | 18.38 |\n| 4h | BEARISH | 39.37 | 30.53 |\n\n**Alignment: MIXED** — Higher TFs bullish nhưng weak',
            inline: false
          },
          {
            name: '🚨 Red Flags',
            value: '• **Volume 0.287** — cực yếu, không conviction\n• **Orderbook -0.57** — sell pressure dominant\n• **EMA structure bearish** — 50 < 200\n• **MACD lines deep negative** — shallow crossover',
            inline: false
          },
          {
            name: '📊 Setup Quality',
            value: '**4/10** ⭐⭐⭐⭐☆',
            inline: true
          },
          {
            name: '🎯 Confidence',
            value: '**65%** — Medium',
            inline: true
          },
          {
            name: '💡 Recommendation',
            value: '**SKIP** — Chờ confirmation:\n• RSI < 30 (oversold extreme)\n• Volume > 1.0\n• Orderbook neutral hoặc bullish\n\n**Invalidation:** < $67,300',
            inline: false
          }
        ],
        footer: { text: `Signal Gate AI | ${sessionId}` },
        timestamp: new Date().toISOString()
      }]
    };

    await axios.post(webhookUrl, message);
    console.log('✅ Discord notification sent');
  } else {
    console.log('⚠️ No Discord webhook configured');
  }

  const db = await open({
    filename: DB_PATH,
    driver: sqlite3.Database
  });

  await db.run(
    `INSERT INTO ai_agent_votes (session_id, agent_id, agent_role, vote, confidence, analysis, projection)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [sessionId, 'lead_analyst', 'lead', vote, confidence, analysis, projection]
  );

  console.log('✅ Vote saved to database');
  await db.close();
  process.exit(0);
}

main().catch(console.error);