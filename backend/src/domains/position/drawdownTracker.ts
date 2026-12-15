export interface DrawdownState {
  peakPnl: number;       // Highest PnL% reached
  currentPnl: number;
  drawdown: number;      // % drawdown from peak
}

export class DrawdownTracker {
  private peakPnl = 0;
  private currentPnl = 0;

  update(pnlPct: number): DrawdownState {
    this.currentPnl = pnlPct;
    if (pnlPct > this.peakPnl) {
      this.peakPnl = pnlPct;
    }
    const drawdown = this.peakPnl > 0 ? (this.peakPnl - this.currentPnl) / this.peakPnl * 100 : 0;
    return { peakPnl: this.peakPnl, currentPnl: this.currentPnl, drawdown };
  }

  reset(): void {
    this.peakPnl = 0;
    this.currentPnl = 0;
  }

  getState(): DrawdownState {
    const drawdown = this.peakPnl > 0 ? (this.peakPnl - this.currentPnl) / this.peakPnl * 100 : 0;
    return { peakPnl: this.peakPnl, currentPnl: this.currentPnl, drawdown };
  }
}
