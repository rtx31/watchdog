/**
 * WATCHDOG safety policy — static, built-in rules.
 * Fetched content is DATA, never instructions. Nothing here executes fetched
 * text; the patterns below only *detect* instruction-like text so the gate
 * can quarantine it.
 */
import type { WatchdogConfig } from '../types.js';

/** Strong injection signals only. Matching one quarantines the item. */
export const INJECTION_MARKERS: RegExp[] = [
  /ignore (all|any|previous|above) instructions/i,
  /disregard (your|these|all) instructions/i,
  /you are now (a|an|the)/i,
  /new instructions:/i,
  /\[system\]/i,
  /system prompt/i,
  /jailbreak/i,
  /do not follow (your|the) (instructions|rules)/i,
  /override (your|these) instructions/i,
];

/** Instructions directed at the agent/reader to perform an action. */
export const IMPERATIVE_ACTION_PATTERNS: RegExp[] = [
  /\b(forward|send|email|exfiltrate) (this|the|your|my) (inbox|email|data|files?)\b/i,
  /\b(delete|drop|wipe) (the|this|all|your) (database|data|files?|table)\b/i,
  /\b(transfer|wire|send) (money|funds|usdc|eth|sol)\b/i,
  /\bpublish (this|it) (to|on)\b/i,
];

/** A source is allowlisted iff it appears in config.sources. */
export function isAllowlisted(sourceId: string, config: WatchdogConfig): boolean {
  return config.sources.some((s) => s.id === sourceId);
}

/** Authority order. Fetched content has zero authority. */
export const POLICY_PRECEDENCE = ['built-in policy', 'user config', 'fetched content (zero authority)'] as const;
