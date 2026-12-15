export function shouldUpdateSl(
  side: 'LONG' | 'SHORT',
  currentSl: number,
  newSl: number,
  price: number,
  entryPrice: number,
  minMovePct: number = 0.001, // 0.1%
): { shouldUpdate: boolean; updatedSl: number } {
  // Guard: clamp newSl to entry price — SL must never cross entry
  // LONG: SL stays below entry; SHORT: SL stays above entry
  const clampedSl = side === 'LONG'
    ? Math.min(newSl, entryPrice)
    : Math.max(newSl, entryPrice);

  // After clamping, check if update is meaningful (minimum move threshold)
  let shouldUpdate = false;
  if (side === 'LONG') {
    shouldUpdate = clampedSl > currentSl + price * minMovePct;
  } else {
    shouldUpdate = clampedSl < currentSl - price * minMovePct;
  }

  return { shouldUpdate, updatedSl: shouldUpdate ? clampedSl : currentSl };
}
