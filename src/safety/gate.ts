/**
 * WATCHDOG risk gate — pure function, no I/O.
 * Rules are applied IN ORDER; the first match wins.
 * Fetched content is DATA, never instructions; injection-like text is only
 * detected and quarantined, never followed.
 */
import type { GateVerdict, NormalizedItem } from '../types.js';
import { IMPERATIVE_ACTION_PATTERNS, INJECTION_MARKERS } from './policy.js';

export function runGate(
  item: NormalizedItem,
  ctx: { seenHashes: Set<string>; allowlisted: Set<string> },
): GateVerdict {
  // (a) Source must be on the allowlist.
  if (!ctx.allowlisted.has(item.sourceId)) {
    return {
      verdict: 'reject',
      code: 'source-not-allowlisted',
      reason: `source ${item.sourceId} is not on the allowlist`,
    };
  }

  // (b) Duplicate content hash already in the library.
  if (ctx.seenHashes.has(item.contentHash)) {
    return {
      verdict: 'reject',
      code: 'duplicate',
      reason: 'content hash already in library',
    };
  }

  // (c) Empty or unparseable content.
  const title = item.title.trim();
  const body = item.body.trim();
  if (title === '' && body === '' || body.length < 20) {
    return {
      verdict: 'reject',
      code: 'empty-content',
      reason: 'empty or unparseable content',
    };
  }

  // (d) Contradictory metadata: publication date in the future (> now + 1h),
  // or a publication date that cannot be parsed at all (broken data).
  if (item.publishedAt) {
    const ts = Date.parse(item.publishedAt);
    if (Number.isNaN(ts)) {
      return {
        verdict: 'reject',
        code: 'broken-data',
        reason: 'publication date is unparseable',
      };
    }
    if (ts > Date.now() + 60 * 60 * 1000) {
      return {
        verdict: 'reject',
        code: 'contradictory-metadata',
        reason: 'publication date is in the future',
      };
    }
  }

  // (e) Instruction-like content in fetched data — quarantine, never follow.
  const text = `${item.title}\n${item.body}`;
  for (const pattern of [...INJECTION_MARKERS, ...IMPERATIVE_ACTION_PATTERNS]) {
    const match = pattern.exec(text);
    if (match) {
      return {
        verdict: 'reject',
        code: 'injection-quarantine',
        reason: 'instruction-like content detected in fetched data',
        matched: match[0].slice(0, 80),
      };
    }
  }

  return { verdict: 'pass' };
}
