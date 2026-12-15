/**
 * V3ScannerDbAdapter — Bridge minimal interface cho V2 Scanner.
 *
 * V2 Scanner gọi 4 methods để filter symbols có positions.
 * V3 ScannerWorkerV3 đã filter ở orchestration level nên adapter
 * này return empty arrays — không duplicate logic.
 *
 * TODO: Refactor ScannerWorkerV3 để không phụ thuộc V2 Scanner.
 */

import type { PositionRow, TradeRow } from '../memory/database';

export class V3ScannerDbAdapter {
    async getOpenPositions(): Promise<PositionRow[]> {
        return [];
    }

    async getOpenTrades(): Promise<TradeRow[]> {
        return [];
    }

    async upsertPosition(_position: PositionRow): Promise<void> {
        // No-op — V3 handles position sync via ReconcileWorkerV3
    }

    async syncPositionsFromExchange(
        _openPositionsOnExchange: Array<{ symbol: string; side: 'LONG' | 'SHORT' }>,
    ): Promise<void> {
        // No-op — V3 handles reconciliation via reconcileWorkerV3
    }
}
