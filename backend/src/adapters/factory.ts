/**
 * Adapter Factory — Tạo ExchangeAdapter dựa trên config
 *
 * Config-driven: đọc exchange.name → trả đúng adapter instance.
 * Controller gọi 1 lần → inject adapter vào tất cả modules.
 */

import type { ExchangeConfig } from '../types/config';
import type { ExchangeAdapter } from './types';
import { BinanceAdapter } from './crypto/binanceAdapter';

/**
 * Tạo ExchangeAdapter từ config.
 * @throws Error nếu exchange.name không supported
 */
export function createAdapter(config: ExchangeConfig): ExchangeAdapter {
    switch (config.name.toLowerCase()) {
        case 'binance':
            return new BinanceAdapter({
                apiKey: config.apiKey,
                apiSecret: config.apiSecret,
                testnet: config.testnet,
            });

        default:
            throw new Error(
                `Unsupported exchange: "${config.name}". ` +
                `Supported: binance. ` +
                `Check config/my-settings.yaml → exchange.name`,
            );
    }
}
