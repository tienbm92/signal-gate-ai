#!/usr/bin/env ts-node
import { DbManager } from '../backend/src/db/dbManager';
import { DiscordWebhook } from '../backend/src/observation/discordWebhook';
import { loadAllConfigs } from '../backend/src/config/loader';
import type { AgentResponse } from '../backend/src/types/agent';
import * as path from 'path';

const SIGNAL_DATA = {
  symbol: 'PIPPINUSDT',
  timeframe: '4h',
  timestamp: '2026-03-29 09:06:46',
  price: 0.05358
};

async function main() {
  console.log('📊 [Lead Analyst] PIPPINUSDT Analysis\n');
  
  const BACKEND_ROOT = path.resolve(__dirname, '..', 'backend');
  const config = loadAllConfigs(path.join(BACKEND_ROOT, 'config'));
  const discordWebhook = new DiscordWebhook(config.discord);
  
  // Initialize DB
  const dbManager = DbManager.getInstance();
  const db = await dbManager.initialize();
  
  // 1. Create debate session first
  const sessionId = `debate-${SIGNAL_DATA.symbol}-${Date.now()}`;
  
  try {
    await db.run(`
      INSERT INTO ai_debate_sessions (id, symbol, status, gate_score, gate_path, invited_specialists)
      VALUES (?, ?, 'active', 2, 'SKIP', '[]')
    `, [sessionId]);
    console.log('✅ Debate session created');
  } catch (error) {
    console.log('Note: Session may already exist, continuing...');
  }
  
  // 2. Save vote to database
  try {
    await db.run(`
      INSERT INTO ai_agent_votes (
        session_id, agent_id, agent_role, round, vote, confidence, analysis, projection
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      sessionId,
      'lead_analyst',
      'lead',
      1,
      'SKIP',
      'HIGH',
      `MULTI-TF ANALYSIS:
1D: RSI 26.28 (extremely oversold), EMA50 0.285 vs price 0.0536 = -81% bearish, BBWidth 306% (extreme volatility), volume 0.60x
4H: RSI 39.97 (oversold), EMA50 0.082 vs price 0.0536 = -35%, MACD histogram +0.0017, ADX 39.37, VOLUME 5.6% NORMAL (CRITICAL RED FLAG)
1H: RSI 47.93, BBWidth 8.1% (narrow consolidation)

RECENT CANDLES: 00:00 -6.29% rejection, 04:00 +1.96% weak recovery, 08:00 +0.22% with 34M volume (extremely low)

RED FLAGS (3 CRITICAL):
1. VOLUME ANEMIC 5.6% - no buying conviction
2. Multi-TF conflict: 1D bearish, 4H mixed, 1H neutral
3. Bearish rejection candle -6.29% followed by weak recovery

SETUP QUALITY: D (1/10)
R:R < 1.5 calculated from invalidation point`,
      JSON.stringify({
        scenario: 'BEARISH/SIDEWAYS',
        reasoning: 'Volume cực thấp 5.6% = không có sức mua thật. Daily RSI 26.28 = đang bị bán tháo, chưa có reversal confirmation. BBWidth 306% daily = volatility cực cao.',
        confidence: 0.75,
        invalidation_level: 0.062,
        timeframe_candles: 4
      })
    ]);
    console.log('✅ Vote saved to database');
  } catch (error) {
    console.error('❌ Failed to save vote:', error);
  }
  
  // 3. Send Discord notification using postAgentOpinion
  const agentResponse: AgentResponse = {
    agentName: 'Lead Analyst',
    emoji: '🧭',
    model: 'premium',
    vote: 'SKIP',
    confidence: 'HIGH',
    analysis: `⚠️ **RED FLAGS CRITICAL:**
• **Volume chỉ 5.6% normal** — không có sức mua thật
• Daily RSI 26.28 = đang bị bán tháo mạnh
• BBWidth 306% = volatility cực cao
• Nến -6.29% rejection → recovery yếu

📊 **Setup Quality: D (1/10)**
🎯 **Projection:** BEARISH/SIDEWAYS (75% conf)
📍 **Invalidation:** $0.062`,
    latencyMs: 150,
    agentRole: 'lead',
    projection: {
      scenario: 'BEARISH',
      reasoning: 'Volume cực thấp, daily oversold chưa reversal, volatility cao',
      confidence: 0.75,
      invalidation_level: 0.062,
      timeframe_candles: 4
    }
  };
  
  try {
    await discordWebhook.postAgentOpinion(agentResponse, sessionId);
    console.log('✅ Discord notification sent');
  } catch (error) {
    console.error('❌ Failed to send Discord:', error);
  }
  
  console.log('\n📊 [Lead Analyst] Analysis complete!');
  console.log('Vote: SKIP | Confidence: HIGH | Setup Quality: 1/10');
  
  process.exit(0);
}

main().catch(console.error);