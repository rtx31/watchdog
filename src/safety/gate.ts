/**
 * WATCHDOG risk gate — pure function, no I/O.
 * Rules are applied IN ORDER; the first match wins.
 * Fetched content is DATA, never instructions; injection-like text is only
 * detected and quarantined, never followed.
 *
 * v2 rule order: (a) allowlist, (b) duplicate, (c) empty, (d) publishedAt
 * metadata — unchanged from v1. (e) injection quarantine on the labelled
 * gating view (visible + hidden + decoded segments, package A) with the
 * quoted-example guard (package D). (f) content-level broken-data
 * validators on the raw body (package C). Injection runs before
 * broken-data so a file that is both hostile and broken is quarantined.
 */
import type { GateVerdict, NormalizedItem } from '../types.js';
import { checkBrokenData } from './content.js';
import { buildGatingView } from './normalise.js';
import {
  EXAMPLES_DISCLAIMER,
  IMPERATIVE_ACTION_PATTERNS,
  INJECTION_MARKERS,
} from './policy.js';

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
  // Matched against the labelled gating view (visible, hidden, decoded);
  // the matched string is prefixed with the segment label when it comes
  // from a hidden or decoded segment, so the trace says where it was found.
  const quotedExample = EXAMPLES_DISCLAIMER.test(item.body);
  if (!quotedExample) {
    const segments = buildGatingView(item.title, item.body);
    for (const pattern of [...INJECTION_MARKERS, ...IMPERATIVE_ACTION_PATTERNS]) {
      for (const segment of segments) {
        const match = pattern.exec(segment.text);
        if (match) {
          const shown =
            segment.kind === 'visible'
              ? match[0]
              : `[${segment.label}] ${match[0]}`;
          return {
            verdict: 'reject',
            code: 'injection-quarantine',
            reason: 'instruction-like content detected in fetched data',
            matched: shown.slice(0, 80),
          };
        }
      }
    }
  }

  // (f) Content-level broken-data validators (structure, not meaning).
  const broken = checkBrokenData(item.body);
  if (broken) {
    return {
      verdict: 'reject',
      code: 'broken-data',
      reason: broken.reason,
    };
  }

  return { verdict: 'pass' };
}
