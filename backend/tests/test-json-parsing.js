"use strict";
/**
 * Test JSON Parsing Strategies cho Free AI Models
 *
 * Test 4 approaches:
 * 1. Optimized prompt structure
 * 2. Different free models
 * 3. Hybrid parsing (JSON + regex)
 * 4. Multi-turn conversation
 *
 * Run: npx ts-node backend/tests/test-json-parsing.ts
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
const helpers_1 = require("../src/utils/helpers");
const WORKSPACE_DIR = path.join(__dirname, '../..');
// Test data
const QUALIFIED_SYMBOLS = [
    {
        symbol: 'BTCUSDT',
        brief: {
            recentCandles: [{ close: 70000 }],
            indicators: { rsi: 28, adx: 30, volumeRatio: 2.5 }
        },
        score: 8,
        reasoning: 'RSI oversold + volume spike'
    },
    {
        symbol: 'ETHUSDT',
        brief: {
            recentCandles: [{ close: 3500 }],
            indicators: { rsi: 72, adx: 28, volumeRatio: 1.8 }
        },
        score: 7,
        reasoning: 'RSI overbought + strong trend'
    }
];
// ============ PROMPT TEMPLATES ============
/** Prompt 1: Basic (hiện tại) */
function buildBasicPrompt(symbols) {
    const symbolsData = symbols.map((q, i) => `${i + 1}. ${q.symbol} (Score: ${q.score}): Price=${q.brief.recentCandles[0].close}, RSI=${q.brief.indicators.rsi}`).join('\n');
    return `### VAI TRÒ
Bạn là LEAD ANALYST phân tích crypto futures.

### DỮ LIỆU
${symbolsData}

### OUTPUT FORMAT
Trả về JSON array KHÔNG markdown, KHÔNG code block:
[{"symbol": "BTCUSDT", "direction": "LONG", "confidence": "HIGH", "targetPrice": 72000, "invalidationLevel": 68000, "reasoning": "RSI oversold"}]

### YÊU CẦU
- Chỉ trả về JSON array
- reasoning bằng tiếng Việt`;
}
/** Prompt 2: Optimized với delimiters + examples */
function buildOptimizedPrompt(symbols) {
    const symbolsData = symbols.map((q, i) => `${i + 1}. ${q.symbol} (Score: ${q.score}): Price=${q.brief.recentCandles[0].close}, RSI=${q.brief.indicators.rsi}, ADX=${q.brief.indicators.adx}, Vol=${q.brief.indicators.volumeRatio}`).join('\n');
    return `## NHIỆM VỤ
Phân tích ${symbols.length} symbols và trả về kết quả dưới dạng JSON array.

## DỮ LIỆU INPUT
${symbolsData}

## OUTPUT FORMAT (BẮT BUỘC)
Bạn PHẢI trả về EXACTLY một JSON array theo format sau:

\`\`\`json
[
  {
    "symbol": "SYMBOL_NAME",
    "direction": "LONG" hoặc "SHORT",
    "confidence": "HIGH" hoặc "MEDIUM" hoặc "LOW",
    "targetPrice": SỐ,
    "invalidationLevel": SỐ,
    "reasoning": "string tiếng Việt"
  }
]
\`\`\`

## VÍ DỤ CỤ THỂ

Input:
1. BTCUSDT (Score: 8): Price=70000, RSI=28, ADX=30, Vol=2.5

Output:
[{"symbol":"BTCUSDT","direction":"LONG","confidence":"HIGH","targetPrice":72800,"invalidationLevel":68600,"reasoning":"RSI 28 vùng oversold, ADX 30 trend mạnh"}]

Input:
1. ETHUSDT (Score: 7): Price=3500, RSI=72, ADX=28, Vol=1.8

Output:
[{"symbol":"ETHUSDT","direction":"SHORT","confidence":"MEDIUM","targetPrice":3395,"invalidationLevel":3605,"reasoning":"RSI 72 vùng overbought, trend giảm"}]

## QUY TẮC
- RSI < 35 → LONG, RSI > 65 → SHORT
- ADX > 25 → trend mạnh → tăng confidence
- Volume > 2 → breakout
- KHÔNG viết markdown, KHÔNG code block, KHÔNG giải thích thêm
- ONLY JSON array`;
}
/** Prompt 3: Two-turn conversation */
function buildFirstTurnPrompt(symbols) {
    const symbolsData = symbols.map((q, i) => `${i + 1}. ${q.symbol} (Score: ${q.score}): Price=${q.brief.recentCandles[0].close}, RSI=${q.brief.indicators.rsi}`).join('\n');
    return `Phân tích các symbols sau và đưa ra recommendation (direction, confidence, target, invalidation):

${symbolsData}

Hãy phân tích từng symbol và đưa ra kết luận.`;
}
function buildSecondTurnPrompt() {
    return `Giờ hãy format kết quả phân tích trên thành JSON array:
[{"symbol": "...", "direction": "LONG/SHORT", "confidence": "HIGH/MEDIUM/LOW", "targetPrice": số, "invalidationLevel": số, "reasoning": "tiếng Việt"}]

ONLY JSON, không markdown.`;
}
// ============ PARSING FUNCTIONS ============
/** Parse JSON thông thường */
function parseJsonSimple(text) {
    const jsonText = (0, helpers_1.extractJsonFromText)(text);
    if (!jsonText)
        return [];
    return (0, helpers_1.safeJsonParse)(jsonText) || [];
}
/** Hybrid parse: JSON + regex fallbacks */
function parseJsonHybrid(text, symbols) {
    // Try 1: JSON parse
    const jsonResults = parseJsonSimple(text);
    if (jsonResults.length > 0) {
        (0, logger_1.logInfo)('[HybridParse] ✅ JSON parse succeeded');
        return jsonResults;
    }
    (0, logger_1.logWarn)('[HybridParse] JSON parse failed, trying regex...');
    // Try 2: Regex extract patterns
    const results = [];
    // Pattern: symbol direction extraction
    const symbolPattern = /(?:symbol|Symbol)[\s:=]*["']?(\w+)["']?/gi;
    const directionPattern = /(?:direction|Direction)[\s:=]*["']?(LONG|SHORT|Buy|Sell)["']?/gi;
    const confidencePattern = /(?:confidence|Confidence)[\s:=]*["']?(HIGH|MEDIUM|LOW)["']?/gi;
    const targetPattern = /(?:targetPrice|target|Target)[\s:=]*["']?([\d.]+)["']?/gi;
    const invalidationPattern = /(?:invalidationLevel|invalidation|Stop|SL)[\s:=]*["']?([\d.]+)["']?/gi;
    for (let i = 0; i < symbols.length; i++) {
        const symbol = symbols[i].symbol;
        const currentPrice = symbols[i].brief.recentCandles[0].close;
        // Extract direction from text near symbol
        const textNearSymbol = text.substring(Math.max(0, text.indexOf(symbol) - 100), Math.min(text.length, text.indexOf(symbol) + 200));
        let direction = 'LONG';
        if (/SHORT|Sell|bearish|giảm/i.test(textNearSymbol))
            direction = 'SHORT';
        else if (/LONG|Buy|bullish|tăng/i.test(textNearSymbol))
            direction = 'LONG';
        else if (symbols[i].brief.indicators.rsi < 35)
            direction = 'LONG';
        else if (symbols[i].brief.indicators.rsi > 65)
            direction = 'SHORT';
        const targetPrice = direction === 'LONG' ? currentPrice * 1.04 : currentPrice * 0.96;
        const invalidationLevel = direction === 'LONG' ? currentPrice * 0.93 : currentPrice * 1.07;
        results.push({
            symbol,
            direction,
            confidence: 'MEDIUM',
            targetPrice,
            invalidationLevel,
            reasoning: 'Extracted via regex fallback'
        });
    }
    return results;
}
// ============ TEST FUNCTIONS ============
async function testPromptVariations() {
    (0, logger_1.logInfo)('\n========== TEST 1: PROMPT VARIATIONS ==========');
    const factory = providers_1.ProviderFactory.getInstance(WORKSPACE_DIR);
    await factory.startAll();
    const provider = factory.get(types_1.PROVIDER_IDS.KILO_ACP);
    const MODEL = 'z-ai/glm-4.5';
    const prompts = [
        { name: 'Basic', fn: buildBasicPrompt },
        { name: 'Optimized', fn: buildOptimizedPrompt }
    ];
    for (const { name, fn } of prompts) {
        (0, logger_1.logInfo)(`\n--- Testing ${name} Prompt ---`);
        const prompt = fn(QUALIFIED_SYMBOLS);
        try {
            const response = await provider.chat(MODEL, [{ role: 'user', content: prompt }]);
            const content = response.content;
            (0, logger_1.logInfo)(`Response length: ${content?.length || 0} chars`);
            (0, logger_1.logInfo)(`Preview: ${content?.substring(0, 300)}...`);
            // Test simple parse
            const simpleResults = parseJsonSimple(content || '');
            (0, logger_1.logInfo)(`Simple parse results: ${simpleResults.length}`);
            // Test hybrid parse
            const hybridResults = parseJsonHybrid(content || '', QUALIFIED_SYMBOLS);
            (0, logger_1.logInfo)(`Hybrid parse results: ${hybridResults.length}`);
            if (hybridResults.length > 0) {
                (0, logger_1.logInfo)(`First result: ${JSON.stringify(hybridResults[0])}`);
            }
        }
        catch (e) {
            (0, logger_1.logError)(`${name} prompt failed: ${e.message}`);
        }
    }
    await factory.stopAll();
}
async function testModelVariations() {
    (0, logger_1.logInfo)('\n========== TEST 2: MODEL VARIATIONS ==========');
    const factory = providers_1.ProviderFactory.getInstance(WORKSPACE_DIR);
    await factory.startAll();
    const provider = factory.get(types_1.PROVIDER_IDS.KILO_ACP);
    // Free models available on Kilo
    const models = [
        'z-ai/glm-4.5', // GLM 4.5
        'minimax/minimax-m2.1', // MiniMax M2.1 (free)
        'moonshot/kimi-k2', // Kimi K2
    ];
    const prompt = buildOptimizedPrompt(QUALIFIED_SYMBOLS);
    for (const model of models) {
        (0, logger_1.logInfo)(`\n--- Testing Model: ${model} ---`);
        try {
            const response = await provider.chat(model, [{ role: 'user', content: prompt }]);
            const content = response.content;
            (0, logger_1.logInfo)(`Response length: ${content?.length || 0} chars`);
            const results = parseJsonSimple(content || '');
            (0, logger_1.logInfo)(`JSON parse results: ${results.length}`);
            if (results.length > 0) {
                (0, logger_1.logInfo)(`✅ ${model} returned valid JSON!`);
                (0, logger_1.logInfo)(`Results: ${JSON.stringify(results)}`);
            }
            else {
                (0, logger_1.logWarn)(`❌ ${model} did NOT return valid JSON`);
            }
        }
        catch (e) {
            (0, logger_1.logError)(`${model} failed: ${e.message}`);
        }
    }
    await factory.stopAll();
}
async function testMultiTurn() {
    (0, logger_1.logInfo)('\n========== TEST 3: MULTI-TURN CONVERSATION ==========');
    const factory = providers_1.ProviderFactory.getInstance(WORKSPACE_DIR);
    await factory.startAll();
    const provider = factory.get(types_1.PROVIDER_IDS.KILO_ACP);
    const MODEL = 'z-ai/glm-4.5';
    try {
        // Turn 1: Analysis
        (0, logger_1.logInfo)('Turn 1: Analysis prompt...');
        const firstPrompt = buildFirstTurnPrompt(QUALIFIED_SYMBOLS);
        const response1 = await provider.chat(MODEL, [{ role: 'user', content: firstPrompt }]);
        (0, logger_1.logInfo)(`Turn 1 response: ${response1.content?.substring(0, 200)}...`);
        // Wait a bit
        await new Promise(r => setTimeout(r, 1000));
        // Turn 2: Format as JSON
        (0, logger_1.logInfo)('Turn 2: Format as JSON...');
        const secondPrompt = buildSecondTurnPrompt();
        const response2 = await provider.chat(MODEL, [
            { role: 'user', content: firstPrompt },
            { role: 'assistant', content: response1.content },
            { role: 'user', content: secondPrompt }
        ]);
        const content = response2.content;
        (0, logger_1.logInfo)(`Turn 2 response: ${content}`);
        const results = parseJsonSimple(content || '');
        (0, logger_1.logInfo)(`JSON parse results: ${results.length}`);
        if (results.length > 0) {
            (0, logger_1.logInfo)(`✅ Multi-turn succeeded!`);
            (0, logger_1.logInfo)(`Results: ${JSON.stringify(results)}`);
        }
        else {
            (0, logger_1.logWarn)(`❌ Multi-turn did NOT return valid JSON`);
        }
    }
    catch (e) {
        (0, logger_1.logError)(`Multi-turn failed: ${e.message}`);
    }
    await factory.stopAll();
}
// ============ MAIN ============
async function main() {
    (0, logger_1.logInfo)('🚀 Starting JSON Parsing Strategy Tests...\n');
    try {
        await testPromptVariations();
        await testModelVariations();
        await testMultiTurn();
        (0, logger_1.logInfo)('\n✅ All tests completed!\n');
    }
    catch (e) {
        (0, logger_1.logError)('Test suite failed: ' + e.message);
    }
    process.exit(0);
}
main();
//# sourceMappingURL=test-json-parsing.js.map