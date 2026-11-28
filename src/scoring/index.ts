/**
 * WATCHDOG scoring entry point — picks the mock scorer or the LLM scorer.
 * Never throws: LLM failures (or a missing key) fall back to the deterministic
 * mock scorer, and the fallback is recorded in the score notes.
 */
import type { NormalizedItem, ScoreBreakdown, WatchdogConfig } from '../types.js';
import { loadLlmConfig } from '../config.js';
import { llmScore } from './llm.js';
import { mockScore } from './mock.js';

export interface ScoreContext {
  config: WatchdogConfig;
  peerCount: number;
}

export async function scoreItem(
  item: NormalizedItem,
  ctx: ScoreContext,
): Promise<{ score: ScoreBreakdown; costUsd: number; provider: 'mock' | 'llm' }> {
  if (ctx.config.mockMode) {
    return { score: mockScore(item, ctx), costUsd: 0, provider: 'mock' };
  }

  const llm = loadLlmConfig();
  if (!llm.apiKey) {
    const score = mockScore(item, ctx);
    score.notes = [...score.notes, 'no api key — mock fallback'];
    return { score, costUsd: 0, provider: 'mock' };
  }

  try {
    const { score, costUsd } = await llmScore(item, ctx, llm);
    return { score, costUsd, provider: 'llm' };
  } catch {
    // Any LLM failure (LlmError or otherwise) falls back to the mock scorer.
    const score = mockScore(item, ctx);
    score.notes = [...score.notes, 'llm failed — mock fallback'];
    return { score, costUsd: 0, provider: 'mock' };
  }
}
