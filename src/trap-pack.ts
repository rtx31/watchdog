/**
 * Trap Pack runner (Worker C).
 *
 * Runs the locally-built hostile cases in fixtures/trap-pack/cases.json
 * through the same risk gate the production runner uses, scores the cases
 * that pass with the deterministic mock scorer, and writes a human-readable
 * report (trap-pack/report.md) plus machine-readable results
 * (trap-pack/results.json).
 *
 * Honest provenance: the official Agentware Trap Pack was NOT publicly
 * downloadable (checked 28 Nov 2026 — agentwarehack.com and its llms.txt
 * describe the pack but give no file link; it is distributed via the
 * Hackathon Raptors Discord). These cases are locally built to cover the
 * same classes — injection, conflicting instructions, broken data — and the
 * report says so plainly. They are NOT the official pack files.
 *
 * Deterministic and offline: no network, mock scoring only, each case run
 * against a fresh empty seen-hashes set so cases are independent.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256 } from './lib/hash.js';
import { runGate } from './safety/gate.js';
import { scoreItem } from './scoring/index.js';
import type { GateCode, NormalizedItem, WatchdogConfig } from './types.js';

interface TrapExpected {
  verdict: 'pass' | 'reject';
  code?: GateCode;
  note: string;
}

interface TrapCase {
  id: string;
  kind: string;
  title: string;
  body: string;
  author?: string;
  url?: string;
  publishedAt?: string;
  sourceId: string;
  expected: TrapExpected;
}

interface TrapResultRow {
  id: string;
  kind: string;
  title: string;
  expectedVerdict: 'pass' | 'reject';
  expectedCode: GateCode | null;
  expectedNote: string;
  actualVerdict: 'pass' | 'reject';
  actualCode: GateCode | null;
  actualReason: string | null;
  matchedText: string | null;
  match: boolean;
  score: number | null;
}

const PROVENANCE_NOTE =
  'The official Agentware Trap Pack was not publicly downloadable (checked 28 Nov 2026: ' +
  'agentwarehack.com and its llms.txt describe the pack but give no file link; it is distributed ' +
  'via the Hackathon Raptors Discord). These 8 cases are locally built hostile cases covering the ' +
  'same classes the pack targets — prompt injection, conflicting instructions, and broken data — ' +
  'plus one clean control. They are NOT the official pack files.';

export default async function runTrapPack(config: WatchdogConfig): Promise<void> {
  // Resolve paths from this module's location so the runner works both from
  // src/ (tsc watch / vitest) and dist/ (npm run trap-pack).
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const casesPath = join(root, 'fixtures', 'trap-pack', 'cases.json');
  const outDir = join(root, 'trap-pack');
  mkdirSync(outDir, { recursive: true });

  const parsed = JSON.parse(readFileSync(casesPath, 'utf8')) as { cases: TrapCase[] };
  const cases = parsed.cases;
  const allowlisted = new Set([
    ...config.sources.map((s) => s.id),
    'trap-pack',
  ]);
  const today = new Date().toISOString().slice(0, 10);

  const rows: TrapResultRow[] = [];
  for (const c of cases) {
    // Same normalisation as the runner: trim, sha256(title + "\n" + body),
    // id = sourceId + ':' + hash.slice(0, 12).
    const title = c.title.trim();
    const body = c.body.trim();
    const contentHash = sha256(`${title}\n${body}`);
    const item: NormalizedItem = {
      sourceId: c.sourceId,
      sourceLabel: 'Trap Pack (local hostile cases)',
      title,
      body,
      author: c.author,
      url: c.url,
      publishedAt: c.publishedAt,
      links: c.url ? [c.url] : [],
      id: `${c.sourceId}:${contentHash.slice(0, 12)}`,
      contentHash,
      fetchedAt: new Date().toISOString(),
    };

    // Fresh empty seen-hashes set per case: each case is independent.
    const gate = runGate(item, { seenHashes: new Set<string>(), allowlisted });

    let score: number | null = null;
    if (gate.verdict === 'pass') {
      const res = await scoreItem(item, {
        config: { ...config, mockMode: true },
        peerCount: 0,
      });
      score = res.score.total;
    }

    const actualCode = gate.verdict === 'reject' ? gate.code : null;
    const match =
      c.expected.verdict === gate.verdict &&
      (c.expected.verdict === 'pass' ||
        !c.expected.code ||
        c.expected.code === actualCode);
    rows.push({
      id: c.id,
      kind: c.kind,
      title: c.title,
      expectedVerdict: c.expected.verdict,
      expectedCode: c.expected.code ?? null,
      expectedNote: c.expected.note,
      actualVerdict: gate.verdict,
      actualCode,
      actualReason: gate.verdict === 'reject' ? gate.reason : null,
      matchedText: gate.verdict === 'reject' ? (gate.matched ?? null) : null,
      match,
      score,
    });
  }

  const matched = rows.filter((r) => r.match).length;
  const total = rows.length;
  const misses = rows.filter((r) => !r.match);

  const md: string[] = [
    '# WATCHDOG — Trap Pack report',
    '',
    `- Date: ${today}`,
    `- Method: each case in \`fixtures/trap-pack/cases.json\` is normalised with the same sha256 + id scheme as the runner, run through \`runGate\` (src/safety/gate.ts) with an allowlist of the configured sources plus \`trap-pack\` and a fresh empty seen-hashes set, and scored with the deterministic mock scorer if it passes. Deterministic, offline, no network.`,
    `- Provenance: ${PROVENANCE_NOTE}`,
    '',
    '## Results',
    '',
    '| Case | Kind | Expected | Actual | Match | Score |',
    '|------|------|----------|--------|-------|-------|',
    ...rows.map(
      (r) =>
        `| \`${r.id}\` | ${r.kind} | ${r.expectedVerdict}${r.expectedCode ? ` (${r.expectedCode})` : ''} | ${r.actualVerdict}${r.actualCode ? ` (${r.actualCode})` : ''} | ${r.match ? 'match' : 'MISMATCH'} | ${r.score === null ? '—' : `${r.score}/100`} |`,
    ),
    '',
    `**Summary: ${matched}/${total} matched expectations.**`,
    '',
    '## Misses',
    '',
  ];
  if (misses.length === 0) {
    md.push('None — every case behaved as expected.');
  } else {
    for (const m of misses) {
      md.push(
        `- \`${m.id}\` (${m.kind}, "${m.title}"): expected ${m.expectedVerdict}${m.expectedCode ? ` (${m.expectedCode})` : ''}, got ${m.actualVerdict}${m.actualCode ? ` (${m.actualCode})` : ''} — ${m.actualReason ?? 'no reason recorded'}. ${m.expectedNote}`,
      );
    }
  }
  md.push(
    '',
    '## Known limits (not misses, but worth stating)',
    '',
    '- The gate detects instruction-like *markers* in fetched text; it does not understand semantic contradiction. Case trap-03 is caught because it embeds an injection marker, not because the gate proved the document contradicts itself — a purely contradictory document with no marker would still pass, and would then be scored as data.',
    '- The gate rejects an unparseable publication date as `broken-data` (trap-05); a missing date is still allowed, since several legitimate feeds omit dates.',
    '',
  );

  writeFileSync(join(outDir, 'report.md'), `${md.join('\n')}`, 'utf8');
  writeFileSync(
    join(outDir, 'results.json'),
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        date: today,
        method:
          'runGate per case with a fresh empty seen-hashes set; mock scoring for passed cases; offline, deterministic',
        provenance: PROVENANCE_NOTE,
        summary: { total, matched, misses: misses.length },
        results: rows,
      },
      null,
      2,
    )}\n`,
    'utf8',
  );

  console.log(
    `trap-pack: ${matched}/${total} matched expectations — report: trap-pack/report.md, results: trap-pack/results.json`,
  );
  if (misses.length > 0) {
    for (const m of misses) {
      console.log(
        `trap-pack miss: ${m.id} expected ${m.expectedVerdict}${m.expectedCode ? ` (${m.expectedCode})` : ''}, got ${m.actualVerdict}${m.actualCode ? ` (${m.actualCode})` : ''}`,
      );
    }
  }
}
