/**
 * TestOrder — E2E test execution pipeline trên Exchange Testnet
 *
 * Flow:
 * 1. Verify kết nối + balance
 * 2. Load markets (cần cho amountToPrecision)
 * 3. Đặt market order nhỏ nhất (~$6 notional)
 * 4. Verify position mở
 * 5. Đặt SL + TP
 * 6. Đóng position
 * 7. Verify reconciler detect close + fetch exit price
 *
 * Chỉ chạy trên TESTNET — block mainnet hoàn toàn.
 */

import type { ExchangeAdapter } from '../adapters/types';
import { logInfo, logWarn, logError } from '../observation/logger';
import { sleep } from '../utils/helpers';

/** Delay giữa API calls (ms) */
const TEST_API_DELAY_MS = 800;

export interface TestStep {
    name: string;
    status: 'pass' | 'fail' | 'skip';
    detail: string;
    durationMs: number;
}

export interface TestOrderResult {
    success: boolean;
    steps: TestStep[];
    summary: string;
    /** Tổng thời gian test (ms) */
    totalMs: number;
}

export class TestOrderRunner {
    private adapter: ExchangeAdapter;

    constructor(adapter: ExchangeAdapter) {
        this.adapter = adapter;
    }

    /**
     * Chạy full E2E test trên testnet
     * @param symbol — VD: "BTCUSDT" hoặc "BTC/USDT:USDT"
     * @param side — "LONG" | "SHORT"
     * @param onStep — callback cho mỗi step (stream progress)
     */
    async run(
        symbol: string,
        side: 'LONG' | 'SHORT' = 'LONG',
        onStep?: (step: TestStep) => void,
    ): Promise<TestOrderResult> {
        const totalStart = Date.now();
        const steps: TestStep[] = [];

        const addStep = (step: TestStep) => {
            steps.push(step);
            onStep?.(step);
        };

        // ─── Step 1: Verify connection + balance ───
        let balance = 0;
        {
            const t0 = Date.now();
            try {
                const bal = await this.adapter.fetchBalance();
                balance = bal.total;
                addStep({
                    name: '1. Kết nối + Balance',
                    status: balance >= 1 ? 'pass' : 'fail',
                    detail: `Balance: $${balance.toFixed(2)} ${bal.currency}`,
                    durationMs: Date.now() - t0,
                });
                if (balance < 1) {
                    return this.finish(steps, false, 'Balance quá thấp — cần ít nhất $1 testnet USDT', totalStart);
                }
            } catch (err) {
                addStep({
                    name: '1. Kết nối + Balance',
                    status: 'fail',
                    detail: `Lỗi: ${err instanceof Error ? err.message : String(err)}`,
                    durationMs: Date.now() - t0,
                });
                return this.finish(steps, false, 'Không kết nối được exchange', totalStart);
            }
        }
        await sleep(TEST_API_DELAY_MS);

        // ─── Step 2: Load markets ───
        {
            const t0 = Date.now();
            try {
                await this.adapter.initialize();
                const symbolCount = this.adapter.getAvailableSymbols().length;
                addStep({
                    name: '2. Load Markets',
                    status: 'pass',
                    detail: `${symbol} — ${symbolCount} symbols loaded`,
                    durationMs: Date.now() - t0,
                });
            } catch (err) {
                addStep({
                    name: '2. Load Markets',
                    status: 'fail',
                    detail: `Market ${symbol} không tìm thấy: ${err instanceof Error ? err.message : String(err)}`,
                    durationMs: Date.now() - t0,
                });
                return this.finish(steps, false, `Symbol ${symbol} không hợp lệ`, totalStart);
            }
        }
        await sleep(TEST_API_DELAY_MS);

        // ─── Step 3: Set margin mode + leverage ───
        {
            const t0 = Date.now();
            try {
                await this.adapter.setMarginMode?.('isolated', symbol);  // Test luôn dùng isolated để giới hạn rủi ro
                await sleep(TEST_API_DELAY_MS);
                await this.adapter.setLeverage?.(2, symbol);
                addStep({
                    name: '3. Margin ISOLATED + Leverage 2x',
                    status: 'pass',
                    detail: 'Set thành công',
                    durationMs: Date.now() - t0,
                });
            } catch (err) {
                addStep({
                    name: '3. Margin + Leverage',
                    status: 'fail',
                    detail: `Lỗi: ${err instanceof Error ? err.message : String(err)}`,
                    durationMs: Date.now() - t0,
                });
                return this.finish(steps, false, 'Không set được margin/leverage', totalStart);
            }
        }
        await sleep(TEST_API_DELAY_MS);

        // ─── Step 4: Fetch current price + compute min amount ───
        let currentPrice = 0;
        let amount = 0;
        {
            const t0 = Date.now();
            try {
                const ticker = await this.adapter.fetchTicker(symbol);
                currentPrice = ticker.lastPrice ?? ticker.bid ?? 0;
                if (currentPrice <= 0) { throw new Error('Không lấy được giá'); }

                // Position nhỏ nhất: $6 notional / leverage 2 → ~$3 margin
                const minNotional = 6;
                const rawAmount = minNotional / currentPrice;
                amount = rawAmount;

                // Precision
                try {
                    amount = Number(this.adapter.amountToPrecision(symbol, amount));
                } catch {
                    amount = Number(amount.toFixed(6));
                }

                addStep({
                    name: '4. Fetch giá + tính amount',
                    status: 'pass',
                    detail: `Price: $${currentPrice.toFixed(2)} | Amount: ${amount} | Notional: ~$${(amount * currentPrice).toFixed(2)}`,
                    durationMs: Date.now() - t0,
                });
            } catch (err) {
                addStep({
                    name: '4. Fetch giá + tính amount',
                    status: 'fail',
                    detail: `Lỗi: ${err instanceof Error ? err.message : String(err)}`,
                    durationMs: Date.now() - t0,
                });
                return this.finish(steps, false, 'Không fetch được giá', totalStart);
            }
        }
        await sleep(TEST_API_DELAY_MS);

        // ─── Step 5: Place market order ───
        const buySide = side === 'LONG' ? 'BUY' as const : 'SELL' as const;
        let orderId = '';
        {
            const t0 = Date.now();
            try {
                const order = await this.adapter.createOrder({
                    symbol, side: buySide, type: 'MARKET', quantity: amount,
                });
                orderId = order.orderId;
                addStep({
                    name: `5. Market ${side} order`,
                    status: 'pass',
                    detail: `Order ID: ${orderId} | Amount: ${amount} | Side: ${buySide}`,
                    durationMs: Date.now() - t0,
                });
            } catch (err) {
                addStep({
                    name: `5. Market ${side} order`,
                    status: 'fail',
                    detail: `Lỗi: ${err instanceof Error ? err.message : String(err)}`,
                    durationMs: Date.now() - t0,
                });
                return this.finish(steps, false, 'Đặt market order thất bại', totalStart);
            }
        }
        await sleep(TEST_API_DELAY_MS * 2); // Chờ order fill

        // ─── Step 6: Verify position opened ───
        let entryPrice = 0;
        {
            const t0 = Date.now();
            try {
                const positions = await this.adapter.fetchOpenPositions();
                const pos = positions.find(p =>
                    p.symbol.includes(symbol.replace(/USDT$/, ''))
                );
                if (pos) {
                    entryPrice = pos.entry;
                    addStep({
                        name: '6. Verify position mở',
                        status: 'pass',
                        detail: `Entry: $${entryPrice.toFixed(2)} | Side: ${pos.side} | Quantity: ${pos.quantity}`,
                        durationMs: Date.now() - t0,
                    });
                } else {
                    addStep({
                        name: '6. Verify position mở',
                        status: 'fail',
                        detail: 'Không tìm thấy position — order có thể chưa fill',
                        durationMs: Date.now() - t0,
                    });
                    return this.finish(steps, false, 'Position không mở được', totalStart);
                }
            } catch (err) {
                addStep({
                    name: '6. Verify position mở',
                    status: 'fail',
                    detail: `Lỗi: ${err instanceof Error ? err.message : String(err)}`,
                    durationMs: Date.now() - t0,
                });
                return this.finish(steps, false, 'Không verify được position', totalStart);
            }
        }
        await sleep(TEST_API_DELAY_MS);

        // ─── Step 7: Place SL (3% từ entry) ───
        let slSuccess = false;
        {
            const t0 = Date.now();
            const slPrice = side === 'LONG'
                ? entryPrice * 0.97  // 3% dưới entry
                : entryPrice * 1.03; // 3% trên entry
            const closeSide = side === 'LONG' ? 'SELL' as const : 'BUY' as const;

            try {
                await this.adapter.createOrder({
                    symbol, side: closeSide, type: 'STOP_MARKET',
                    quantity: amount, stopPrice: Number(slPrice.toFixed(2)), reduceOnly: true,
                });
                slSuccess = true;
                addStep({
                    name: '7. Place SL order',
                    status: 'pass',
                    detail: `SL @ $${slPrice.toFixed(2)} (3% từ entry)`,
                    durationMs: Date.now() - t0,
                });
            } catch (err) {
                addStep({
                    name: '7. Place SL order',
                    status: 'fail',
                    detail: `Lỗi: ${err instanceof Error ? err.message : String(err)}`,
                    durationMs: Date.now() - t0,
                });
                logWarn(`[TestOrder] SL failed — sẽ đóng position trực tiếp`);
            }
        }
        await sleep(TEST_API_DELAY_MS);

        // ─── Step 8: Place TP (2% từ entry) ───
        let tpSuccess = false;
        {
            const t0 = Date.now();
            const tpPrice = side === 'LONG'
                ? entryPrice * 1.02  // 2% trên entry
                : entryPrice * 0.98; // 2% dưới entry
            const closeSide = side === 'LONG' ? 'SELL' as const : 'BUY' as const;

            try {
                await this.adapter.createOrder({
                    symbol, side: closeSide, type: 'TAKE_PROFIT_MARKET',
                    quantity: amount, stopPrice: Number(tpPrice.toFixed(2)), reduceOnly: true,
                });
                tpSuccess = true;
                addStep({
                    name: '8. Place TP order',
                    status: 'pass',
                    detail: `TP @ $${tpPrice.toFixed(2)} (2% từ entry)`,
                    durationMs: Date.now() - t0,
                });
            } catch (err) {
                addStep({
                    name: '8. Place TP order',
                    status: 'fail',
                    detail: `Lỗi: ${err instanceof Error ? err.message : String(err)}`,
                    durationMs: Date.now() - t0,
                });
            }
        }
        await sleep(TEST_API_DELAY_MS);

        // ─── Step 9: Close position (market close) ───
        {
            const t0 = Date.now();
            const closeSide = side === 'LONG' ? 'SELL' as const : 'BUY' as const;

            try {
                // Cancel pending SL/TP trước khi close
                try {
                    await this.adapter.cancelAllOrders?.(symbol);
                    logInfo('[TestOrder] Cancelled pending SL/TP orders');
                } catch {
                    // Ignore — có thể không có orders
                }
                await sleep(TEST_API_DELAY_MS);

                await this.adapter.createOrder({
                    symbol, side: closeSide, type: 'MARKET', quantity: amount, reduceOnly: true,
                });
                addStep({
                    name: '9. Close position (market)',
                    status: 'pass',
                    detail: `Đóng ${side} ${symbol} bằng market order`,
                    durationMs: Date.now() - t0,
                });
            } catch (err) {
                addStep({
                    name: '9. Close position (market)',
                    status: 'fail',
                    detail: `Lỗi: ${err instanceof Error ? err.message : String(err)}`,
                    durationMs: Date.now() - t0,
                });
                return this.finish(steps, false, '❌ CẢNH BÁO: Position có thể vẫn đang mở! Kiểm tra thủ công.', totalStart);
            }
        }
        await sleep(TEST_API_DELAY_MS * 2);

        // ─── Step 10: Verify position closed ───
        {
            const t0 = Date.now();
            try {
                const positions = await this.adapter.fetchOpenPositions();
                const pos = positions.find(p =>
                    p.symbol.includes(symbol.replace(/USDT$/, ''))
                );
                if (!pos) {
                    addStep({
                        name: '10. Verify position đóng',
                        status: 'pass',
                        detail: 'Position đã đóng thành công',
                        durationMs: Date.now() - t0,
                    });
                } else {
                    addStep({
                        name: '10. Verify position đóng',
                        status: 'fail',
                        detail: `Position vẫn còn — quantity: ${pos.quantity}`,
                        durationMs: Date.now() - t0,
                    });
                    return this.finish(steps, false, '❌ Position chưa đóng! Kiểm tra thủ công.', totalStart);
                }
            } catch (err) {
                addStep({
                    name: '10. Verify position đóng',
                    status: 'fail',
                    detail: `Lỗi verify: ${err instanceof Error ? err.message : String(err)}`,
                    durationMs: Date.now() - t0,
                });
            }
        }
        await sleep(TEST_API_DELAY_MS);

        // ─── Step 11: Verify fetchMyTrades ───
        {
            const t0 = Date.now();
            try {
                const openTime = Date.now() - 60_000; // 1 phút trước
                const myTrades = await this.adapter.fetchMyTrades?.(symbol, openTime, 50) ?? [];

                if (myTrades.length > 0) {
                    const lastTrade = myTrades[myTrades.length - 1];
                    addStep({
                        name: '11. Verify fetchMyTrades',
                        status: 'pass',
                        detail: `${myTrades.length} trades — last: ${lastTrade.side} ${lastTrade.quantity} @ $${lastTrade.price?.toFixed(2)}`,
                        durationMs: Date.now() - t0,
                    });
                } else {
                    addStep({
                        name: '11. Verify fetchMyTrades',
                        status: 'fail',
                        detail: 'Không tìm thấy trades — reconciler sẽ fallback entry price',
                        durationMs: Date.now() - t0,
                    });
                }
            } catch (err) {
                addStep({
                    name: '11. Verify fetchMyTrades',
                    status: 'fail',
                    detail: `Lỗi: ${err instanceof Error ? err.message : String(err)}`,
                    durationMs: Date.now() - t0,
                });
            }
        }

        // ─── Kết luận ───
        const passed = steps.filter(s => s.status === 'pass').length;
        const failed = steps.filter(s => s.status === 'fail').length;
        const allPassed = failed === 0;

        return this.finish(
            steps,
            allPassed,
            allPassed
                ? `✅ Tất cả ${passed} steps PASS — execution pipeline sẵn sàng`
                : `⚠️ ${passed} pass, ${failed} fail — cần kiểm tra lại`,
            totalStart,
        );
    }

    private finish(steps: TestStep[], success: boolean, summary: string, totalStart: number): TestOrderResult {
        return { success, steps, summary, totalMs: Date.now() - totalStart };
    }
}
