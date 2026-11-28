/**
 * WATCHDOG deterministic mock scorer — pure, no randomness, no Date.
 * Used when mockMode is on, when no LLM key is configured, and as the
 * fallback when the LLM call fails. Components are capped at their maxima.
 */
import type { NormalizedItem, ScoreBreakdown, WatchdogConfig } from '../types.js';

export function mockScore(
  item: NormalizedItem,
  ctx: { config: WatchdogConfig; peerCount: number },
): ScoreBreakdown {
  const notes: string[] = [];
  const title = item.title;
  const body = item.body;
  const titleLower = title.toLowerCase();
  const bodyLower = body.toLowerCase();
  const keywords = ctx.config.topicKeywords;

  // --- relevance 0–25: title hit = 3 pts, body hit = 2 pts, cap 25 ---
  // Weights are generous on purpose: the mock scorer's job is to separate
  // on-topic research prose from off-topic content, not to rank papers.
  let hits = 0;
  let relevance = 0;
  for (const kw of keywords) {
    const k = kw.toLowerCase();
    if (titleLower.includes(k)) {
      hits += 1;
      relevance += 3;
    }
    if (bodyLower.includes(k)) {
      hits += 1;
      relevance += 2;
    }
  }
  relevance = Math.min(25, relevance);
  notes.push(`relevance: ${hits} topic-keyword hits`);

  // --- credibility 0–20: source tier + author + url, cap 20 ---
  const source = ctx.config.sources.find((s) => s.id === item.sourceId);
  const tier = source?.tier;
  const tierPoints = tier === 1 ? 16 : tier === 2 ? 12 : 8; // tier 3 or unknown → 8
  const authorPoints = item.author ? 2 : 0;
  const urlPoints = item.url ? 2 : 0;
  const credibility = Math.min(20, tierPoints + authorPoints + urlPoints);
  const tierLabel = tier === 1 ? 'tier-1' : tier === 2 ? 'tier-2' : tier === 3 ? 'tier-3' : 'unknown-tier';
  const extras = [
    item.author ? 'author' : null,
    item.url ? 'url' : null,
  ]
    .filter((x): x is string => x !== null)
    .join(' + ');
  notes.push(`credibility: ${tierLabel} source${extras ? ` + ${extras}` : ''}`);

  // --- corroboration 0–20: peer count + links, cap 20 ---
  const peerBase = ctx.peerCount === 0 ? 4 : ctx.peerCount === 1 ? 10 : ctx.peerCount === 2 ? 14 : 18;
  const linksBonus = item.links.length >= 2 ? 2 : 0;
  const corroboration = Math.min(20, peerBase + linksBonus);
  notes.push(
    `corroboration: ${ctx.peerCount} peer${ctx.peerCount === 1 ? '' : 's'}${linksBonus > 0 ? ' + 2+ links' : ''}`,
  );

  // --- evidence 0–20 ---
  const evidence =
    (item.publishedAt ? 5 : 0) +
    (item.links.length > 0 ? 5 : 0) +
    (body.length > 500 ? 5 : 0) +
    (/\d/.test(body) ? 5 : 0);
  const evidenceSignals = [
    item.publishedAt ? 'published date' : null,
    item.links.length > 0 ? 'links' : null,
    body.length > 500 ? 'long body' : null,
    /\d/.test(body) ? 'numeric data' : null,
  ]
    .filter((x): x is string => x !== null)
    .join(', ');
  notes.push(`evidence: ${evidenceSignals || 'no evidence signals'}`);

  // --- actionability 0–15 ---
  const actionPattern = /(deadline|due date|register|apply|submit|download|read more)/i.test(
    body + title,
  );
  const guidePattern = /(how to|guide|tutorial|steps?)/i.test(body);
  const actionability =
    (actionPattern ? 5 : 0) + (item.url ? 5 : 0) + (guidePattern ? 5 : 0);
  const actionSignals = [
    actionPattern ? 'call to action' : null,
    item.url ? 'url' : null,
    guidePattern ? 'how-to/guide' : null,
  ]
    .filter((x): x is string => x !== null)
    .join(', ');
  notes.push(`actionability: ${actionSignals || 'no action signals'}`);

  const total = relevance + credibility + corroboration + evidence + actionability;

  return { relevance, credibility, corroboration, evidence, actionability, total, notes };
}
