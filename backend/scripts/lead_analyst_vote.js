"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const memoryTools_1 = require("../src/tools/memoryTools");
const discordTools_1 = require("../src/tools/discordTools");
const initDb_1 = require("../src/db/initDb");
const loader_1 = require("../src/config/loader");
const secrets_1 = require("../src/config/secrets");
const path = __importStar(require("path"));
async function main() {
    // Initialize DB
    await (0, initDb_1.initDb)();
    const PROJECT_ROOT = path.resolve(__dirname, '../../');
    const config = (0, loader_1.loadAllConfigs)(path.join(PROJECT_ROOT, 'config'));
    (0, secrets_1.loadSecrets)();
    const memoryTools = new memoryTools_1.MemoryTools();
    const discordTools = new discordTools_1.DiscordTools();
    // Session ID for this signal
    const sessionId = `btcusdt_4h_${Date.now()}`;
    const symbol = 'BTCUSDT';
    // 1. Store Lead Analyst vote
    const voteData = {
        sessionId,
        vote: 'LONG',
        confidence: 'LOW',
        agentRole: 'lead_analyst',
        analysis: `MTF: 1D bullish trend intact, 4H oversold (RSI 38.79), 1H showing bounce signals. MACD histogram turning positive (+14.55). Stochastic oversold (K:29.30). Orderbook bid imbalance 97.6%. Volume extremely weak (0.17) - major concern. Price below EMAs - bearish structure. Setup Quality: 6/10. R:R: 1.1 (below threshold). Recommendation: Limit order at $66,500 with SL $64,500.`,
        projection: {
            scenario: 'BULLISH',
            reasoning: 'Oversold stochastic + MACD histogram turning positive + bid imbalance 97.6% suggest short-term bounce to EMA50 ($68,700)',
            confidence: 0.35,
            invalidation_level: 64500,
            timeframe_candles: 4
        }
    };
    const voteResult = await memoryTools.getTools()[0].execute({
        agentName: 'lead_analyst',
        data: voteData
    });
    console.log('Vote stored:', voteResult);
    // 2. Send Discord message with key insight
    const discordResult = await discordTools.getTools()[0].execute({
        channel: 'discussion',
        priority: 'NORMAL',
        title: '⚠️ BTCUSDT Setup Quality: 6/10 — Volume WEAK',
        content: `**Lead Analyst Analysis (BTCUSDT 4H)**

🎯 **Vote: LONG [LOW confidence]**

📊 **Key Findings:**
- RSI oversold (38.79) + Stochastic K:29.30 → bounce zone
- MACD histogram turning positive (+14.55)
- Orderbook bid imbalance 97.6% → strong buy pressure below
- Price at BB lower band support ($64,674)

🚨 **Major Concerns:**
- **Volume ratio 0.17** → extremely weak, move lacks conviction
- Price below EMA50/EMA200 → bearish structure intact
- R:R = 1.1 < threshold 1.5 → risk not worth reward
- Historical 0% win rate on similar setups

**Recommendation:** WAIT for volume confirmation before entry. Limit order at $66,500 if volume improves. SL: $64,500.

**Invalidation:** Below $64,500 → setup fails.`,
        agentName: 'Lead Analyst',
        symbol: symbol
    });
    console.log('Discord sent:', discordResult);
}
main().catch(console.error);
//# sourceMappingURL=lead_analyst_vote.js.map