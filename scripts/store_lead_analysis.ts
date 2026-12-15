import { Client } from 'pg';

async function storeAnalysis() {
  const client = new Client({
    connectionString: 'postgresql://tienbm:trading2025@localhost:5432/trading_db'
  });
  
  await client.connect();
  
  const result = await client.query(`
    INSERT INTO agent_analyses (
      symbol, timeframe, agent_type, vote, confidence,
      analysis, reasoning, risk_reward_ratio,
      setup_quality, invalidation_distance, projection,
      created_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())
    RETURNING id
  `, [
    'ARIAUSDT',
    '4h',
    'lead_analyst',
    'SHORT',
    'LOW',
    JSON.stringify({
      marketRegime: 'BEAR',
      keyFindings: [
        '1D RSI 79.83 - extreme overbought trong downtrend',
        'Timeframe conflict: 4h bullish alignment vs 1h+1d bearish',
        'Pump & dump pattern với volume spike 99M',
        'Orderbook imbalance 0.60 - trap risk cao'
      ],
      riskFactors: [
        '1D RSI extreme overbought',
        'TF conflict giảm confidence',
        'Orderbook imbalance bullish có thể trap shorts',
        'Volume ratio 4h chỉ 0.74 - không xác nhận sell pressure'
      ],
      contrarianCheck: {
        reasonLong: 'Orderbook imbalance 0.60 bullish, EMA50>EMA200 trên 4h',
        reasonShort: '1D RSI 79.83 overbought, 1D trend BEARISH, higher TF wins'
      }
    }),
    '1D RSI extreme overbought (79.83) trong downtrend là tín hiệu reversal mạnh. Higher timeframe bearish thắng 4h bullish. Pump 17.78% rồi reject -8.35% = distribution. Orderbook imbalance 0.60 bullish là trap risk.',
    1.87,
    6,
    13.8,
    JSON.stringify({
      scenario: 'BEARISH',
      reasoning: '1D RSI overbought trong downtrend thường dẫn đến continuation bearish hoặc reversal. High ADX 73.68 confirms trend strength.',
      confidence: 0.6,
      invalidation_level: 0.475,
      timeframe_candles: 4
    })
  ]);
  
  console.log('✅ Lead Analyst analysis saved to DB, ID:', result.rows[0].id);
  await client.end();
}

storeAnalysis().catch(console.error);