/**
 * Runner integration tests (src/runner.ts): full runOnce against the
 * offline fixture source in a fresh temp data dir per test. No network.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runOnce } from '../src/runner.js';
import { fixtureSource, makeConfig } from './helpers.js';
import type { WatchdogConfig } from '../src/types.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function runnerConfig(): WatchdogConfig {
  const config = makeConfig({
    sources: [fixtureSource()],
    mockMode: true,
    scoreThreshold: 60,
  });
  tempDirs.push(config.dataDir);
  return config;
}

describe('runOnce (fixture source)', () => {
  it('first run: seen=10 scored=8 recommended=7 rejected=2 quarantined=1 errors=0, with digest, status and trace', async () => {
    const config = runnerConfig();
    const summary = await runOnce(config);

    expect(summary.itemsSeen).toBe(10);
    expect(summary.itemsScored).toBe(8);
    expect(summary.itemsRecommended).toBe(7);
    expect(summary.itemsRejected).toBe(2);
    expect(summary.itemsQuarantined).toBe(1);
    expect(summary.errors).toBe(0);

    const today = new Date().toISOString().slice(0, 10);
    const digestPath = join(config.dataDir, 'digests', `${today}.md`);
    expect(existsSync(digestPath)).toBe(true);
    const digest = readFileSync(digestPath, 'utf8');
    expect(digest).toContain('Recommended');
    expect(digest).toContain('Rejected');

    expect(existsSync(join(config.dataDir, 'status.json'))).toBe(true);
    const status = JSON.parse(readFileSync(join(config.dataDir, 'status.json'), 'utf8')) as {
      itemsSeen: number;
    };
    expect(status.itemsSeen).toBe(10);

    const tracePath = join(config.dataDir, 'trace.jsonl');
    expect(existsSync(tracePath)).toBe(true);
    const events = readFileSync(tracePath, 'utf8')
      .split('\n')
      .filter((l) => l.trim() !== '')
      .map((l) => (JSON.parse(l) as { event: string }).event);
    expect(events).toContain('run-start');
    expect(events).toContain('run-end');
  });

  it('second run on the same dir: all 10 rejected as duplicates', async () => {
    const config = runnerConfig();
    await runOnce(config);
    const second = await runOnce(config);

    expect(second.itemsSeen).toBe(10);
    expect(second.itemsRejected).toBe(10);
    expect(second.itemsScored).toBe(0);
    expect(second.itemsRecommended).toBe(0);
    expect(second.itemsQuarantined).toBe(0);
    expect(second.errors).toBe(0);
  });

  it('third run with a STOP file present: itemsSeen 0, stoppedBy stop-file', async () => {
    const config = runnerConfig();
    writeFileSync(join(config.dataDir, 'STOP'), 'stop\n');
    const summary = await runOnce(config);

    expect(summary.itemsSeen).toBe(0);
    expect(summary.stoppedBy).toBe('stop-file');
    expect(summary.errors).toBe(0);
  });
});
