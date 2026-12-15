#!/usr/bin/env ts-node

import axios from 'axios';
import * as dotenv from 'dotenv';
import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import * as path from 'path';

dotenv.config();

const DB_PATH = path.join(process.cwd(), 'backend', 'data', 'signal-gate.db');

async function main() {
  const webhookUrl = process.env.DISCORD_WEBHOOK_SIGNALS || process.env.DISCORD_WEBHOOK_URL;
  const symbol = 'SUIUSDT';
  const vote = 'LONG';
  const confidence = 'MEDIUM';
  const setupQuality = 6;
  const sessionId = `suiusdt-4h-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}`;

  const analysis = [
    'RSI oversold sâu (30.86) + Stochastic K(33) > D(18) — bullish crossover signal',
    'Volume spike 1.45x — move có conviction',
    'Price bounced từ low 0.8188 — support xác nhận',
    'TF conflict: 4H bearish (EMA50 < EMA200) vs 1H/1D bullish — giảm confidence',
    'RED FLAGS: Position hiện tại KHÔNG CÓ SL (vi phạm Rule #2), MACD histogram âm'
  ].join('\n');

  const projection = JSON.stringify({
    scenario: 'BULLISH',
    reasoning: 'RSI oversold + Stochastic crossover + Volume spike = reversal signal. Nhưng 4H structure bearish → cần patience. Limit order preferred.',
    confidence: 0.65,
    invalidation_level: 0.815,
    target_levels: [0.865, 0.887],
    stop_loss: 0.815,
    risk_reward: 1.56,
    timeframe_candles: 6
  });

  // Skip Discord if webhook is placeholder
  if (webhookUrl && !webhookUrl.includes('xxx/yyy')) {
    const message = {
      embeds: [{
        title: '⚠️ Lead Analyst: SUIUSDT (4h) — LIMIT LONG [URGENT]',
        description: 'Position hiện tại KHÔNG CÓ STOP-LOSS! Vi phạm Golden Rule #2.',
        color: 0xFFA500,
        fields: [
          {
            name: '🚨 URGENT ACTION',
            value: '• **Set SL ngay tại 0.815** (dưới low 0.8188)\n• R:R acceptable: 1.56:1',
            inline: false
          },
          {
            name: '🎯 Multi-TF Analysis',
            value: '| TF | RSI | ADX | Trend | Structure |\n|---|---|---|---|---|\n| 4h | 30.86 | 38.0 | BEARISH | EMA50 < EMA200 |\n| 1h | 36.84 | 50.8 | BULLISH | EMA50 > EMA200 |\n| 1d | 36.10 | 17.2 | BULLISH | EMA50 > EMA200 |\n\n**Conflict: 4H bearish vs 1H/1D bullish → MEDIUM confidence**',
            inline: false
          },
          {
            name: '✅ Bullish Signals',
            value: '• **RSI 30.86** — oversold sâu\n• **Stochastic K>D** — bullish crossover (33 > 18)\n• **Volume 1.45x** — spike, move có conviction\n• **Price bounce từ 0.8188** — support confirmed',
            inline: false
          },
          {
            name: '🔴 Red Flags',
            value: '• **Position KHÔNG CÓ SL** — VI PHẠM Rule #2\n• **4H EMA50 < EMA200** — bearish structure\n• **MACD histogram âm** (-0.0026) — momentum chưa đảo\n• **Lower lows gần đây** — từ 0.8696 → 0.8188',
            inline: false
          },
          {
            name: '📊 Setup Quality',
            value: '**6/10** ⭐⭐⭐⭐⭐⭐ — B setup, có concerns',
            inline: true
          },
          {
            name: '🎯 Confidence',
            value: '**65%** — Medium',
            inline: true
          },
          {
            name: '💡 Recommendation',
            value: '**LIMIT LONG @ 0.842**\n• **SL: 0.815** (3.2% risk)\n• **TP1: 0.865** (2.7%)\n• **TP2: 0.887** (5.3%)\n• **R:R: 1.56:1**\n\n**KHÔNG CHASE** — chờ giá về vùng limit',
            inline: false
          }
        ],
        footer: { text: `Signal Gate AI | Lead Analyst | ${sessionId}` },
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
    `INSERT INTO ai_agent_votes (session_id, agent_id, agent_role, vote, confidence, analysis, projection, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
    [sessionId, 'lead_analyst', 'lead', vote, confidence, analysis, projection]
  );

  console.log('✅ Vote saved to database');
  
  console.log('\n📊 Lead Analyst Vote Summary:');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`Vote: ${vote}`);
  console.log(`Confidence: ${confidence}`);
  console.log(`Setup Quality: ${setupQuality}/10`);
  console.log(`R:R Ratio: 1.56:1`);
  console.log('Entry: LIMIT @ 0.842');
  console.log('Stop-Loss: 0.815 (3.2%)');
  console.log('Take-Profit: 0.865 → 0.887');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('\n⚠️ WARNING: Position đang mở KHÔNG CÓ STOP-LOSS!');
  console.log('   → Set SL ngay tại 0.815 để bảo vệ capital');
  
  await db.close();
  process.exit(0);
}

main().catch(console.error);