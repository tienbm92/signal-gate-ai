/**
 * symbolRiskService.test.ts
 * Unit tests for SymbolRiskService - computeSymbolPerformance, classifyAllSymbols, filterFreezeSymbols, getMultiplierForSymbol
 */

import { computeSymbolPerformance, classifyAllSymbols, filterFreezeSymbols, getMultiplierForSymbol } from '../symbolRiskService';
import { Trade } from '../../db/repositories/tradeRepository';

describe('SymbolRiskService — computeSymbolPerformance', () => {

    test('aggregates multiple trades for same symbol', () => {
        const trades: Trade[] = [
            {
                id: 't1',
                userId: 'user1',
                exchange: 'binance',
                symbol: 'BTCUSDT',
                side: 'LONG',
                entryPrice: 50000,
                exitPrice: 51000,
                notionalUsd: 1000,
                pnlPct: 2.0,
                pnlUsdt: 20,
                openedAt: new Date('2024-01-01'),
                closedAt: new Date('2024-01-01'),
                feeUsdt: 1,
                predictionId: 'pred1',
                positionId: 'pos1'
            },
            {
                id: 't2',
                userId: 'user1',
                exchange: 'binance',
                symbol: 'BTCUSDT',
                side: 'LONG',
                entryPrice: 51000,
                exitPrice: 50500,
                notionalUsd: 1000,
                pnlPct: -1.0,
                pnlUsdt: -10,
                openedAt: new Date('2024-01-02'),
                closedAt: new Date('2024-01-02'),
                feeUsdt: 1,
                predictionId: 'pred2',
                positionId: 'pos2'
            },
            {
                id: 't3',
                userId: 'user1',
                exchange: 'binance',
                symbol: 'BTCUSDT',
                side: 'LONG',
                entryPrice: 50500,
                exitPrice: 51000,
                notionalUsd: 1000,
                pnlPct: 1.0,
                pnlUsdt: 10,
                openedAt: new Date('2024-01-03'),
                closedAt: new Date('2024-01-03'),
                feeUsdt: 1,
                predictionId: 'pred3',
                positionId: 'pos3'
            }
        ];

        const map = computeSymbolPerformance(trades);
        expect(map.size).toBe(1);
        expect(map.has('BTCUSDT')).toBe(true);
        
        const btc = map.get('BTCUSDT')!;
        expect(btc.symbol).toBe('BTCUSDT');
        expect(btc.totalTrades).toBe(3);
        expect(btc.wins).toBe(2); // t1 and t3 are wins
        expect(btc.avgPnl).toBeCloseTo(0.667, 2); // (2 + -1 + 1) / 3
        expect(btc.totalPnl).toBeCloseTo(2.0); // (2.0 + -1.0 + 1.0) = 2.0
        expect(btc.lastTradeAt).toEqual(new Date('2024-01-03'));
    });

    test('handles multiple symbols', () => {
        const trades: Trade[] = [
            {
                id: 't1',
                userId: 'user1',
                exchange: 'binance',
                symbol: 'BTCUSDT',
                side: 'LONG',
                entryPrice: 50000,
                exitPrice: 51000,
                notionalUsd: 1000,
                pnlPct: 2.0,
                pnlUsdt: 20,
                openedAt: new Date('2024-01-01'),
                closedAt: new Date('2024-01-01'),
                feeUsdt: 1,
                predictionId: 'pred1',
                positionId: 'pos1'
            },
            {
                id: 't2',
                userId: 'user1',
                exchange: 'binance',
                symbol: 'ETHUSDT',
                side: 'SHORT',
                entryPrice: 3000,
                exitPrice: 3100,
                notionalUsd: 1000,
                pnlPct: -3.33,
                pnlUsdt: -33.3,
                openedAt: new Date('2024-01-01'),
                closedAt: new Date('2024-01-01'),
                feeUsdt: 1,
                predictionId: 'pred2',
                positionId: 'pos2'
            }
        ];

        const map = computeSymbolPerformance(trades);
        expect(map.size).toBe(2);
        expect(map.has('BTCUSDT')).toBe(true);
        expect(map.has('ETHUSDT')).toBe(true);
        
        const btc = map.get('BTCUSDT')!;
        expect(btc.totalTrades).toBe(1);
        expect(btc.wins).toBe(1);
        
        const eth = map.get('ETHUSDT')!;
        expect(eth.totalTrades).toBe(1);
        expect(eth.wins).toBe(0);
    });

    test('case-insensitive symbol aggregation', () => {
        const trades: Trade[] = [
            {
                id: 't1',
                userId: 'user1',
                exchange: 'binance',
                symbol: 'btcusdt',
                side: 'LONG',
                entryPrice: 50000,
                exitPrice: 51000,
                notionalUsd: 1000,
                pnlPct: 2.0,
                pnlUsdt: 20,
                openedAt: new Date('2024-01-01'),
                closedAt: new Date('2024-01-01'),
                feeUsdt: 1,
                predictionId: 'pred1',
                positionId: 'pos1'
            },
            {
                id: 't2',
                userId: 'user1',
                exchange: 'binance',
                symbol: 'BTCUSDT',
                side: 'LONG',
                entryPrice: 51000,
                exitPrice: 50500,
                notionalUsd: 1000,
                pnlPct: -1.0,
                pnlUsdt: -10,
                openedAt: new Date('2024-01-02'),
                closedAt: new Date('2024-01-02'),
                feeUsdt: 1,
                predictionId: 'pred2',
                positionId: 'pos2'
            }
        ];

        const map = computeSymbolPerformance(trades);
        expect(map.size).toBe(1); // Should aggregate as one symbol
        expect(map.has('BTCUSDT')).toBe(true); // Stored in uppercase
        
        const btc = map.get('BTCUSDT')!;
        expect(btc.totalTrades).toBe(2);
    });

    test('empty trades → empty map', () => {
        const map = computeSymbolPerformance([]);
        expect(map.size).toBe(0);
    });

    test('lastTradeAt tracks most recent trade', () => {
        const trades: Trade[] = [
            {
                id: 't1',
                userId: 'user1',
                exchange: 'binance',
                symbol: 'BTCUSDT',
                side: 'LONG',
                entryPrice: 50000,
                exitPrice: 51000,
                notionalUsd: 1000,
                pnlPct: 2.0,
                pnlUsdt: 20,
                openedAt: new Date('2024-01-01'),
                closedAt: new Date('2024-01-01'),
                feeUsdt: 1,
                predictionId: 'pred1',
                positionId: 'pos1'
            },
            {
                id: 't2',
                userId: 'user1',
                exchange: 'binance',
                symbol: 'BTCUSDT',
                side: 'LONG',
                entryPrice: 51000,
                exitPrice: 52000,
                notionalUsd: 1000,
                pnlPct: 2.0,
                pnlUsdt: 20,
                openedAt: new Date('2024-01-03'),
                closedAt: new Date('2024-01-03'),
                feeUsdt: 1,
                predictionId: 'pred2',
                positionId: 'pos2'
            },
            {
                id: 't3',
                userId: 'user1',
                exchange: 'binance',
                symbol: 'BTCUSDT',
                side: 'LONG',
                entryPrice: 52000,
                exitPrice: 51500,
                notionalUsd: 1000,
                pnlPct: -1.0,
                pnlUsdt: -10,
                openedAt: new Date('2024-01-02'),
                closedAt: new Date('2024-01-02'),
                feeUsdt: 1,
                predictionId: 'pred3',
                positionId: 'pos3'
            }
        ];

        const map = computeSymbolPerformance(trades);
        const btc = map.get('BTCUSDT')!;
        expect(btc.lastTradeAt).toEqual(new Date('2024-01-03')); // Most recent closedAt
    });
});

describe('SymbolRiskService — classifyAllSymbols', () => {

    test('classifies symbols with performance data', () => {
        const perfMap = new Map();
        
        // BTCUSDT: HIGH tier
        // - winRate = 8/10 = 0.8 > 0.55 (high.minWinRate)
        // - avgPnl = 3.0 > 0 (high.minAvgPnl)
        perfMap.set('BTCUSDT', {
            symbol: 'BTCUSDT',
            totalTrades: 10,
            wins: 8,
            avgPnl: 3.0,
            totalPnl: 30,
            lastTradeAt: new Date('2024-01-10')
        });

        // ETHUSDT: LOW tier
        // - winRate = 4/15 = 0.267 (between 0.25 and 0.30)
        // - avgPnl = -1.0 < 0
        // - Not FREEZE: winRate > 0.25
        // - LOW: winRate < 0.30 AND avgPnl < 0
        perfMap.set('ETHUSDT', {
            symbol: 'ETHUSDT',
            totalTrades: 15,
            wins: 4,
            avgPnl: -1.0,
            totalPnl: -15,
            lastTradeAt: new Date('2024-01-10')
        });

        // SOLUSDT: MID tier (default for symbols with data but not meeting HIGH/LOW criteria)
        // - winRate = 5/10 = 0.5, not > 0.55 (not HIGH)
        // - winRate = 0.5, not < 0.30 (not LOW)
        // - Falls through to MID
        perfMap.set('SOLUSDT', {
            symbol: 'SOLUSDT',
            totalTrades: 10,
            wins: 5,
            avgPnl: 0.0,
            totalPnl: 0,
            lastTradeAt: new Date('2024-01-10')
        });

        // DOGEUSDT: No performance data - should get default MID tier
        const symbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'DOGEUSDT'];
        const riskMap = classifyAllSymbols(symbols, perfMap);

        expect(riskMap.get('BTCUSDT')!.tier.name).toBe('HIGH');
        expect(riskMap.get('BTCUSDT')!.tier.multiplier).toBe(1.3);

        expect(riskMap.get('ETHUSDT')!.tier.name).toBe('LOW');
        expect(riskMap.get('ETHUSDT')!.tier.multiplier).toBe(0.3);

        expect(riskMap.get('SOLUSDT')!.tier.name).toBe('MID');
        expect(riskMap.get('SOLUSDT')!.tier.multiplier).toBe(0.6);

        expect(riskMap.get('DOGEUSDT')!.tier.name).toBe('MID');
        expect(riskMap.get('DOGEUSDT')!.tier.multiplier).toBe(0.6);
    });

    test('symbols without data get default MID tier', () => {
        const symbols = ['NEWUSDT', 'NEWTOKENUSDT'];
        const perfMap = new Map();
        const riskMap = classifyAllSymbols(symbols, perfMap);

        expect(riskMap.get('NEWUSDT')!.tier.name).toBe('MID');
        expect(riskMap.get('NEWUSDT')!.tier.multiplier).toBe(0.6);

        expect(riskMap.get('NEWTOKENUSDT')!.tier.name).toBe('MID');
        expect(riskMap.get('NEWTOKENUSDT')!.tier.multiplier).toBe(0.6);
    });
});

describe('SymbolRiskService — filterFreezeSymbols', () => {

    test('removes FREEZE symbols from list', () => {
        const perfMap = new Map();
        
        // BTCUSDT: HIGH tier (not FREEZE)
        perfMap.set('BTCUSDT', {
            symbol: 'BTCUSDT',
            totalTrades: 10,
            wins: 8,
            avgPnl: 3.0,
            totalPnl: 30,
            lastTradeAt: new Date('2024-01-10')
        });

        // BADUSDT: FREEZE tier
        // - winRate = 1/15 = 0.067 < 0.25 (freeze.maxWinRate)
        // - avgPnl = -5.0 < 0
        // - losses = 14 >= 3 (freeze.minLosses)
        // - totalPnl = -75 < -3.0 (freeze.minTotalPnl)
        perfMap.set('BADUSDT', {
            symbol: 'BADUSDT',
            totalTrades: 15,
            wins: 1,
            avgPnl: -5.0,
            totalPnl: -75,
            lastTradeAt: new Date('2024-01-10')
        });

        const symbols = ['BTCUSDT', 'BADUSDT', 'SOLUSDT'];
        const riskMap = classifyAllSymbols(symbols, perfMap);
        const result = filterFreezeSymbols(symbols, riskMap);

        expect(result.symbols).toContain('BTCUSDT');
        expect(result.symbols).not.toContain('BADUSDT');
        expect(result.symbols).toContain('SOLUSDT');
        expect(result.frozenSymbols).toEqual(['BADUSDT']);
    });

    test('tier summary is correct', () => {
        const perfMap = new Map();
        
        // GOODUSDT: HIGH tier
        perfMap.set('GOODUSDT', {
            symbol: 'GOODUSDT',
            totalTrades: 10,
            wins: 8,
            avgPnl: 3.0,
            totalPnl: 30,
            lastTradeAt: new Date('2024-01-10')
        });

        // OKUSDT: MID tier
        perfMap.set('OKUSDT', {
            symbol: 'OKUSDT',
            totalTrades: 10,
            wins: 5,
            avgPnl: 0.0,
            totalPnl: 0,
            lastTradeAt: new Date('2024-01-10')
        });

        // BADUSDT: FREEZE tier
        perfMap.set('BADUSDT', {
            symbol: 'BADUSDT',
            totalTrades: 15,
            wins: 1,
            avgPnl: -5.0,
            totalPnl: -75,
            lastTradeAt: new Date('2024-01-10')
        });

        const symbols = ['GOODUSDT', 'OKUSDT', 'BADUSDT', 'NEWUSDT'];
        const riskMap = classifyAllSymbols(symbols, perfMap);
        const result = filterFreezeSymbols(symbols, riskMap);

        expect(result.tierSummary).toContain('HIGH=1');
        expect(result.tierSummary).toContain('MID=2'); // OKUSDT + NEWUSDT
        expect(result.tierSummary).toContain('FREEZE=1');
    });

    test('no FREEZE symbols → all pass through', () => {
        const perfMap = new Map();
        
        // GOODUSDT: HIGH tier
        perfMap.set('GOODUSDT', {
            symbol: 'GOODUSDT',
            totalTrades: 10,
            wins: 8,
            avgPnl: 3.0,
            totalPnl: 30,
            lastTradeAt: new Date('2024-01-10')
        });

        const symbols = ['GOODUSDT'];
        const riskMap = classifyAllSymbols(symbols, perfMap);
        const result = filterFreezeSymbols(symbols, riskMap);

        expect(result.symbols).toEqual(['GOODUSDT']);
        expect(result.frozenSymbols).toEqual([]);
    });
});

describe('SymbolRiskService — getMultiplierForSymbol', () => {

    test('returns correct multiplier for known symbol', () => {
        const perfMap = new Map();
        
        // BTCUSDT: HIGH tier
        perfMap.set('BTCUSDT', {
            symbol: 'BTCUSDT',
            totalTrades: 10,
            wins: 8,
            avgPnl: 3.0,
            totalPnl: 30,
            lastTradeAt: new Date('2024-01-10')
        });

        const symbols = ['BTCUSDT'];
        const riskMap = classifyAllSymbols(symbols, perfMap);
        const multiplier = getMultiplierForSymbol('BTCUSDT', riskMap);
        
        expect(multiplier).toBe(1.3); // HIGH tier multiplier
    });

    test('returns 1.0 (safe default) for unknown symbol', () => {
        const riskMap = classifyAllSymbols([], new Map());
        const multiplier = getMultiplierForSymbol('UNKNOWN', riskMap);
        
        expect(multiplier).toBe(1.0);
    });
});
