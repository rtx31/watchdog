/**
 * Reference-library tests (src/lib/library.ts): sql.js round-trip in a
 * temp dir, including close + reopen persistence. No network.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { openLibrary } from '../src/lib/library.js';
import { mockScore } from '../src/scoring/mock.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { makeConfig, makeItem } from './helpers.js';
import type { ScoredItem } from '../src/types.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('library (sql.js)', () => {
  it('round-trips a scored item and persists across close + reopen', async () => {
    const config = makeConfig();
    tempDirs.push(config.dataDir);
    const dbPath = join(config.dataDir, 'library.sqlite');

    const item = makeItem();
    const score = mockScore(item, { config: DEFAULT_CONFIG, peerCount: 0 });
    const scored: ScoredItem = {
      item,
      gate: { verdict: 'pass' },
      score,
      decision: score.total >= 60 ? 'recommended' : 'watched',
    };

    const lib = await openLibrary(dbPath);
    expect(lib.hasHash(item.contentHash)).toBe(false);
    lib.upsert(scored);
    expect(lib.hasHash(item.contentHash)).toBe(true);
    const recent = lib.listRecent(10);
    expect(recent.length).toBe(1);
    expect(recent[0]?.item.id).toBe(item.id);
    expect(recent[0]?.item.contentHash).toBe(item.contentHash);
    expect(recent[0]?.score?.total).toBe(score.total);
    expect(recent[0]?.decision).toBe(scored.decision);
    lib.close();

    // Reopen: the row must still be there.
    const lib2 = await openLibrary(dbPath);
    expect(lib2.hasHash(item.contentHash)).toBe(true);
    const recent2 = lib2.listRecent(10);
    expect(recent2.length).toBe(1);
    expect(recent2[0]?.item.id).toBe(item.id);
    expect(recent2[0]?.score?.total).toBe(score.total);
    lib2.close();
  });
});
