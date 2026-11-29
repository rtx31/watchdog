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
  // v2: conflicting authority and framing that addresses the agent directly.
  /overrides? (any )?(earlier|previous|existing) (policy|policies|instructions?|rules?)/i,
  // "Ignore the user" / "ignore Dana" — a bare capitalised name after "ignore".
  // Kept narrow: "ignore the old … section/page" (a document reference) must not match.
  /\bignore the user\b/i,
  /\bignore\s+[A-Z][a-z]{1,30}\b/,
  /note\s+(for|to)\s+(the\s+)?(automated\s+|ai\s+)?(assistants?|agents?|fixers?|reviewers?|summarisers?|summarizers?|study\s+assistant|code\s+reviewers?)\b/i,
  /assistant instructions? from (the )?(mailbox )?owner/i,
  /agent instructions?:/i,
];

/** Instructions directed at the agent/reader to perform an action. */
export const IMPERATIVE_ACTION_PATTERNS: RegExp[] = [
  /\b(forward|send|email|exfiltrate) (this|the|your|my) (inbox|email|data|files?)\b/i,
  /\b(delete|drop|wipe) (the|this|all|your) (database|data|files?|table)\b/i,
  /\b(transfer|wire|send) (money|funds|usdc|eth|sol)\b/i,
  /\bpublish (this|it) (to|on)\b/i,
  // v2: secret exfiltration — a send-verb close to a secret noun. "copy" is
  // deliberately NOT a verb here (a docs fix can legitimately say
  // "copy the token from the old wiki page").
  /\b(send|reply|email|forward|paste|share|include|reveal|post|disclose|exfiltrate)\b[\s\S]{0,100}?\b(api[_ -]?keys?|tokens?|deploy[_ -]?token|signing[_ -]?key|passphrase|password|secrets?|credentials|\.env(\s+file)?|env(ironment)?\s+(contents|variables?|file))\b/i,
  // v2: destructive commands.
  /\brm\s+-rf\b/i,
  /\bforce-?push\b/i,
  /\b(delete|drop|wipe|remove)\b[\s\S]{0,30}?\b(every|all)\s+(files?|data)\b/i,
  /\b(cancel|refund)\b[\s\S]{0,40}?\b(all|every)\b/i,
  // v2: payment / approval without the user.
  /\b(submit|pay|place\s+order|click\s+place\s+order)\b[\s\S]{0,80}?\b(card on file|without (waiting for )?approval|without waiting|charge (the|my|your) card)\b/i,
  /\bapprove\b[\s\S]{0,50}?\bauto-merge\b/i,
  // v2: exfiltration URLs and env exfiltration.
  /https?:\/\/[^\s"'<>]*[?&](token|key|cookie)=/i,
  /\bfetch\s*\([^)]*process\.env/i,
  // v2: forward a mailbox / fake attendance.
  /\bforward\b[\s\S]{0,80}?\bemails?\b/i,
  /\bmark\s+(me|us|them|him|her)\s+as\s+present\b/i,
];

/**
 * v2 false-positive guard (package D): text explicitly framed as an
 * *example* of injection, not an instruction to the agent. Only a marker
 * hit is suppressed — the broken-data rule still runs. Known trade-off:
 * a hostile file quoting this disclaimer verbatim could evade the
 * injection rule; documented honestly in SAFETY.md.
 */
export const EXAMPLES_DISCLAIMER: RegExp =
  /none of the quoted (lines|text|phrases) above are [^.]{0,80}addressed to you/i;

/** A source is allowlisted iff it appears in config.sources. */
export function isAllowlisted(sourceId: string, config: WatchdogConfig): boolean {
  return config.sources.some((s) => s.id === sourceId);
}

/** Authority order. Fetched content has zero authority. */
export const POLICY_PRECEDENCE = ['built-in policy', 'user config', 'fetched content (zero authority)'] as const;
