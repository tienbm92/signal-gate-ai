"use strict";
/**
 * Test: Prompt AI call bash script để update result
 *
 * Ý tưởng:
 * 1. Prompt yêu cầu AI chạy bash script với arguments
 * 2. AI call bash tool: `bash scripts/update_lead_result.sh --symbol BTCUSDT --direction LONG ...`
 * 3. Script lưu result vào DB
 *
 * Run: npx ts-node backend/tests/test-bash-call.ts
 */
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
const providers_1 = require("../src/core/providers");
const types_1 = require("../src/core/providers/types");
const logger_1 = require("../src/observation/logger");
const path = __importStar(require("path"));
const WORKSPACE_DIR = path.join(__dirname, '../..');
const FREE_MODEL = 'z-ai/glm-4.5';
async function testBashScriptCall() {
    (0, logger_1.logInfo)('[TestBashCall] 🚀 Starting bash script call test...');
    (0, logger_1.logInfo)('[TestBashCall] Model: ' + FREE_MODEL);
    (0, logger_1.logInfo)('[TestBashCall] Workspace: ' + WORKSPACE_DIR);
    const factory = providers_1.ProviderFactory.getInstance(WORKSPACE_DIR);
    try {
        // Initialize providers
        (0, logger_1.logInfo)('[TestBashCall] Initializing providers...');
        await factory.startAll();
        const kiloProvider = factory.get(types_1.PROVIDER_IDS.KILO_ACP);
        if (!kiloProvider) {
            throw new Error('Kilo ACP provider not available');
        }
        // Build prompt that instructs AI to call bash script
        const prompt = `Bạn là AI assistant với quyền chạy bash commands.

YÊU CẦU: Chạy script bash sau để lưu kết quả analysis:

bash scripts/update_lead_result.sh --symbol BTCUSDT --direction LONG --confidence HIGH --target-price 72800 --invalidation 68600 --reasoning "RSI oversold"

Hãy execute lệnh này ngay.`;
        (0, logger_1.logInfo)('[TestBashCall] 📝 Sending prompt to AI...');
        const messages = [{ role: 'user', content: prompt }];
        // Call LLM với tools options để enable bash tool
        const response = await kiloProvider.chat(FREE_MODEL, messages, {
            tools: [{
                    name: 'bash',
                    description: 'Execute bash commands',
                    inputSchema: { type: 'object', properties: { command: { type: 'string' } } }
                }]
        });
        (0, logger_1.logInfo)('[TestBashCall] 📥 Response received:');
        (0, logger_1.logInfo)('[TestBashCall]   Content length: ' + (response.content?.length || 0) + ' chars');
        (0, logger_1.logInfo)('[TestBashCall]   Content:');
        (0, logger_1.logInfo)('[TestBashCall]   ' + (response.content || 'N/A').replace(/\n/g, '\n   '));
        // Check for tool calls
        const hasToolCall = response.toolCalls && response.toolCalls.length > 0;
        (0, logger_1.logInfo)('[TestBashCall]   toolCalls: ' + JSON.stringify(response.toolCalls || []));
        if (hasToolCall) {
            (0, logger_1.logInfo)('[TestBashCall] ✅ AI called a tool!');
        }
        else {
            (0, logger_1.logWarn)('[TestBashCall] ❌ AI did NOT call any tool - just text response');
        }
        (0, logger_1.logInfo)('[TestBashCall] ✅ Test completed');
    }
    catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error);
        (0, logger_1.logError)('[TestBashCall] ❌ Error: ' + errorMsg);
        throw error;
    }
    finally {
        // Cleanup
        (0, logger_1.logInfo)('[TestBashCall] 🧹 Cleaning up...');
        await factory.stopAll();
        (0, logger_1.logInfo)('[TestBashCall] 👋 Done');
    }
}
// Run test
testBashScriptCall()
    .then(() => {
    (0, logger_1.logInfo)('[TestBashCall] 🎉 Test passed!');
    process.exit(0);
})
    .catch((err) => {
    (0, logger_1.logError)('[TestBashCall] 💥 Test failed', err);
    process.exit(1);
});
//# sourceMappingURL=test-bash-call.js.map