import { db } from '../src/lib/db';

async function main() {
  await db('agent_votes').insert({
    agent: 'lead_analyst',
    symbol: 'NIGHTUSDT',
    timeframe: '4h',
    vote: 'SKIP',
    confidence: 'HIGH',
    analysis: 'TF conflict nghiêm trọng (1D bullish yếu vs 1H bearish mạnh ADX 47). Overbought RSI 67.85 + Stoch 77/82. Volume ratio 0.39 không xác nhận breakout. EMA structure bearish (EMA50 < EMA200). Setup C score 3.2/10.',
    reasoning: 'Multi-timeframe conflict + overbought + weak volume + bearish EMA structure = high risk setup. Waiting for pullback.',
    risk_reward_ratio: 1.8,
    setup_quality: 3.2,
    invalidation_distance: 5.0,
    created_at: new Date()
  });
  console.log('Vote saved to database');
  process.exit(0);
}

main();