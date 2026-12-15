/**
 * Agent types — Định nghĩa các interfaces cho AI agent system
 */

/** Hướng vote của agent */
export type AgentVote = 'LONG' | 'SHORT' | 'SKIP';

/** Mức độ tự tin */
export type Confidence = 'HIGH' | 'MEDIUM' | 'LOW';

/** Path routing sau Gate Agent */
export type DiscussionPath = 'SKIP' | 'BASIC' | 'FAST_TRACK' | 'PREMIUM';

/** Vai trò agent trong team */
export type AgentRole = 'gate' | 'lead' | 'specialist' | 'orchestrator';

/** Loại message trong discussion — DEPRECATED: V1 discussion removed */

/** Specialist categories for better routing */
export type SpecialistCategory = 'TECHNICAL' | 'DEPTH' | 'SENTIMENT' | 'MACRO';

/** Autonomous actions triggered by agents (Registry) */
export interface AgentAction {
    type: 'DB_STORE' | 'ASK_SPECIALIST' | 'FINALIZE' | 'ESCALATE' | 'NO_ACTION' | 'INVITE_SPECIALISTS';
    params: {
        category?: SpecialistCategory;
        specialist_name?: string;
        specialist_ids?: string[]; // For INVITE_SPECIALISTS
        topic?: string; // For INVITE_SPECIALISTS
        market_brief?: any; // For INVITE_SPECIALISTS - market data context
        reason?: string;
        agentName?: string;
        data?: Record<string, any>;
    };
}

/** Response từ mỗi agent sau khi phân tích */
export interface AgentResponse {
    agentName: string;
    emoji: string;
    model: string;
    vote: AgentVote;
    confidence: Confidence;
    analysis: string;
    reasoning?: string;  // Alias for analysis (used by Lead Analyst)
    data?: Record<string, number>;
    latencyMs: number;
    agentRole?: string;  // Role identifier (gate, lead, specialist, etc.)
    /** Autonomous actions requested by AI */
    actions?: AgentAction[];
    /** 🔮 Predictive Logic: AI's projection for the next few candles */
    projection?: {
        scenario: 'BULLISH' | 'BEARISH' | 'SIDEWAYS';
        reasoning: string;
        confidence: number; // 0-1
        target_zone?: string;
        /** Giá mà nếu chạm tới → kịch bản bị hủy bỏ (Invalidation) */
        invalidation_level?: number;
        /** Dự báo có hiệu lực trong bao nhiêu cây nến (mặc định 5) */
        timeframe_candles?: number;
    };
    /** Consensus challenge (Lead Analyst only) */
    consensusChallenge?: string;
}

/** Output từ Gate Agent — score + routing */
export interface GateOutput {
    agent: 'gate';
    model: string;
    score: number;
    path: DiscussionPath;
    reason: string;
    suggestedBias: AgentVote;
    priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
    keyFactors: string[];
    concerns: string[];
    /** Autonomous actions requested by AI */
    actions?: AgentAction[];
    /** 🔮 Predictive projection — kịch bản AI dự báo sau khi lọc signal */
    projection?: {
        scenario: 'BULLISH' | 'BEARISH' | 'SIDEWAYS';
        reasoning: string;
        confidence: number;
        invalidation_level?: number;
        timeframe_candles?: number;
    };
}

/** Loại lệnh: market (vào ngay) hoặc limit (chờ giá pullback) */
export type OrderType = 'market' | 'limit';

/** Quyết định trade cuối cùng từ Orchestrator */
export interface TradeDecision {
    sessionId: string;
    symbol: string;
    action: AgentVote;
    /** Autonomous actions requested by AI */
    actions?: AgentAction[];
    entry: number;
    stopLoss: number;
    takeProfit: number;
    quantity: number;
    leverage: number;
    confidence: Confidence;
    consensusPct: number;
    agentVotes: AgentResponse[];
    /** Loại lệnh — market (mặc định) hoặc limit (chờ pullback) */
    orderType: OrderType;
    /** Giá limit — chỉ dùng khi orderType === 'limit' */
    limitPrice?: number;
    /** Thời điểm hết hạn limit order (epoch ms) — mặc định 4h */
    expiresAt?: number;
    /** 🔮 V2.9: Kịch bản dự báo cuối cùng từ Orchestrator — dùng để đánh giá hiệu quả */
    projection?: {
        scenario: 'BULLISH' | 'BEARISH' | 'SIDEWAYS';
        reasoning: string;
        confidence: number;
        target_zone?: string;
        /** Mức giá vô hiệu — nếu chạm → dự báo bị hủy */
        invalidation_level?: number;
        /** Dự báo có hiệu lực trong bao nhiêu cây nến */
        timeframe_candles?: number;
    };
    // Thêm các trường có thể còn thiếu để tránh lỗi
    entryPrice?: number;  // Có thể được dùng trong một số phần của hệ thống
    reasoning?: string;   // Có thể được dùng trong một số phần của hệ thống
    timeframe?: string;   // V2: Timeframe cho prediction (mặc định 1h)
}

/** Kết quả execution */
export interface ExecutionResult {
    status: 'EXECUTED' | 'REJECTED' | 'PENDING' | 'ERROR';
    reason?: string;
    orderId?: string;
    order?: Record<string, unknown>;
    slOrder?: Record<string, unknown>;
}

/** Message trong discussion channel — DEPRECATED: V1 discussion removed */

/** Kết quả voting */
export interface VotingResult {
    action: AgentVote;
    agreementPct: number;
    totalVotes: number;
    longVotes: number;
    shortVotes: number;
    skipVotes: number;
    round: number;
    consensusReached: boolean;
    decision?: TradeDecision;
}

/** Agent config từ YAML */
export interface AgentConfig {
    /** ID khớp với key trong models.yaml và tên file agents/*.yaml */
    id?: string;
    name: string;
    emoji: string;
    model: 'free' | 'premium';
    modelFamily?: string;
    role: string;
    systemPrompt?: string;
    /** Provider ID dùng cho agent này.
     *  Các giá trị: 'kilo_acp'
     *  Mặc định: 'kilo_acp' nếu không config.
     */
    provider?: string;
}
