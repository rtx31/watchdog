/**
 * Kill-switch tests (src/safety/killswitch.ts): STOP file, budget
 * boundaries, and signal stop requests. No signals are actually sent.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { KillSwitch } from '../src/safety/killswitch.js';
import { makeConfig } from './helpers.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function freshSwitch() {
  const config = makeConfig({
    budgets: { maxItemsPerRun: 50, maxWallClockMs: 600_000, maxCostUsd: 0 },
  });
  tempDirs.push(config.dataDir);
  return { config, ks: new KillSwitch(config) };
}

describe('KillSwitch', () => {
  it('detects a STOP file via check() and isStopped()', () => {
    const { config, ks } = freshSwitch();
    expect(ks.check()).toEqual({ stopped: false });
    expect(ks.isStopped()).toBe(false);

    writeFileSync(join(config.dataDir, 'STOP'), 'stop\n');
    expect(ks.check()).toEqual({ stopped: true, reason: 'stop-file' });
    expect(ks.isStopped()).toBe(true);
  });

  it('withinBudget: a $0 cost budget allows $0.00 and blocks $0.01', () => {
    const { ks } = freshSwitch();
    expect(ks.withinBudget(0, 0, 0)).toEqual({ ok: true });
    expect(ks.withinBudget(0, 0, 0.01)).toEqual({
      ok: false,
      reason: 'budget-cost',
    });
  });

  it('withinBudget: maxItems boundary allows exactly maxItems, blocks maxItems + 1', () => {
    const { ks } = freshSwitch();
    expect(ks.withinBudget(0, 50, 0)).toEqual({ ok: true });
    expect(ks.withinBudget(0, 51, 0)).toEqual({
      ok: false,
      reason: 'budget-items',
    });
  });

  it('withinBudget: maxWallClock boundary allows exactly the limit, blocks 1ms over', () => {
    const { ks } = freshSwitch();
    expect(ks.withinBudget(600_000, 0, 0)).toEqual({ ok: true });
    expect(ks.withinBudget(600_001, 0, 0)).toEqual({
      ok: false,
      reason: 'budget-time',
    });
  });

  it('requestStop("signal") makes isStopped() true', () => {
    const { ks } = freshSwitch();
    expect(ks.isStopped()).toBe(false);
    ks.requestStop('signal');
    expect(ks.stopReason).toBe('signal');
    expect(ks.isStopped()).toBe(true);
  });
});
