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

import { ProviderFactory } from '../src/core/providers';
import { PROVIDER_IDS } from '../src/core/providers/types';
import { logInfo, logWarn, logError } from '../src/observation/logger';
import * as path from 'path';

const WORKSPACE_DIR = path.join(__dirname, '../..');
const FREE_MODEL = 'z-ai/glm-4.5';

async function testBashScriptCall() {
    logInfo('[TestBashCall] 🚀 Starting bash script call test...');
    logInfo('[TestBashCall] Model: ' + FREE_MODEL);
    logInfo('[TestBashCall] Workspace: ' + WORKSPACE_DIR);

    const factory = ProviderFactory.getInstance(WORKSPACE_DIR);

    try {
        // Initialize providers
        logInfo('[TestBashCall] Initializing providers...');
        await factory.startAll();

        const kiloProvider = factory.get(PROVIDER_IDS.KILO_ACP);
        if (!kiloProvider) {
            throw new Error('Kilo ACP provider not available');
        }

        // Build prompt that instructs AI to call bash script
        const prompt = `Bạn là AI assistant với quyền chạy bash commands.

YÊU CẦU: Chạy script bash sau để lưu kết quả analysis:

bash scripts/update_lead_result.sh --symbol BTCUSDT --direction LONG --confidence HIGH --target-price 72800 --invalidation 68600 --reasoning "RSI oversold"

Hãy execute lệnh này ngay.`;

        logInfo('[TestBashCall] 📝 Sending prompt to AI...');
        const messages = [{ role: 'user', content: prompt }];

        // Call LLM với tools options để enable bash tool
        const response = await (kiloProvider as any).chat(FREE_MODEL, messages, {
            tools: [{
                name: 'bash',
                description: 'Execute bash commands',
                inputSchema: { type: 'object', properties: { command: { type: 'string' } } }
            }]
        });

        logInfo('[TestBashCall] 📥 Response received:');
        logInfo('[TestBashCall]   Content length: ' + (response.content?.length || 0) + ' chars');
        logInfo('[TestBashCall]   Content:');
        logInfo('[TestBashCall]   ' + (response.content || 'N/A').replace(/\n/g, '\n   '));

        // Check for tool calls
        const hasToolCall = response.toolCalls && response.toolCalls.length > 0;
        logInfo('[TestBashCall]   toolCalls: ' + JSON.stringify(response.toolCalls || []));

        if (hasToolCall) {
            logInfo('[TestBashCall] ✅ AI called a tool!');
        } else {
            logWarn('[TestBashCall] ❌ AI did NOT call any tool - just text response');
        }

        logInfo('[TestBashCall] ✅ Test completed');

    } catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error);
        logError('[TestBashCall] ❌ Error: ' + errorMsg);
        throw error;
    } finally {
        // Cleanup
        logInfo('[TestBashCall] 🧹 Cleaning up...');
        await factory.stopAll();
        logInfo('[TestBashCall] 👋 Done');
    }
}

// Run test
testBashScriptCall()
    .then(() => {
        logInfo('[TestBashCall] 🎉 Test passed!');
        process.exit(0);
    })
    .catch((err) => {
        logError('[TestBashCall] 💥 Test failed', err);
        process.exit(1);
    });
