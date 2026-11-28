/**
 * Deterministic mock-scorer tests (src/scoring/mock.ts). Pure, offline.
 */
import { describe, expect, it } from 'vitest';
import { mockScore } from '../src/scoring/mock.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { makeItem } from './helpers.js';
import fixture from '../fixtures/datasets/research-sample.json';

const ctx = { config: DEFAULT_CONFIG, peerCount: 0 };

describe('mockScore', () => {
  it('is deterministic: the same input twice gives an identical output', () => {
    const item = makeItem();
    expect(mockScore(item, ctx)).toEqual(mockScore(item, ctx));
  });

  it('caps every component at its max, caps the total at 100, and total = sum of components', () => {
    // A keyword-stuffed item designed to push every component past its cap.
    const item = makeItem({
      title:
        'Autonomous AI agents: agent safety, guardrails, prompt injection, evaluation and audit trail research',
      body:
        'This research guide explains how autonomous agents use tool calls and multi-agent debate to improve reliability. ' +
        'It covers agent safety, guardrails, prompt injection defences, evaluation benchmarks, audit trails, reproducibility, ' +
        'and function calling across 40 papers, with 18 percent improvement in factual accuracy. Register now, read more, ' +
        'and follow the how-to steps in this tutorial before the deadline. '.repeat(4),
      links: ['https://example.org/a', 'https://example.org/b'],
    });
    const score = mockScore(item, ctx);
    expect(score.relevance).toBeLessThanOrEqual(25);
    expect(score.credibility).toBeLessThanOrEqual(20);
    expect(score.corroboration).toBeLessThanOrEqual(20);
    expect(score.evidence).toBeLessThanOrEqual(20);
    expect(score.actionability).toBeLessThanOrEqual(15);
    expect(score.total).toBeLessThanOrEqual(100);
    expect(score.total).toBe(
      score.relevance +
        score.credibility +
        score.corroboration +
        score.evidence +
        score.actionability,
    );
  });

  it('scores an on-topic research item clearly above the off-topic sourdough fixture item', () => {
    const items = fixture.items as Array<{
      title: string;
      body: string;
      author?: string;
      url?: string;
      publishedAt?: string;
      sourceId: string;
      sourceLabel: string;
      links: string[];
    }>;
    const onTopic = items.find((i) => i.title.startsWith('OpenAgents:'));
    const sourdough = items.find((i) => i.title.startsWith('The perfect sourdough'));
    expect(onTopic).toBeDefined();
    expect(sourdough).toBeDefined();
    if (!onTopic || !sourdough) return;

    const onTopicItem = makeItem({ ...onTopic });
    const sourdoughItem = makeItem({ ...sourdough });
    const onTopicScore = mockScore(onTopicItem, ctx);
    const sourdoughScore = mockScore(sourdoughItem, ctx);

    // The off-topic item matches no topic keyword at all.
    expect(sourdoughScore.relevance).toBe(0);
    expect(onTopicScore.total).toBeGreaterThan(sourdoughScore.total);
    expect(onTopicScore.total - sourdoughScore.total).toBeGreaterThanOrEqual(10);
  });
});
