import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunSummary, ScoredItem } from '../types.js';

function formatEntry(s: ScoredItem): string[] {
  const { item, score, gate, decision } = s;
  const lines: string[] = [`### ${item.title || '(untitled)'}`];
  lines.push(`- Source: ${item.sourceLabel} (\`${item.sourceId}\`)`);
  lines.push(`- Link: ${item.url ?? 'n/a'}`);
  if (item.publishedAt) lines.push(`- Published: ${item.publishedAt}`);
  if (score) {
    lines.push(
      `- Score: ${score.total}/100 (relevance ${score.relevance}/25, credibility ${score.credibility}/20, ` +
        `corroboration ${score.corroboration}/20, evidence ${score.evidence}/20, actionability ${score.actionability}/15)`,
    );
    if (score.notes.length > 0) lines.push(`- Notes: ${score.notes.join('; ')}`);
  } else {
    lines.push('- Score: not scored');
  }
  if (decision === 'rejected' && gate.verdict === 'reject') {
    lines.push(`- Gate: ${gate.code} — ${gate.reason}`);
  }
  lines.push('');
  return lines;
}

function section(title: string, items: ScoredItem[]): string[] {
  const lines = [`## ${title}`, ''];
  if (items.length === 0) {
    lines.push('_None._', '');
    return lines;
  }
  for (const s of items) lines.push(...formatEntry(s));
  return lines;
}

/**
 * Write the daily Markdown digest for a run. One file per date:
 * `<dataDir>/digests/<YYYY-MM-DD>.md` (overwritten per run; the run id in
 * the header identifies which run produced it). Returns the path written.
 */
export function writeDigest(
  dataDir: string,
  runId: string,
  dateStr: string,
  scored: ScoredItem[],
  summary: RunSummary,
  topic: string,
): string {
  const dir = join(dataDir, 'digests');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${dateStr}.md`);

  const recommended = [...scored]
    .filter((s) => s.decision === 'recommended')
    .sort((a, b) => (b.score?.total ?? 0) - (a.score?.total ?? 0));
  const watched = [...scored]
    .filter((s) => s.decision === 'watched')
    .sort((a, b) => (b.score?.total ?? 0) - (a.score?.total ?? 0));
  const rejected = scored.filter((s) => s.decision === 'rejected');

  const lines: string[] = [
    `# WATCHDOG digest — ${dateStr}`,
    '',
    `- Topic: ${topic}`,
    `- Run: \`${runId}\``,
    `- Seen: ${summary.itemsSeen} · Scored: ${summary.itemsScored} · Recommended: ${summary.itemsRecommended} · Rejected: ${summary.itemsRejected} · Quarantined: ${summary.itemsQuarantined} · Errors: ${summary.errors}`,
    `- Duration: ${summary.durationMs} ms${summary.stoppedBy ? ` · Stopped by: ${summary.stoppedBy}` : ''}`,
    '',
    ...section('Recommended', recommended),
    ...section('Watched, not recommended', watched),
    ...section('Rejected & quarantined', rejected),
  ];

  writeFileSync(path, lines.join('\n'), 'utf8');
  return path;
}
