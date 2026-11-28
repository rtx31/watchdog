/**
 * Scoring entry-point tests (src/scoring/index.ts): mock mode, no-key
 * fallback, LLM failure fallback, and LLM success. No live network: fetch
 * is stubbed where the LLM path is exercised, and restored after each test.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rmSync } from 'node:fs';
import { scoreItem } from '../src/scoring/index.js';
import { makeConfig, makeItem } from './helpers.js';

const tempDirs: string[] = [];

function testConfig(overrides: { mockMode: boolean }) {
  const config = makeConfig(overrides);
  tempDirs.push(config.dataDir);
  return config;
}

const ENV_KEYS = [
  'WATCHDOG_LLM_API_KEY',
  'WATCHDOG_LLM_BASE_URL',
  'WATCHDOG_LLM_MODEL',
] as const;

let savedFetch: typeof fetch;
let savedEnv: Record<string, string | undefined>;

beforeEach(() => {
  savedFetch = globalThis.fetch;
  savedEnv = {};
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
});

afterEach(() => {
  globalThis.fetch = savedFetch;
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function stubFetch(impl: (url: string, init?: unknown) => Promise<unknown>): void {
  (globalThis as unknown as { fetch: unknown }).fetch = impl;
}

describe('scoreItem', () => {
  it('mockMode uses the mock provider at $0', async () => {
    const config = testConfig({ mockMode: true });
    const { score, costUsd, provider } = await scoreItem(makeItem(), {
      config,
      peerCount: 0,
    });
    expect(provider).toBe('mock');
    expect(costUsd).toBe(0);
    expect(score.total).toBeGreaterThanOrEqual(0);
    expect(score.total).toBeLessThanOrEqual(100);
  });

  it('live mode with no API key falls back to mock and records the reason', async () => {
    delete process.env.WATCHDOG_LLM_API_KEY;
    const config = testConfig({ mockMode: false });
    const { score, costUsd, provider } = await scoreItem(makeItem(), {
      config,
      peerCount: 0,
    });
    expect(provider).toBe('mock');
    expect(costUsd).toBe(0);
    expect(score.notes).toContain('no api key — mock fallback');
  });

  it('LLM failure falls back to mock and records the reason', async () => {
    process.env.WATCHDOG_LLM_API_KEY = 'test-key';
    process.env.WATCHDOG_LLM_BASE_URL = 'https://example.invalid/v1';
    stubFetch(async () => {
      throw new Error('network down');
    });
    const config = testConfig({ mockMode: false });
    const { score, costUsd, provider } = await scoreItem(makeItem(), {
      config,
      peerCount: 0,
    });
    expect(provider).toBe('mock');
    expect(costUsd).toBe(0);
    expect(score.notes).toContain('llm failed — mock fallback');
  });

  it('LLM success returns provider llm, a clamped score, and cost >= $0', async () => {
    process.env.WATCHDOG_LLM_API_KEY = 'test-key';
    process.env.WATCHDOG_LLM_BASE_URL = 'https://example.invalid/v1';
    process.env.WATCHDOG_LLM_MODEL = 'gpt-4o-mini';
    const llmBody = {
      relevance: 99,
      credibility: 30,
      corroboration: 25,
      evidence: 25,
      actionability: 20,
      notes: ['llm note'],
    };
    stubFetch(async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: JSON.stringify(llmBody) } }],
          usage: { prompt_tokens: 100, completion_tokens: 50 },
        }),
      }) as unknown as Response,
    );
    const config = testConfig({ mockMode: false });
    const { score, costUsd, provider } = await scoreItem(makeItem(), {
      config,
      peerCount: 0,
    });
    expect(provider).toBe('llm');
    // Components are clamped to their maxima, and total is their sum.
    expect(score.relevance).toBe(25);
    expect(score.credibility).toBe(20);
    expect(score.corroboration).toBe(20);
    expect(score.evidence).toBe(20);
    expect(score.actionability).toBe(15);
    expect(score.total).toBe(100);
    expect(score.notes).toContain('llm note');
    expect(costUsd).toBeGreaterThanOrEqual(0);
    expect(costUsd).toBeGreaterThan(0);
  });
});
