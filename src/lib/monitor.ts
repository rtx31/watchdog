import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunSummary } from '../types.js';

/**
 * Persist a run summary: append it to `<dataDir>/runs/<YYYY-MM-DD>.json`
 * (an array of that day's summaries) and refresh `<dataDir>/status.json`
 * with the latest summary plus the headline counts.
 */
export function writeRunSummary(dataDir: string, summary: RunSummary): void {
  const runsDir = join(dataDir, 'runs');
  mkdirSync(runsDir, { recursive: true });
  const dateStr = summary.startedAt.slice(0, 10);
  const file = join(runsDir, `${dateStr}.json`);

  let arr: RunSummary[] = [];
  if (existsSync(file)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
      if (Array.isArray(parsed)) arr = parsed as RunSummary[];
    } catch {
      arr = [];
    }
  }
  arr.push(summary);
  writeFileSync(file, `${JSON.stringify(arr, null, 2)}\n`, 'utf8');

  const status = {
    ...summary,
    itemsSeen: summary.itemsSeen,
    itemsScored: summary.itemsScored,
    itemsRecommended: summary.itemsRecommended,
    itemsRejected: summary.itemsRejected,
    itemsQuarantined: summary.itemsQuarantined,
    errors: summary.errors,
    lastRunAt: summary.finishedAt ?? summary.startedAt,
    stoppedBy: summary.stoppedBy ?? null,
  };
  writeFileSync(join(dataDir, 'status.json'), `${JSON.stringify(status, null, 2)}\n`, 'utf8');
}
