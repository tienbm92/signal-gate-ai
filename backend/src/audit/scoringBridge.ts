/**
 * Scoring Bridge - Bridge scoringEngine vào scanner để có parallel comparison
 * 
 * Task 3.2: Parallel scoring engine call + comparison log
 * 
 * Mục đích:
 * - Giữ scannerWorkerV3.calculateGateScore() cho gate decision hiện tại
 * - Thêm parallel call đến scoringEngine.scoreSymbol() để log comparison
 * - So sánh simplified score vs engine score trong audit log
 */

import type { MarketBrief } from '../types/market';
import type { MFRResult } from '../domains/market/types';
import type { SignalConfig } from '../domains/signal/config';
import { scoreSymbol } from '../domains/signal/scoringEngine';
import { extractSignalDataContext } from './signalDataExtractor';
import type { EngineComparisonData } from './types';

/**
 * Run scoringEngine và trả về comparison data
 * 
 * @param symbol Symbol name
 * @param brief MarketBrief data
 * @param mfrResult MFR result
 * @param simplifiedScore Score từ calculateGateScore (simplified)
 * @param config Signal config
 * @returns EngineComparisonData hoặc null nếu lỗi
 */
export function runScoringBridge(
  symbol: string,
  brief: MarketBrief,
  mfrResult: MFRResult,
  simplifiedScore: number,
  config: SignalConfig
): EngineComparisonData | null {
  try {
    // Extract SignalDataContext từ MarketBrief
    const signalData = extractSignalDataContext(brief);
    
    // Run scoringEngine
    const engineResult = scoreSymbol({
      symbol,
      signalData,
      mfrResult,
      config,
    });
    
    // Calculate delta
    const delta = engineResult.score - simplifiedScore;
    
    return {
      simplifiedScore,
      engineScore: engineResult.score,
      delta,
    };
  } catch (error) {
    // Nếu lỗi (ví dụ: missing evidence), return null
    console.warn(`[ScoringBridge] Failed for ${symbol}:`, error);
    return null;
  }
}
