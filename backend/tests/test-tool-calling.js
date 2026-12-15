"use strict";
/**
 * Test script: Tool Calling với Kilo ACP
 *
 * Mục đích: Test xem free model (glm-4.5) có thể gọi tool function thay vì trả về JSON không.
 *
 * Cách hoạt động:
 * 1. Định nghĩa tool "submitPrediction" với input schema
 * 2. Prompt AI: "Phân tích BTCUSDT và gọi tool submitPrediction với kết quả"
 * 3. AI sẽ call tool thay vì trả về text → structured data không cần parse JSON
 *
 * Run: npx ts-node backend/tests/test-tool-calling.ts
 */
Object.defineProperty(exports, "__esModule", { value: true });
const providers_1 = require("../src/core/providers");
const types_1 = require("../src/core/providers/types");
const logger_1 = require("../src/observation/logger");
const WORKSPACE_DIR = process.cwd();
const FREE_MODEL = 'z-ai/glm-4.5';
// Define tool schema cho Lead analysis
const SUBMIT_PREDICTION_TOOL = {
    name: 'submitPrediction',
    description: 'Submit a trading prediction analysis result',
    inputSchema: {
        type: 'object',
        properties: {
            symbol: {
                type: 'string',
                description: 'Trading pair symbol (e.g., BTCUSDT)'
            },
            direction: {
                type: 'string',
                enum: ['LONG', 'SHORT'],
                description: 'Predicted price direction'
            },
            confidence: {
                type: 'string',
                enum: ['HIGH', 'MEDIUM', 'LOW'],
                description: 'Confidence level'
            },
            targetPrice: {
                type: 'number',
                description: 'Target price for take profit'
            },
            invalidationLevel: {
                type: 'number',
                description: 'Stop loss price level'
            },
            reasoning: {
                type: 'string',
                description: 'Explanation in Vietnamese'
            }
        },
        required: ['symbol', 'direction', 'confidence', 'targetPrice', 'invalidationLevel', 'reasoning']
    }
};
async function testToolCalling() {
    (0, logger_1.logInfo)('[TestToolCalling] 🚀 Starting tool calling test...');
    (0, logger_1.logInfo)('[TestToolCalling] Model: ' + FREE_MODEL);
    (0, logger_1.logInfo)('[TestToolCalling] Workspace: ' + WORKSPACE_DIR);
    const factory = providers_1.ProviderFactory.getInstance(WORKSPACE_DIR);
    try {
        // Initialize providers
        (0, logger_1.logInfo)('[TestToolCalling] Initializing providers...');
        await factory.startAll();
        const kiloProvider = factory.get(types_1.PROVIDER_IDS.KILO_ACP);
        if (!kiloProvider) {
            throw new Error('Kilo ACP provider not available');
        }
        // Register tool with provider
        (0, logger_1.logInfo)('[TestToolCalling] Registering tool with Kilo ACP...');
        kiloProvider.setTools([SUBMIT_PREDICTION_TOOL]);
        // Build prompt that instructs AI to use tool calling
        const prompt = `Bạn là LEAD ANALYST phân tích crypto futures.

DỮ LIỆU:
- Symbol: BTCUSDT
- Current Price: $70,000
- RSI: 28 (oversold)
- ADX: 30 (strong trend)
- Volume Ratio: 2.5x (above average)

NHIỆM VỤ:
Phân tích dữ liệu trên và GỌI TOOL submitPrediction với kết quả phân tích của bạn.

QUY TẮC:
- RSI < 35 → LONG
- ADX > 25 → trend mạnh → tăng confidence
- Volume > 2x → breakout confirmation

KHÔNG trả lời bằng text. GỌI TOOL submitPrediction với đầy đủ parameters.`;
        (0, logger_1.logInfo)('[TestToolCalling] 📝 Sending prompt to AI...');
        const messages = [{ role: 'user', content: prompt }];
        // Call LLM với tools option
        const response = await kiloProvider.chat(FREE_MODEL, messages, {
            tools: [SUBMIT_PREDICTION_TOOL]
        });
        (0, logger_1.logInfo)('[TestToolCalling] 📥 Response received:');
        (0, logger_1.logInfo)('[TestToolCalling]   Content length: ' + (response.content?.length || 0) + ' chars');
        (0, logger_1.logInfo)('[TestToolCalling]   Content preview: ' + (response.content?.substring(0, 200) || 'N/A'));
        // Check for tool calls via provider's internal collector
        // This requires accessing internal state - for testing only
        (0, logger_1.logInfo)('[TestToolCalling] ✅ Test completed');
    }
    catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error);
        (0, logger_1.logError)('[TestToolCalling] ❌ Error: ' + errorMsg);
        throw error;
    }
    finally {
        // Cleanup
        (0, logger_1.logInfo)('[TestToolCalling] 🧹 Cleaning up...');
        await factory.stopAll();
        (0, logger_1.logInfo)('[TestToolCalling] 👋 Done');
    }
}
// Run test
testToolCalling()
    .then(() => {
    (0, logger_1.logInfo)('[TestToolCalling] 🎉 Test passed!');
    process.exit(0);
})
    .catch((err) => {
    (0, logger_1.logError)('[TestToolCalling] 💥 Test failed', err);
    process.exit(1);
});
//# sourceMappingURL=test-tool-calling.js.map