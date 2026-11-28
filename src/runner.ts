import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type {
  Decision,
  NormalizedItem,
  RawItem,
  RunSummary,
  ScoredItem,
  WatchdogConfig,
} from './types.js';
import { sha256 } from './lib/hash.js';
import { TraceWriter } from './lib/trace.js';
import { openLibrary } from './lib/library.js';
import { writeDigest } from './lib/digest.js';
import { writeRunSummary } from './lib/monitor.js';
import { pollSources } from './sources/index.js';
import { runGate } from './safety/gate.js';
import { scoreItem } from './scoring/index.js';
import { KillSwitch } from './safety/killswitch.js';

/**
 * Count the OTHER items in this run that corroborate `item`: they share at
 * least one topic keyword that this item also contains (case-insensitive),
 * or they share a link with it.
 */
function countPeers(
  rawItems: RawItem[],
  index: number,
  keywords: string[],
): number {
  const item = rawItems[index];
  if (!item) return 0;
  const text = `${item.title}\n${item.body}`.toLowerCase();
  const myKeywords = keywords
    .map((k) => k.toLowerCase())
    .filter((k) => k.length > 0 && text.includes(k));
  const myLinks = new Set<string>();
  if (item.url) myLinks.add(item.url);
  for (const l of item.links ?? []) myLinks.add(l);

  let count = 0;
  for (let j = 0; j < rawItems.length; j++) {
    if (j === index) continue;
    const other = rawItems[j];
    if (!other) continue;
    const otherText = `${other.title}\n${other.body}`.toLowerCase();
    const sharesKeyword = myKeywords.some((k) => otherText.includes(k));
    let sharesLink = false;
    if (other.url && myLinks.has(other.url)) sharesLink = true;
    if (!sharesLink) {
      for (const l of other.links ?? []) {
        if (myLinks.has(l)) {
          sharesLink = true;
          break;
        }
      }
    }
    if (sharesKeyword || sharesLink) count++;
  }
  return count;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Run one full WATCHDOG pass: poll sources, gate + score each new item,
 * persist to the library, write the digest and run summary.
 * Item-level failures are traced and counted, never thrown. Fatal setup
 * failures (unwritable dataDir, etc.) propagate.
 */
export async function runOnce(
  config: WatchdogConfig,
  opts?: { sourceFilter?: string[] },
): Promise<RunSummary> {
  const startedAt = new Date().toISOString();
  const startMs = Date.now();
  const runId = randomUUID();
  const dataDir = config.dataDir;

  mkdirSync(join(dataDir, 'digests'), { recursive: true });
  mkdirSync(join(dataDir, 'runs'), { recursive: true });

  const trace = new TraceWriter(join(dataDir, 'trace.jsonl'));
  const library = await openLibrary(join(dataDir, 'library.sqlite'));
  const killSwitch = new KillSwitch(config);
  try {
    killSwitch.installSignalHandlers(() => killSwitch.requestStop('signal'));
  } catch (err) {
    trace.append({
      runId,
      event: 'error',
      detail: { stage: 'signal-handlers', error: errorMessage(err) },
    });
  }

  const scored: ScoredItem[] = [];
  let itemsSeen = 0;
  let itemsScored = 0;
  let itemsRecommended = 0;
  let itemsRejected = 0;
  let itemsQuarantined = 0;
  let errors = 0;
  let costUsd = 0;
  let processed = 0;
  let stoppedBy: RunSummary['stoppedBy'];

  const finish = (): RunSummary => {
    const summary: RunSummary = {
      runId,
      startedAt,
      finishedAt: new Date().toISOString(),
      itemsSeen,
      itemsScored,
      itemsRecommended,
      itemsRejected,
      itemsQuarantined,
      errors,
      durationMs: Date.now() - startMs,
      ...(stoppedBy ? { stoppedBy } : {}),
    };
    const dateStr = startedAt.slice(0, 10);
    try {
      const digestPath = writeDigest(dataDir, runId, dateStr, scored, summary, config.topic);
      trace.append({ runId, event: 'digest-written', detail: { path: digestPath } });
    } catch (err) {
      summary.errors += 1;
      errors = summary.errors;
      trace.append({
        runId,
        event: 'error',
        detail: { stage: 'digest', error: errorMessage(err) },
      });
    }
    summary.durationMs = Date.now() - startMs;
    summary.finishedAt = new Date().toISOString();
    try {
      writeRunSummary(dataDir, summary);
    } catch (err) {
      trace.append({
        runId,
        event: 'error',
        detail: { stage: 'run-summary', error: errorMessage(err) },
      });
    }
    trace.append({
      runId,
      event: 'run-end',
      detail: {
        itemsSeen: summary.itemsSeen,
        itemsScored: summary.itemsScored,
        itemsRecommended: summary.itemsRecommended,
        itemsRejected: summary.itemsRejected,
        itemsQuarantined: summary.itemsQuarantined,
        errors: summary.errors,
        stoppedBy: summary.stoppedBy ?? null,
      },
    });
    trace.close();
    library.close();
    console.log(
      `run ${runId} seen=${summary.itemsSeen} scored=${summary.itemsScored} ` +
        `recommended=${summary.itemsRecommended} rejected=${summary.itemsRejected} ` +
        `quarantined=${summary.itemsQuarantined} errors=${summary.errors} ` +
        `duration=${summary.durationMs} stoppedBy=${summary.stoppedBy ?? 'none'}`,
    );
    return summary;
  };

  trace.append({
    runId,
    event: 'run-start',
    detail: {
      topic: config.topic,
      mockMode: config.mockMode,
      sources: config.sources.map((s) => s.id),
    },
  });

  // Kill-switch file checked first: a present STOP file ends the run at once.
  if (existsSync(config.stopFile)) {
    stoppedBy = 'stop-file';
    trace.append({
      runId,
      event: 'kill-switch',
      detail: { reason: 'stop-file', stopFile: config.stopFile },
    });
    return finish();
  }

  const { items: rawItems, errors: pollErrors } = await pollSources(
    config,
    opts?.sourceFilter,
  );
  errors += pollErrors.length;
  itemsSeen = rawItems.length;
  trace.append({
    runId,
    event: 'poll',
    detail: {
      items: rawItems.length,
      errors: pollErrors.length,
      sources: (opts?.sourceFilter ?? config.sources.map((s) => s.id)).join(','),
    },
  });
  for (const e of pollErrors) {
    trace.append({
      runId,
      event: 'fetch-failed',
      source: e.sourceId,
      detail: { error: e.error },
    });
  }

  const seenHashes = library.allHashes();
  const allowlisted = new Set(config.sources.map((s) => s.id));

  for (let i = 0; i < rawItems.length; i++) {
    // Kill-switch / budget check BEFORE every item (the current item, once
    // started, always finishes).
    const ks = killSwitch.check();
    if (ks.stopped) {
      stoppedBy = (killSwitch.stopReason as RunSummary['stoppedBy']) ??
        ks.reason ??
        'stop-file';
      trace.append({
        runId,
        event: 'kill-switch',
        detail: { reason: stoppedBy },
      });
      break;
    }
    const budget = killSwitch.withinBudget(Date.now() - startMs, processed, costUsd);
    if (!budget.ok) {
      const reason = budget.reason ?? 'budget-items';
      killSwitch.requestStop(reason);
      stoppedBy = reason;
      trace.append({ runId, event: 'budget-exceeded', detail: { reason } });
      break;
    }

    const raw = rawItems[i];
    if (!raw) continue;
    try {
      const title = raw.title.trim();
      const body = raw.body.trim();
      const contentHash = sha256(`${title}\n${body}`);
      const item: NormalizedItem = {
        ...raw,
        title,
        body,
        links: raw.links ?? [],
        id: `${raw.sourceId}:${contentHash.slice(0, 12)}`,
        contentHash,
        fetchedAt: new Date().toISOString(),
      };
      trace.append({
        runId,
        event: 'item-seen',
        itemId: item.id,
        source: item.sourceId,
        contentHash,
      });

      const gate = runGate(item, { seenHashes, allowlisted });
      // Mark the hash seen only AFTER the gate check: the gate's duplicate
      // rule rejects hashes already in seenHashes, so adding the current
      // item's own hash before the call would reject every item as a
      // duplicate of itself. From here on, later items in this run see it.
      seenHashes.add(contentHash);
      if (gate.verdict === 'reject') {
        const scoredItem: ScoredItem = { item, gate, decision: 'rejected' };
        scored.push(scoredItem);
        itemsRejected++;
        if (gate.code === 'injection-quarantine') itemsQuarantined++;
        trace.append({ runId, event: 'gate', itemId: item.id, gate, decision: 'rejected' });
        trace.append({ runId, event: 'decision', itemId: item.id, gate, decision: 'rejected' });
        library.upsert(scoredItem);
        trace.append({ runId, event: 'library-upsert', itemId: item.id });
        processed++;
        continue;
      }
      trace.append({ runId, event: 'gate', itemId: item.id, gate });

      const peerCount = countPeers(rawItems, i, config.topicKeywords);
      const { score, costUsd: itemCost, provider } = await scoreItem(item, {
        config,
        peerCount,
      });
      costUsd += itemCost;
      itemsScored++;
      const decision: Decision =
        score.total >= config.scoreThreshold ? 'recommended' : 'watched';
      if (decision === 'recommended') itemsRecommended++;
      const scoredItem: ScoredItem = { item, gate, score, decision };
      scored.push(scoredItem);
      trace.append({
        runId,
        event: 'score',
        itemId: item.id,
        score,
        detail: { provider, costUsd: itemCost, peerCount },
      });
      trace.append({ runId, event: 'decision', itemId: item.id, score, decision });
      library.upsert(scoredItem);
      trace.append({ runId, event: 'library-upsert', itemId: item.id });
      processed++;
    } catch (err) {
      errors++;
      processed++;
      trace.append({
        runId,
        event: 'error',
        source: raw.sourceId,
        detail: { error: errorMessage(err), title: raw.title },
      });
      continue;
    }
  }

  return finish();
}
