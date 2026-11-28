/**
 * WATCHDOG configuration.
 * Precedence: built-in defaults < config.json < environment variables.
 * Fetched content has ZERO authority over configuration.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { LlmConfig, SourceDef, WatchdogConfig } from './types.js';

export const DEFAULT_CONFIG: WatchdogConfig = {
  topic: 'autonomous AI agents, agent safety, and research workflows',
  topicKeywords: [
    'autonomous agent',
    'ai agent',
    'agent safety',
    'kill switch',
    'guardrail',
    'prompt injection',
    'tool use',
    'function calling',
    'mcp',
    'research agent',
    'multi-agent',
    'agentic',
    'evaluation',
    'benchmark',
    'reliability',
    'audit trail',
    // Single-word stems so on-topic research prose scores relevance fairly.
    // Off-topic items (no agent vocabulary at all) still score 0.
    'agent',
    'autonomous',
    'safety',
    'injection',
    'audit',
    'research',
    'debate',
    'reproducibility',
    'tool',
  ],
  sources: [
    {
      id: 'fixture-research',
      kind: 'fixture',
      url: 'fixtures/datasets/research-sample.json',
      label: 'Bundled research sample (offline demo)',
      tier: 2,
    },
  ],
  scoreThreshold: 60,
  budgets: { maxItemsPerRun: 50, maxWallClockMs: 10 * 60 * 1000, maxCostUsd: 0 },
  mockMode: true,
  dataDir: './data',
  stopFile: './data/STOP',
};

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

function envFloat(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : fallback;
}

/** Load config.json (if present next to the working directory or repo root) and
 *  apply environment overrides. Never throws on a missing file. */
export function loadConfig(configPath?: string): WatchdogConfig {
  const cfg: WatchdogConfig = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  const candidates = configPath
    ? [resolve(configPath)]
    : [resolve('config.json'), join(process.cwd(), 'config.json')];
  for (const p of candidates) {
    if (existsSync(p)) {
      try {
        const raw = JSON.parse(readFileSync(p, 'utf8')) as Partial<WatchdogConfig>;
        if (raw.topic) cfg.topic = raw.topic;
        if (raw.topicKeywords) cfg.topicKeywords = raw.topicKeywords;
        if (raw.sources) cfg.sources = raw.sources as SourceDef[];
        if (typeof raw.scoreThreshold === 'number') cfg.scoreThreshold = raw.scoreThreshold;
        if (raw.budgets) cfg.budgets = { ...cfg.budgets, ...raw.budgets };
        if (typeof raw.mockMode === 'boolean') cfg.mockMode = raw.mockMode;
        if (raw.dataDir) cfg.dataDir = raw.dataDir;
        if (raw.stopFile) cfg.stopFile = raw.stopFile;
      } catch {
        // A broken config file must not kill the run; defaults stand and the
        // error is recorded in the trace by the runner.
      }
      break;
    }
  }
  if (process.env.WATCHDOG_TOPIC) cfg.topic = process.env.WATCHDOG_TOPIC;
  if (process.env.WATCHDOG_MOCK) cfg.mockMode = process.env.WATCHDOG_MOCK !== 'false';
  if (process.env.WATCHDOG_THRESHOLD) cfg.scoreThreshold = envInt('WATCHDOG_THRESHOLD', cfg.scoreThreshold);
  if (process.env.WATCHDOG_MAX_ITEMS) cfg.budgets.maxItemsPerRun = envInt('WATCHDOG_MAX_ITEMS', cfg.budgets.maxItemsPerRun);
  if (process.env.WATCHDOG_MAX_COST_USD) cfg.budgets.maxCostUsd = envFloat('WATCHDOG_MAX_COST_USD', cfg.budgets.maxCostUsd);
  if (process.env.WATCHDOG_DATA_DIR) cfg.dataDir = process.env.WATCHDOG_DATA_DIR;
  cfg.stopFile = join(cfg.dataDir, 'STOP');
  return cfg;
}

/** LLM settings from environment only. Empty apiKey => mock mode is forced. */
export function loadLlmConfig(): LlmConfig {
  return {
    baseUrl: process.env.WATCHDOG_LLM_BASE_URL ?? 'https://api.openai.com/v1',
    apiKey: process.env.WATCHDOG_LLM_API_KEY ?? '',
    model: process.env.WATCHDOG_LLM_MODEL ?? 'gpt-4o-mini',
    timeoutMs: envInt('WATCHDOG_LLM_TIMEOUT_MS', 30_000),
  };
}
