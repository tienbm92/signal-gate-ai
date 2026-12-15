/**
 * Discord Webhook — Gửi thông báo lên Discord
 *
 * Mỗi AI agent gửi message với tên + emoji riêng (Discord webhook username).
 * Nội dung ưu tiên Tiếng Việt, dễ hiểu cho người đọc.
 *
 * Channel routing:
 *   - signals    → Quyết định trade cuối cùng, kết quả lọc
 *   - discussion → Ý kiến agent, bỏ phiếu, thảo luận nội bộ
 *   - monitor    → Cảnh báo vị thế, PnL
 *   - errors     → Lỗi hệ thống, API failures
 */

import type { DiscordConfig } from '../types/config';
import type { AgentResponse, GateOutput, TradeDecision } from '../types/agent';
import type { PositionEvalResult } from '../agents/leadAnalyst';
import { logInfo, logWarn, logError } from './logger';

interface DiscordEmbed {
    title: string;
    description: string;
    color: number;
    fields?: Array<{ name: string; value: string; inline?: boolean }>;
    footer?: { text: string };
    timestamp?: string;
}

/** Màu theo hướng vote */
const VOTE_COLORS = {
    LONG: 0x00ff00,   // Xanh — mua
    SHORT: 0xff0000,  // Đỏ — bán
    SKIP: 0x888888,   // Xám — bỏ qua
} as const;

/** Màu theo điểm Gate */
function gateColor(score: number): number {
    if (score >= 8) { return 0xff0000; }
    if (score >= 5) { return 0xffaa00; }
    return 0x888888;
}

/** Lọc tool_call blocks khỏi text — để hiển thị Discord cho human */
function filterToolCalls(text: string): string {
    if (!text) { return ''; }
    let filtered = text.replace(/```tool_call[\s\S]*?```/g, '');
    filtered = filtered.replace(/\{"name":\s*"[^}]+\}/g, '');
    return filtered.trim();
}

/** Dịch vote sang tiếng Việt */
function voteLabel(vote: string): string {
    if (vote === 'LONG') { return '🟢 MUA (LONG)'; }
    if (vote === 'SHORT') { return '🔴 BÁN (SHORT)'; }
    return '⚪ BỎ QUA';
}

/** Dịch confidence sang tiếng Việt */
function confidenceLabel(c: string): string {
    if (c === 'HIGH') { return '🔥 Rất tin tưởng'; }
    if (c === 'MEDIUM') { return '⚡ Tin tưởng vừa'; }
    return '💤 Ít tin tưởng';
}

/** Dịch path sang tiếng Việt */
function pathLabel(path: string): string {
    if (path === 'PREMIUM') { return '⭐ Cao cấp (6 chuyên gia + Lead)'; }
    if (path === 'BASIC') { return '📋 Cơ bản (3 chuyên gia)'; }
    return '⏭️ Bỏ qua';
}

/**
 * Discord rate limit: 30 req/60s per webhook.
 * Dùng queue để throttle, tự retry khi nhận 429.
 */
const DISCORD_WINDOW_MS = 60_000;
const DISCORD_MAX_PER_WINDOW = 25; // buffer dưới 30
const DISCORD_MAX_RETRIES = 2;

export class DiscordWebhook {
    private config: DiscordConfig;
    /** Timestamps của các lần gửi gần đây (sliding window) */
    private sendTimestamps: number[] = [];

    /**
     * [ANTI-NOISE] Stateful tracking
     * Key: symbol_alertType (e.g. BTCUSDT_rsi_reversal)
     * Value: timestamp of last notification
     */
    private sentAlerts: Map<string, number> = new Map();
    /** Key: symbol | Value: last notified PnL Pct (dùng để detect jumps) */
    private lastNotifiedPnL: Map<string, number> = new Map();

    // Cooldowns (milliseconds)
    private static readonly ALERT_DEDUPE_MS = 60 * 60 * 1000;
    private static readonly PNL_JUMP_THRESHOLD = 0.3;

    constructor(config: DiscordConfig) {
        this.config = config;
    }

    get enabled(): boolean {
        const h = this.config.webhooks;
        return this.config.enabled && !!(h.signals || h.discussion || h.monitor || h.errors);
    }

    // ────────────────────────────────────────────────────────
    // Channel helpers
    // ────────────────────────────────────────────────────────

    private get discussionUrl(): string {
        return this.config.webhooks.discussion || this.config.webhooks.signals;
    }

    private get monitorUrl(): string {
        return this.config.webhooks.monitor || this.config.webhooks.signals;
    }

    private get tradeSignalsUrl(): string {
        return this.config.webhooks.trade_signals || this.config.webhooks.signals;
    }

    // ────────────────────────────────────────────────────────
    // Phiên phân tích — bắt đầu / kết thúc
    // ────────────────────────────────────────────────────────

    async postSessionStart(symbol: string, sessionId: string, path: string): Promise<void> {
        if (!this.enabled) { return; }
        logInfo(`[Discord] postSessionStart: ${symbol} path=${path} (session=${sessionId.slice(-8)})`);
        const embed: DiscordEmbed = {
            title: `📡 Bắt đầu phân tích: ${symbol}`,
            description: [
                `🔀 Luồng đánh giá: **${pathLabel(path)}**`,
                `Các chuyên gia AI sẽ phân tích và đưa ý kiến bên dưới.`,
                `\`Phiên: ${sessionId}\``,
            ].join('\n'),
            color: 0x5865f2,
            timestamp: new Date().toISOString(),
        };
        await this.send(this.discussionUrl, {
            username: '📡 Signal Gate AI',
            embeds: [embed],
        });
    }

    async postSessionEnd(symbol: string, sessionId: string, result: string): Promise<void> {
        if (!this.enabled) { return; }
        const embed: DiscordEmbed = {
            title: `✅ Kết thúc phân tích: ${symbol}`,
            description: `📌 Kết quả: **${result}**\n\`Phiên: ${sessionId}\``,
            color: 0x57f287,
            timestamp: new Date().toISOString(),
        };
        await this.send(this.discussionUrl, {
            username: '📡 Signal Gate AI',
            embeds: [embed],
        });
    }

    // ────────────────────────────────────────────────────────
    // Gate Agent → kênh discussion
    // ────────────────────────────────────────────────────────

    async postGateResult(gate: GateOutput, symbol: string, sessionId: string): Promise<void> {
        if (!this.enabled) { return; }

        const isSkip = gate.path === 'SKIP';
        const title = isSkip
            ? `⏭️ Bỏ qua ${symbol} — Điểm ${gate.score}/10`
            : `🚦 Đánh giá ${symbol} — Điểm ${gate.score}/10`;

        const cleanReason = filterToolCalls(gate.reason);

        const embed: DiscordEmbed = {
            title,
            description: [
                `📝 **Nhận xét**: ${cleanReason || 'Không có nhận xét'}`,
                ``,
                `Luồng xử lý: **${pathLabel(gate.path)}**`,
            ].join('\n'),
            color: gateColor(gate.score),
            fields: [
                { name: '📊 Điểm', value: `**${gate.score}**/10`, inline: true },
                { name: '🧭 Xu hướng gợi ý', value: gate.suggestedBias, inline: true },
                { name: '⚡ Mức ưu tiên', value: gate.priority, inline: true },
            ],
            footer: { text: `Phiên: ${sessionId}` },
            timestamp: new Date().toISOString(),
        };

        await this.send(this.discussionUrl, {
            username: '🚦 Trọng tài (Gate)',
            embeds: [embed],
        });
    }

    // ────────────────────────────────────────────────────────
    // Ý kiến chuyên gia → kênh discussion
    // ────────────────────────────────────────────────────────

    async postAgentOpinion(agent: AgentResponse, sessionId: string): Promise<void> {
        if (!this.enabled) { return; }
        logInfo(`[Discord] postAgentOpinion: ${agent.agentName} → ${agent.vote} (session=${sessionId.slice(-8)})`);
        const color = VOTE_COLORS[agent.vote] ?? 0x888888;

        const cleanAnalysis = filterToolCalls(agent.analysis || '').slice(0, 1000);

        const embed: DiscordEmbed = {
            title: `${voteLabel(agent.vote)} — ${confidenceLabel(agent.confidence)}`,
            description: [
                `**Phân tích:**`,
                cleanAnalysis || 'Không có phân tích chi tiết',
            ].join('\n'),
            color,
            fields: [
                { name: '🤖 Model', value: agent.model, inline: true },
                { name: '⏱️ Thời gian xử lý', value: `${agent.latencyMs}ms`, inline: true },
            ],
            footer: { text: `Phiên: ${sessionId}` },
            timestamp: new Date().toISOString(),
        };
        await this.send(this.discussionUrl, {
            username: `${agent.emoji} ${agent.agentName}`,
            embeds: [embed],
        });
    }

    /**
     * Post AI agent message to discussion channel.
     * Dùng khi AI agents gọi discord_post_message tool — không cần AgentResponse format.
     */
    async postAiAgentMessage(
        symbol: string,
        agentName: string,
        agentEmoji: string,
        title: string,
        content: string,
        priority: 'CRITICAL' | 'NORMAL' | 'LOW' = 'NORMAL',
    ): Promise<void> {
        if (!this.enabled) { return; }
        logInfo(`[Discord] postAiAgentMessage: ${agentName} → ${title.substring(0, 50)}... (symbol=${symbol})`);

        const emoji = priority === 'CRITICAL' ? '🚨' : priority === 'NORMAL' ? '📢' : '📝';
        const formattedContent = `${emoji} **${title}**\n\n${content}`;

        await this.send(this.discussionUrl, {
            username: `${agentEmoji} ${agentName}`,
            content: formattedContent,
        });
    }

    // ────────────────────────────────────────────────────────
    // Gửi AI Prompt + Response lên kênh signals
    // ────────────────────────────────────────────────────────

    async postAIConversation(
        phase: string,
        model: string,
        prompt: string,
        response: string,
        symbols?: string[],
        latencyMs?: number,
    ): Promise<void> {
        if (!this.enabled) { return; }

        const symbolsText = symbols && symbols.length > 0 ? symbols.join(', ') : 'N/A';
        const latencyText = latencyMs ? `${latencyMs}ms` : 'N/A';

        const sanitizeForDiscord = (text: string): string => {
            return text.replace(/[ --]/g, '');
        };

        const MAX_FIELD_CHARS = 900;
        const truncatedPrompt = sanitizeForDiscord(
            prompt.length > MAX_FIELD_CHARS
                ? prompt.substring(0, MAX_FIELD_CHARS) + '\n\n... (truncated)'
                : prompt
        );
        const truncatedResponse = sanitizeForDiscord(
            response.length > MAX_FIELD_CHARS
                ? response.substring(0, MAX_FIELD_CHARS) + '\n\n... (truncated)'
                : response
        );

        const promptValue = `\`\`\`text\n${truncatedPrompt}\n\`\`\``;
        const responseValue = `\`\`\`text\n${truncatedResponse}\n\`\`\``;

        const embed: DiscordEmbed = {
            title: `🤖 AI Conversation: ${phase}`,
            description: [
                `**Model:** \`${model}\``,
                `**Symbols:** ${symbolsText}`,
                `**Latency:** ${latencyText}`,
                `**Response Length:** ${response.length} chars`,
            ].join('\n'),
            color: 0x5865f2,
            fields: [
                {
                    name: '📝 Prompt',
                    value: promptValue.length > 1024 ? promptValue.substring(0, 1021) + '...' : promptValue,
                    inline: false,
                },
                {
                    name: '💬 Response',
                    value: responseValue.length > 1024 ? responseValue.substring(0, 1021) + '...' : responseValue,
                    inline: false,
                },
            ],
            footer: { text: `${phase} • ${model}` },
        };

        const url = this.config.webhooks.signals || this.config.webhooks.discussion;
        if (url) {
            logInfo(`[Discord] postAIConversation: ${phase} → ${model} (${response.length} chars)`);
            await this.send(url, {
                username: '🤖 Signal Gate AI — Debug',
                embeds: [embed],
            });
        } else {
            logWarn('[Discord] No signals/discussion webhook configured — skipping AI conversation');
        }
    }

    // ────────────────────────────────────────────────────────
    // Bảng tổng hợp bỏ phiếu → kênh discussion
    // ────────────────────────────────────────────────────────

    async postVotingSummary(
        symbol: string,
        sessionId: string,
        votes: AgentResponse[],
        finalAction: string,
        consensusPct: number,
    ): Promise<void> {
        if (!this.enabled) { return; }

        const voteLines = votes.map(v => {
            const icon = v.vote === 'LONG' ? '🟢' : v.vote === 'SHORT' ? '🔴' : '⚪';
            const conf = v.confidence === 'HIGH' ? '🔥' : v.confidence === 'MEDIUM' ? '⚡' : '💤';
            return `${v.emoji} **${v.agentName}** → ${icon} ${v.vote} ${conf}`;
        });

        const longCount = votes.filter(v => v.vote === 'LONG').length;
        const shortCount = votes.filter(v => v.vote === 'SHORT').length;
        const skipCount = votes.filter(v => v.vote === 'SKIP').length;
        const total = votes.length;

        const actionVi = finalAction === 'LONG' ? '🟢 MUA (LONG)'
            : finalAction === 'SHORT' ? '🔴 BÁN (SHORT)'
                : '⚪ BỎ QUA';

        const embed: DiscordEmbed = {
            title: `📊 Kết quả bỏ phiếu: ${symbol}`,
            description: [
                `**Phiếu từng chuyên gia:**`,
                ...voteLines,
                ``,
                `📌 **Quyết định cuối: ${actionVi}** — Đồng thuận ${consensusPct.toFixed(0)}%`,
            ].join('\n'),
            color: finalAction === 'LONG' ? 0x00ff00 : finalAction === 'SHORT' ? 0xff0000 : 0x888888,
            fields: [
                { name: '🟢 Phiếu MUA', value: `${longCount}/${total}`, inline: true },
                { name: '🔴 Phiếu BÁN', value: `${shortCount}/${total}`, inline: true },
                { name: '⚪ Bỏ qua', value: `${skipCount}/${total}`, inline: true },
                { name: '📈 Tỉ lệ đồng thuận', value: `**${consensusPct.toFixed(0)}%**`, inline: true },
            ],
            footer: { text: `Phiên: ${sessionId}` },
            timestamp: new Date().toISOString(),
        };
        await this.send(this.discussionUrl, {
            username: '🎯 Tổng chỉ huy',
            embeds: [embed],
        });
    }

    // ────────────────────────────────────────────────────────
    // Quyết định giao dịch → kênh signals
    // ────────────────────────────────────────────────────────

    async postTradeDecision(decision: TradeDecision, executionStatus: 'executed' | 'manual' | 'failed' = 'manual'): Promise<void> {
        if (!this.enabled) { return; }
        const isLong = decision.action === 'LONG';
        const rr = decision.stopLoss !== 0
            ? Math.abs(decision.takeProfit - decision.entry) / Math.abs(decision.entry - decision.stopLoss)
            : 0;

        const sideVi = isLong ? '🟢 MUA (LONG)' : '🔴 BÁN (SHORT)';

        const statusLabel = executionStatus === 'executed'
            ? '✅ ĐÃ VÀO LỆNH'
            : executionStatus === 'failed'
                ? '❌ VÀO LỆNH THẤT BẠI — CẦN THỦ CÔNG'
                : '📋 GỢI Ý — CHƯA VÀO LỆNH (manual mode)';

        const embed: DiscordEmbed = {
            title: `${sideVi} — ${decision.symbol}`,
            description: [
                `**${statusLabel}**`,
                `📊 Đồng thuận: **${decision.consensusPct}%** | Tin tưởng: **${decision.confidence}**`,
                `📐 Tỉ lệ Lời:Lỗ = **1:${rr.toFixed(1)}**`,
            ].join('\n'),
            color: executionStatus === 'executed' ? (isLong ? 0x00ff00 : 0xff0000)
                : executionStatus === 'failed' ? 0xff6600
                    : 0xffaa00,
            fields: [
                { name: '💰 Giá vào lệnh', value: `\`${decision.entry}\``, inline: true },
                { name: '🛑 Cắt lỗ (SL)', value: `\`${decision.stopLoss}\``, inline: true },
                { name: '🎯 Chốt lời (TP)', value: `\`${decision.takeProfit}\``, inline: true },
                { name: '📦 Khối lượng', value: `\`${decision.quantity}\``, inline: true },
                { name: '⚡ Đòn bẩy', value: `${decision.leverage}x`, inline: true },
            ],
            footer: { text: `Phiên: ${decision.sessionId}` },
            timestamp: new Date().toISOString(),
        };
        await this.send(this.config.webhooks.signals, {
            username: '🎯 Tổng chỉ huy',
            embeds: [embed],
        });
    }

    // ────────────────────────────────────────────────────────
    // Trade Signal → kênh riêng cho bên thứ 3
    // ────────────────────────────────────────────────────────

    async postTradeSignal(
        decision: TradeDecision,
        executionStatus: 'executed' | 'manual' | 'failed' | 'pending' | 'filled',
    ): Promise<void> {
        if (!this.config.enabled || !this.tradeSignalsUrl) { return; }

        const isLong = decision.action === 'LONG';
        const rr = decision.stopLoss !== 0
            ? Math.abs(decision.takeProfit - decision.entry) / Math.abs(decision.entry - decision.stopLoss)
            : 0;

        const statusEmoji = executionStatus === 'executed' ? '✅'
            : executionStatus === 'pending' ? '⏳'
                : executionStatus === 'filled' ? '🎯'
                    : executionStatus === 'failed' ? '❌' : '📋';
        const statusLabel = executionStatus === 'executed' ? 'ĐÃ VÀO LỆNH'
            : executionStatus === 'pending' ? 'ĐANG VÀO LỆNH...'
                : executionStatus === 'filled' ? 'LIMIT ORDER ĐÃ KHỚP'
                    : executionStatus === 'failed' ? 'EXECUTION FAILED' : 'GỢI Ý (chưa vào lệnh)';

        const embed: DiscordEmbed = {
            title: `${isLong ? '🟢' : '🔴'} ${decision.action} ${decision.symbol}`,
            description: [
                `**${statusEmoji} ${statusLabel}**`,
                '',
                `> Loại lệnh: **${decision.orderType?.toUpperCase() ?? 'MARKET'}**${decision.limitPrice ? ` @ ${decision.limitPrice}` : ''}`,
            ].join('\n'),
            color: isLong ? 0x00ff00 : 0xff0000,
            fields: [
                { name: 'Entry', value: `\`${decision.entry}\``, inline: true },
                { name: 'Stop Loss', value: `\`${decision.stopLoss}\``, inline: true },
                { name: 'Take Profit', value: `\`${decision.takeProfit}\``, inline: true },
                { name: 'Leverage', value: `${decision.leverage}x`, inline: true },
                { name: 'R:R', value: `1:${rr.toFixed(1)}`, inline: true },
                { name: 'Consensus', value: `${decision.consensusPct.toFixed(0)}%`, inline: true },
                { name: 'Confidence', value: decision.confidence, inline: true },
            ],
            footer: { text: `Signal Gate AI | ${decision.sessionId}` },
            timestamp: new Date().toISOString(),
        };

        await this.send(this.tradeSignalsUrl, {
            username: '📡 Trade Signal',
            embeds: [embed],
        });
    }

    // ────────────────────────────────────────────────────────
    // FINAL DECISION → kênh discussion
    // ────────────────────────────────────────────────────────

    async postFinalDecision(
        symbol: string,
        sessionId: string,
        votes: AgentResponse[],
        votingResult: { agreementPct: number; action: string } | null,
        decision: {
            action: string;
            orderType?: string;
            entryPrice?: number;
            limitPrice?: number;
            stopLoss?: number;
            takeProfit?: number;
            leverage?: number;
            confidence?: string;
            reasoning?: string;
            consensusPct?: number;
        }
    ): Promise<void> {
        if (!this.enabled) { return; }

        const voteLines = votes.map(v => {
            const icon = v.vote === 'LONG' ? '🟢' : v.vote === 'SHORT' ? '🔴' : '⚪';
            const conf = v.confidence === 'HIGH' ? '🔥' : v.confidence === 'MEDIUM' ? '⚡' : '💤';
            return `${v.emoji} **${v.agentName}** → ${icon} ${v.vote} ${conf}`;
        });

        const longCount = votes.filter(v => v.vote === 'LONG').length;
        const shortCount = votes.filter(v => v.vote === 'SHORT').length;
        const skipCount = votes.filter(v => v.vote === 'SKIP').length;
        const total = votes.length;

        const actionVi = decision.action === 'LONG' ? '🟢 MUA (LONG)'
            : decision.action === 'SHORT' ? '🔴 BÁN (SHORT)'
                : '⚪ BỎ QUA';

        const orderTypeDisplay = decision.orderType === 'limit' && decision.limitPrice
            ? `LIMIT @ ${decision.limitPrice}`
            : decision.orderType?.toUpperCase() || 'MARKET';

        const embed: DiscordEmbed = {
            title: `🎯 QUYẾT ĐỊNH CUỐI: ${symbol}`,
            description: [
                `**Orchestrator chốt**: ${actionVi}`,
                ``,
                `**📊 Voting Summary:**`,
                ...voteLines,
                ``,
                `**📌 Chi tiết lệnh:**`,
                `- Loại: ${orderTypeDisplay}`,
                `- Entry: \`${decision.entryPrice}\``,
                `- SL: \`${decision.stopLoss}\``,
                `- TP: \`${decision.takeProfit}\``,
                `- Leverage: ${decision.leverage}x`,
                `- Confidence: ${decision.confidence}`,
                `- Consensus: ${votingResult?.agreementPct.toFixed(0) || decision.consensusPct?.toFixed(0) || 0}%`,
                ``,
                `**🧠 Lý do Orchestrator:**`,
                `> ${decision.reasoning?.slice(0, 500) || 'Không có'}...`,
            ].join('\n'),
            color: decision.action === 'LONG' ? 0x00ff00 : decision.action === 'SHORT' ? 0xff0000 : 0x888888,
            fields: [
                { name: '🟢 Phiếu MUA', value: `${longCount}/${total}`, inline: true },
                { name: '🔴 Phiếu BÁN', value: `${shortCount}/${total}`, inline: true },
                { name: '⚪ Bỏ qua', value: `${skipCount}/${total}`, inline: true },
                { name: '📈 R:R', value: decision.stopLoss ? `1:${Math.abs((decision.takeProfit! - decision.entryPrice!) / (decision.entryPrice! - decision.stopLoss)).toFixed(1)}` : 'N/A', inline: true },
            ],
            footer: { text: `Phiên: ${sessionId} | Orchestrator Final` },
            timestamp: new Date().toISOString(),
        };

        await this.send(this.discussionUrl, {
            username: '🎯 Tổng chỉ huy',
            embeds: [embed],
        });
    }

    // ────────────────────────────────────────────────────────
    // Lỗi hệ thống → kênh errors
    // ────────────────────────────────────────────────────────

    async postError(title: string, error: string): Promise<void> {
        if (!this.config.enabled || !this.config.webhooks.errors) { return; }
        const embed: DiscordEmbed = {
            title: `❌ Lỗi: ${title}`,
            description: `\`\`\`\n${(error || '').slice(0, 1900)}\n\`\`\``,
            color: 0xff0000,
            timestamp: new Date().toISOString(),
        };
        await this.send(this.config.webhooks.errors, {
            username: '🚨 Cảnh báo lỗi',
            embeds: [embed],
        });
    }

    async postModelMismatchAlert(
        agentId: string,
        expectedModel: string,
        actualModel: string,
        provider: string,
        severity: 'warning' | 'critical' = 'critical'
    ): Promise<void> {
        if (!this.config.enabled || !this.config.webhooks.errors) { return; }

        const severityIcon = severity === 'critical' ? '🚨' : '⚠️';
        const color = severity === 'critical' ? 0xff0000 : 0xffaa00;

        const embed: DiscordEmbed = {
            title: `${severityIcon} MODEL MISMATCH: ${agentId}`,
            description: [
                `**Agent**: ${agentId}`,
                `**Expected**: \`${expectedModel}\``,
                `**Actual**: \`${actualModel}\``,
                `**Provider**: ${provider}`,
                `**Severity**: ${severity.toUpperCase()}`,
                '',
                severity === 'critical'
                    ? '⛔ **PREMIUM REQUEST CÓ THỂ BỊ LÃNG PHÍ!**'
                    : '⚡ Kiểm tra config để đảm bảo đúng model',
            ].join('\n'),
            color,
            timestamp: new Date().toISOString(),
        };

        await this.send(this.config.webhooks.errors, {
            username: '🔍 Model Validator',
            embeds: [embed],
        });
    }

    async postPreFlightBlocked(
        symbol: string,
        decision: { action: string; entry?: number; stopLoss?: number; takeProfit?: number; leverage?: number },
        blockedReason: string,
        checks: Array<{ name: string; passed: boolean; message: string }>
    ): Promise<void> {
        if (!this.config.enabled || !this.config.webhooks.errors) { return; }

        const actionIcon = decision.action === 'LONG' ? '🟢' : decision.action === 'SHORT' ? '🔴' : '⚪';
        const failedChecks = checks.filter(c => !c.passed);

        const embed: DiscordEmbed = {
            title: `${actionIcon} 🛑 PreFlight BLOCKED: ${symbol}`,
            description: [
                `**Decision**: ${decision.action}`,
                `**Reason**: ${blockedReason}`,
                '',
                failedChecks.length > 0 ? '**Failed Checks:**' : '**Checks:**',
                ...failedChecks.map(c => `❌ ${c.name}: ${c.message}`),
            ].join('\n'),
            color: 0xff6600,
            fields: [],
            footer: { text: `PreFlight Safety Check | ${symbol}` },
            timestamp: new Date().toISOString(),
        };

        if (decision.entry) {
            embed.fields?.push({ name: 'Entry', value: `\`${decision.entry}\``, inline: true });
        }
        if (decision.stopLoss) {
            embed.fields?.push({ name: 'Stop Loss', value: `\`${decision.stopLoss}\``, inline: true });
        }
        if (decision.takeProfit) {
            embed.fields?.push({ name: 'Take Profit', value: `\`${decision.takeProfit}\``, inline: true });
        }
        if (decision.leverage) {
            embed.fields?.push({ name: 'Leverage', value: `${decision.leverage}x`, inline: true });
        }

        await this.send(this.config.webhooks.errors, {
            username: '🛡️ PreFlight Safety',
            embeds: [embed],
        });
    }

    async postSystemAlert(message: string, severity: 'warning' | 'critical' = 'critical'): Promise<void> {
        if (!this.config.enabled || !this.config.webhooks.errors) { return; }

        const severityIcon = severity === 'critical' ? '🚨' : '⚠️';
        const color = severity === 'critical' ? 0xff0000 : 0xffaa00;

        const embed: DiscordEmbed = {
            title: `${severityIcon} SYSTEM ALERT`,
            description: message,
            color,
            timestamp: new Date().toISOString(),
        };

        await this.send(this.config.webhooks.errors, {
            username: '🚨 System Alert',
            embeds: [embed],
        });
    }

    async postSystemReady(config: any): Promise<void> {
        try {
            if (!this.enabled || !this.config.webhooks.signals) { return; }

            if (this.config.webhooks.signals.includes('YOUR_DISCORD_WEBHOOK_URL')) {
                logWarn('[Discord] Bỏ qua thông báo startup do chưa cấu hình Webhook URL (signals)');
                return;
            }

            const embed: DiscordEmbed = {
                title: `🚀 Hệ thống Signal Gate AI đã sẵn sàng`,
                description: [
                    `Sàn: **${config.exchange?.name?.toUpperCase() || 'UNKNOWN'}**`,
                    `Chế độ: **${config.exchange?.testnet ? 'TESTNET (An toàn)' : '⚠️ MAINNET (Tiền thật)'}**`,
                    `Thực thi: **${config.trading?.execution?.mode || 'manual'}**`,
                    `Giới hạn: **${config.trading?.execution?.safety?.maxOpenPositions || 0} lệnh mở** | **SL bắt buộc: ${config.trading?.execution?.safety?.stopLossRequired ? 'CÓ' : 'KHÔNG'}**`,
                    `\`Phiên khởi động: ${new Date().toISOString()}\``,
                ].join('\n'),
                color: 0x00ff00,
                timestamp: new Date().toISOString(),
            };

            await this.send(this.config.webhooks.signals, {
                username: '⚙️ Hệ thống',
                embeds: [embed],
            });
            logInfo('[Discord] Đã gửi thông báo hệ thống sẵn sàng');
        } catch (err) {
            logError('[Discord] Lỗi khi gửi thông báo startup', err);
        }
    }

    // ────────────────────────────────────────────────────────
    // AI Position Evaluation → kênh monitor
    // ────────────────────────────────────────────────────────

    async postPositionEval(
        results: PositionEvalResult[],
        triggerReasons: string[] = [],
    ): Promise<void> {
        if (!this.config.enabled || !this.monitorUrl) { return; }
        if (results.length === 0) { return; }

        const actionResults = results.filter(r => r.recommendation !== 'KEEP');

        const fields = actionResults.map(r => {
            const sideVi = r.side === 'LONG' ? 'MUA' : 'BÁN';
            return {
                name: `${r.recommendation === 'KEEP' ? '✅' : '🔴'} ${r.symbol} (${sideVi})`,
                value: `**${r.recommendation}** — ${(r.reasoning || '').slice(0, 150)}`,
                inline: false,
            };
        });

        const keepCount = results.filter(r => r.recommendation === 'KEEP').length;
        const actionCount = results.length - keepCount;

        const embed: DiscordEmbed = {
            title: `🧠 AI Monitor — ${actionCount}/${results.length} vị thế cần action`,
            description: actionCount > 0
                ? 'Cần xem xét các vị thế bên dưới:'
                : '✅ Tất cả vị thế ổn định — không cần hành động',
            color: actionCount > 0 ? 0xff6600 : 0x00cc88,
            ...(fields.length > 0 ? { fields } : {}),
            footer: { text: `Giữ: ${keepCount} | Action: ${actionCount}` },
            timestamp: new Date().toISOString(),
        };

        await this.send(this.monitorUrl, {
            username: '🧠 AI Monitor',
            embeds: [embed],
        });
    }

    // ────────────────────────────────────────────────────────
    // Cảnh báo vị thế → kênh monitor
    // ────────────────────────────────────────────────────────

    async postMonitorAlert(alerts: Array<{ symbol: string; side: string; pnlPct: number; reason: string; alertType?: string }>): Promise<void> {
        if (!this.config.enabled || !this.monitorUrl) { return; }

        const now = Date.now();
        const alertsToSend = alerts.filter(a => {
            const alertKey = `${a.symbol}_${a.alertType || a.reason}`;
            const lastSent = this.sentAlerts.get(alertKey) || 0;

            if (now - lastSent > DiscordWebhook.ALERT_DEDUPE_MS) {
                this.sentAlerts.set(alertKey, now);
                return true;
            }
            return false;
        });

        if (alertsToSend.length === 0) { return; }

        const fields = alertsToSend.map(a => {
            const sideVi = a.side === 'LONG' ? 'MUA' : 'BÁN';
            const pnlSign = a.pnlPct >= 0 ? '+' : '';
            return {
                name: `${a.pnlPct >= 0 ? '🟢' : '🔴'} ${a.symbol} (${sideVi})`,
                value: `PnL: **${pnlSign}${a.pnlPct.toFixed(2)}%** — ${a.reason}`,
                inline: false,
            };
        });

        const embed: DiscordEmbed = {
            title: `⚠️ Alert — ${alertsToSend.length} vị thế biến động`,
            description: '',
            color: 0xffaa00,
            ...(fields.length > 0 ? { fields } : {}),
            footer: { text: 'Chỉ báo alert mới (cooldown 1h)' },
            timestamp: new Date().toISOString(),
        };
        await this.send(this.monitorUrl, {
            username: '⚠️ Monitor Alert',
            embeds: [embed],
        });
    }

    // ────────────────────────────────────────────────────────
    // Position Heartbeat → kênh monitor
    // ────────────────────────────────────────────────────────

    private lastHeartbeatAt = 0;
    private lastMonitorStateHash = '';
    private static readonly HEARTBEAT_COOLDOWN_MS = 10 * 60 * 1000;

    async postPositionSummary(
        positions: Array<{ symbol: string; side: string; pnlPct: number; entryPrice: number; leverage?: number; quantity?: number }>,
        alertCount: number,
        slRecoverCount: number,
        leaderboardText?: string,
    ): Promise<void> {
        if (!this.config.enabled || !this.monitorUrl) {
            return;
        }

        const stateStr = positions.map(p => `${p.symbol}:${p.side}`).sort().join('|') + `_A${alertCount}_S${slRecoverCount}`;

        let hasSignificantJump = false;
        for (const p of positions) {
            const lastPnL = this.lastNotifiedPnL.get(p.symbol);
            if (lastPnL === undefined || Math.abs(p.pnlPct - lastPnL) >= DiscordWebhook.PNL_JUMP_THRESHOLD) {
                hasSignificantJump = true;
                this.lastNotifiedPnL.set(p.symbol, p.pnlPct);
            }
        }

        const now = Date.now();
        const timeSinceLast = now - this.lastHeartbeatAt;
        const stateChanged = stateStr !== this.lastMonitorStateHash;

        if (!stateChanged && !hasSignificantJump && timeSinceLast < DiscordWebhook.HEARTBEAT_COOLDOWN_MS) {
            return;
        }
        this.lastHeartbeatAt = now;
        this.lastMonitorStateHash = stateStr;

        const totalPnl = positions.reduce((sum, p) => sum + p.pnlPct, 0);
        const totalPnlSign = totalPnl >= 0 ? '+' : '';
        const statusIcon = totalPnl >= 0 ? '🟢' : '🔴';

        const fields = positions.map(p => {
            const sideVi = p.side === 'LONG' ? 'MUA' : 'BÁN';
            const pnlSign = p.pnlPct >= 0 ? '+' : '';
            const leverageStr = p.leverage ? ` × ${p.leverage}x` : '';
            return {
                name: `${p.pnlPct >= 0 ? '🟢' : '🔴'} ${p.symbol} (${sideVi}${leverageStr})`,
                value: `PnL: **${pnlSign}${p.pnlPct.toFixed(2)}%**`,
                inline: true,
            };
        });

        const statusParts: string[] = [];
        if (alertCount > 0) { statusParts.push(`⚠️ ${alertCount}`); }
        if (slRecoverCount > 0) { statusParts.push(`🛡️ ${slRecoverCount} SL`); }
        if (statusParts.length === 0) { statusParts.push('✅ Ổn'); }

        const embed: DiscordEmbed = {
            title: `${statusIcon} Portfolio ${positions.length} lệnh | Tổng: ${totalPnlSign}${totalPnl.toFixed(2)}%`,
            description: statusParts.join(' | '),
            color: totalPnl >= 0 ? 0x00ff00 : 0xff6600,
            ...(fields.length > 0 ? { fields } : {}),
            footer: { text: `Heartbeat ${new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}` },
            timestamp: new Date().toISOString(),
        };

        if (leaderboardText) {
            embed.fields = embed.fields || [];
            embed.fields.push({
                name: '🏆 Credit Leaderboard',
                value: leaderboardText.slice(0, 1024),
                inline: false,
            });
        }

        await this.send(this.monitorUrl, {
            username: '📊 Portfolio',
            embeds: [embed],
        });
    }

    // ────────────────────────────────────────────────────────
    // AI Learning Update → kênh discussion
    // ────────────────────────────────────────────────────────

    async postLearningUpdate(symbol: string, pnlPct: number, totalInsights: number): Promise<void> {
        if (!this.config.enabled || !this.discussionUrl) { return; }

        const pnlSign = pnlPct >= 0 ? '+' : '';
        const resultIcon = pnlPct >= 0 ? '✅' : '❌';

        const embed: DiscordEmbed = {
            title: `🧠 AI đã học từ trade: ${symbol}`,
            description: [
                `${resultIcon} Kết quả: **${pnlSign}${pnlPct.toFixed(2)}%**`,
                `📊 Tổng insights: **${totalInsights}**`,
                '🔄 Kinh nghiệm mới được lưu vào bộ nhớ dài hạn',
            ].join('\n'),
            color: pnlPct >= 0 ? 0x00cc99 : 0xff6666,
            footer: { text: '🧬 AI Evolution — Học từ mỗi giao dịch' },
            timestamp: new Date().toISOString(),
        };
        await this.send(this.discussionUrl, {
            username: '🧠 AI Evolution',
            embeds: [embed],
        });
    }

    async postSkillEvolution(updatedFiles: string[], summary: string): Promise<void> {
        if (!this.config.enabled || !this.discussionUrl) { return; }

        const embed: DiscordEmbed = {
            title: `🧬 AI Evolution: ${updatedFiles.length} skill files cập nhật`,
            description: [
                `📁 Files: **${updatedFiles.join(', ')}**`,
                '',
                summary.slice(0, 1500),
                '',
                '> Anh có thể review các file skill trong `skills/` folder',
            ].join('\n'),
            color: 0x7c3aed,
            footer: { text: '🧬 AI Self-Evolution — Tự cải thiện từ kinh nghiệm' },
            timestamp: new Date().toISOString(),
        };
        await this.send(this.discussionUrl, {
            username: '🧬 AI Evolution',
            embeds: [embed],
        });
    }

    async postLeaderboard(leaderboardText: string, sessionId?: string): Promise<void> {
        if (!this.config.enabled || !this.discussionUrl) { return; }
        if (!leaderboardText) { return; }

        const embed: DiscordEmbed = {
            title: '🏆 Bảng Uy Tín Agent (Credit Score)',
            description: leaderboardText,
            color: 0xf5c542,
            footer: { text: sessionId ? `Phiên: ${sessionId}` : 'Signal Gate AI — Agent Credit System' },
            timestamp: new Date().toISOString(),
        };

        await this.send(this.discussionUrl, {
            username: '🏆 Credit Score',
            embeds: [embed],
        });
    }

    // ────────────────────────────────────────────────────────
    // Raw send
    // ────────────────────────────────────────────────────────

    /**
     * DISABLED — Discord not used, Telegram only.
     * All calls are no-op to prevent errors and HTTP spam.
     */
    private async send(webhookUrl: string, body: Record<string, unknown>): Promise<void> {
        return; // No-op — Discord disabled
    }

    /** Chờ đến khi có slot trong sliding window */
    private async waitForSlot(): Promise<void> {
        const now = Date.now();
        this.sendTimestamps = this.sendTimestamps.filter(t => now - t < DISCORD_WINDOW_MS);

        if (this.sendTimestamps.length >= DISCORD_MAX_PER_WINDOW) {
            const oldest = this.sendTimestamps[0];
            const waitMs = DISCORD_WINDOW_MS - (now - oldest) + 500;
            console.warn(`[Discord] Throttle — chờ ${waitMs}ms (${this.sendTimestamps.length}/${DISCORD_MAX_PER_WINDOW} slots used)`);
            await new Promise(r => setTimeout(r, waitMs));
            this.sendTimestamps = this.sendTimestamps.filter(t => Date.now() - t < DISCORD_WINDOW_MS);
        }
    }

    /**
     * Cleanup all caches to prevent memory leak.
     * Call this method periodically (e.g., each PositionWorker cycle)
     */
    public cleanup(): void {
        const now = Date.now();

        for (const [key, ts] of this.sentAlerts.entries()) {
            if (now - ts > DiscordWebhook.ALERT_DEDUPE_MS * 2) {
                this.sentAlerts.delete(key);
            }
        }

        const PNL_CACHE_TTL_MS = 60 * 60 * 1000;
        for (const [symbol, timestamp] of this.lastNotifiedPnL.entries()) {
            if (now - timestamp > PNL_CACHE_TTL_MS) {
                this.lastNotifiedPnL.delete(symbol);
            }
        }

        const MAX_SENT_ALERTS = 1000;
        while (this.sentAlerts.size > MAX_SENT_ALERTS) {
            const firstKey = this.sentAlerts.keys().next().value;
            if (firstKey) this.sentAlerts.delete(firstKey);
        }

        const MAX_PNL_ENTRIES = 200;
        while (this.lastNotifiedPnL.size > MAX_PNL_ENTRIES) {
            const firstKey = this.lastNotifiedPnL.keys().next().value;
            if (firstKey) this.lastNotifiedPnL.delete(firstKey);
        }

        logInfo(`[Discord] 🧹 Cleanup complete: sentAlerts=${this.sentAlerts.size}, lastNotifiedPnL=${this.lastNotifiedPnL.size}`);
    }
}
