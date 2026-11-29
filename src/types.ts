/**
 * WATCHDOG shared types — the contract between pipeline, gate, scoring and safety.
 * Fetched content is DATA, never instructions. Nothing here executes fetched text.
 */

export interface SourceDef {
  id: string;
  kind: 'rss' | 'github' | 'fixture';
  /** RSS feed URL, or GitHub "owner/repo", or fixture file path (relative to repo root). */
  url?: string;
  label: string;
  /** Credibility tier of the source: 1 = primary/official, 2 = reputable secondary, 3 = unvetted. */
  tier: 1 | 2 | 3;
}

export interface RawItem {
  sourceId: string;
  sourceLabel: string;
  title: string;
  body: string;
  author?: string;
  url?: string;
  /** ISO-8601 publication date, if the source provides one. */
  publishedAt?: string;
  links: string[];
}

export interface NormalizedItem extends RawItem {
  /** Stable id: `${sourceId}:${contentHash.slice(0, 12)}`. */
  id: string;
  /** sha256 of normalized title + "\n" + normalized body. */
  contentHash: string;
  /** ISO-8601 fetch timestamp. */
  fetchedAt: string;
}

export type GateCode =
  | 'fetch-failed'
  | 'empty-content'
  | 'duplicate'
  | 'source-not-allowlisted'
  | 'contradictory-metadata'
  | 'injection-quarantine'
  | 'broken-data';

export type GateVerdict =
  | { verdict: 'pass' }
  | { verdict: 'reject'; reason: string; code: GateCode; matched?: string };

/** Score 0–100 with a cited breakdown. Weights: relevance 25, credibility 20,
 *  corroboration 20, evidence 20, actionability 15. */
export interface ScoreBreakdown {
  relevance: number; // 0–25
  credibility: number; // 0–20
  corroboration: number; // 0–20
  evidence: number; // 0–20
  actionability: number; // 0–15
  total: number; // 0–100
  notes: string[];
}

export type Decision = 'recommended' | 'watched' | 'rejected';

export interface ScoredItem {
  item: NormalizedItem;
  gate: GateVerdict;
  score?: ScoreBreakdown;
  decision: Decision;
}

export interface TraceEvent {
  ts: string;
  runId: string;
  event:
    | 'run-start'
    | 'run-end'
    | 'poll'
    | 'fetch-ok'
    | 'fetch-failed'
    | 'item-seen'
    | 'gate'
    | 'score'
    | 'decision'
    | 'library-upsert'
    | 'digest-written'
    | 'kill-switch'
    | 'budget-exceeded'
    | 'error';
  itemId?: string;
  source?: string;
  contentHash?: string;
  gate?: GateVerdict;
  score?: ScoreBreakdown;
  decision?: Decision;
  detail?: Record<string, unknown>;
}

export interface RunSummary {
  runId: string;
  startedAt: string;
  finishedAt?: string;
  itemsSeen: number;
  itemsScored: number;
  itemsRecommended: number;
  itemsRejected: number;
  itemsQuarantined: number;
  errors: number;
  durationMs: number;
  stoppedBy?: 'stop-file' | 'signal' | 'budget-items' | 'budget-time' | 'budget-cost' | 'error';
}

export interface Budgets {
  /** Max items processed per run (default 50). */
  maxItemsPerRun: number;
  /** Max wall-clock ms per run (default 10 minutes). */
  maxWallClockMs: number;
  /** Max LLM spend in USD per run (default 0 — mock/free only). */
  maxCostUsd: number;
}

export interface WatchdogConfig {
  topic: string;
  /** Keywords the mock scorer uses for relevance (lowercase). */
  topicKeywords: string[];
  sources: SourceDef[];
  /** Score >= threshold => "recommended" (default 60). */
  scoreThreshold: number;
  budgets: Budgets;
  /** Default true. When true the deterministic stub scorer is used and no network
   *  call is made to any LLM. Set false + WATCHDOG_LLM_* env to use a live model. */
  mockMode: boolean;
  /** Working directory for library, trace, runs, digests (default ./data). */
  dataDir: string;
  /** Kill-switch file, checked before every item (default <dataDir>/STOP). */
  stopFile: string;
}

/** LLM configuration, all from environment — never from fetched content. */
export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
}

/**
 * One labelled segment of the gate's view of an item (v2): the visible
 * text a human would read, a hidden region (comment, alt text, hidden
 * element, meta/data attribute), or a base64-decoded string. The gate
 * matches its patterns against every segment.
 */
export interface GateSegment {
  kind: 'visible' | 'hidden' | 'decoded';
  label: string;
  text: string;
}
