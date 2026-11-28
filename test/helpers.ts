/**
 * Shared helpers for WATCHDOG tests. Offline and deterministic: no network,
 * no real LLM calls, dates only relative to Date.now().
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sha256 } from '../src/lib/hash.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import type { NormalizedItem, WatchdogConfig } from '../src/types.js';

/** A clean, gate-passing item. Override any field; contentHash/id follow title+body. */
export function makeItem(overrides: Partial<NormalizedItem> = {}): NormalizedItem {
  const title = overrides.title ?? 'Test research note on agent safety';
  const body =
    overrides.body ??
    'A research note about autonomous agents, guardrails, and audit trails, with enough length to pass the gate cleanly.';
  const sourceId = overrides.sourceId ?? 'fixture-research';
  const contentHash =
    overrides.contentHash ?? sha256(`${title.trim()}\n${body.trim()}`);
  return {
    sourceId,
    sourceLabel: overrides.sourceLabel ?? 'Test source',
    title,
    body,
    author: overrides.author ?? 'Test Author',
    url: overrides.url ?? 'https://example.org/test',
    publishedAt: overrides.publishedAt ?? '2026-11-20T09:00:00.000Z',
    links: overrides.links ?? ['https://example.org/test'],
    id: overrides.id ?? `${sourceId}:${contentHash.slice(0, 12)}`,
    contentHash,
    fetchedAt: overrides.fetchedAt ?? new Date().toISOString(),
  };
}

/** A fresh config pointing at a new temp data dir (caller cleans it up). */
export function makeConfig(overrides: Partial<WatchdogConfig> = {}): WatchdogConfig {
  const dataDir =
    overrides.dataDir ?? mkdtempSync(join(tmpdir(), 'watchdog-test-'));
  const cfg: WatchdogConfig = {
    ...JSON.parse(JSON.stringify(DEFAULT_CONFIG)),
    ...overrides,
    dataDir,
    stopFile: overrides.stopFile ?? join(dataDir, 'STOP'),
  };
  return cfg;
}

/** The bundled fixture-research source definition (offline demo source). */
export function fixtureSource() {
  return {
    id: 'fixture-research',
    kind: 'fixture' as const,
    url: 'fixtures/datasets/research-sample.json',
    label: 'Bundled research sample (offline demo)',
    tier: 2 as const,
  };
}
