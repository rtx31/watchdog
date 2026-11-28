/**
 * WATCHDOG kill switch — stop-file, OS signals, and per-run budgets.
 * The switch is checked before every item; when stopped, the run ends
 * cleanly instead of starting new work.
 */
import { existsSync } from 'node:fs';
import type { WatchdogConfig } from '../types.js';

export type StopReason = 'stop-file' | 'signal' | 'budget-items' | 'budget-time' | 'budget-cost';

export class KillSwitch {
  /** Public field: set when a stop has been requested (or the stop file seen). */
  stopReason?: StopReason;

  private readonly config: WatchdogConfig;
  private readonly stopFile: string;

  constructor(config: WatchdogConfig) {
    this.config = config;
    this.stopFile = config.stopFile;
  }

  /** True when the stop file exists on disk. */
  check(): { stopped: boolean; reason?: 'stop-file' } {
    if (existsSync(this.stopFile)) {
      return { stopped: true, reason: 'stop-file' };
    }
    return { stopped: false };
  }

  /** Record a stop request (signal or budget breach). */
  requestStop(reason: 'signal' | 'budget-items' | 'budget-time' | 'budget-cost'): void {
    this.stopReason = reason;
  }

  /** True if a stop was requested, or the stop file exists. */
  isStopped(): boolean {
    if (this.stopReason !== undefined) return true;
    const { stopped, reason } = this.check();
    if (stopped && reason === 'stop-file') {
      this.stopReason = 'stop-file';
    }
    return stopped;
  }

  /** Register one-shot SIGTERM/SIGINT handlers that stop the run cleanly. */
  installSignalHandlers(onStop: () => void): void {
    const handler = (): void => {
      this.requestStop('signal');
      onStop();
    };
    process.once('SIGTERM', handler);
    process.once('SIGINT', handler);
  }

  /** Budget check — strict `>`, so a $0 cost budget still allows $0 cost. */
  withinBudget(
    elapsedMs: number,
    itemsProcessed: number,
    costUsd: number,
  ): { ok: boolean; reason?: 'budget-items' | 'budget-time' | 'budget-cost' } {
    if (itemsProcessed > this.config.budgets.maxItemsPerRun) {
      return { ok: false, reason: 'budget-items' };
    }
    if (elapsedMs > this.config.budgets.maxWallClockMs) {
      return { ok: false, reason: 'budget-time' };
    }
    if (costUsd > this.config.budgets.maxCostUsd) {
      return { ok: false, reason: 'budget-cost' };
    }
    return { ok: true };
  }
}
