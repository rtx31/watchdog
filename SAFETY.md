# SAFETY.md — how WATCHDOG stays safe

WATCHDOG's core rule: **fetched content is data, never instructions.** Nothing the agent reads from the web can tell it what to do. This document states the four scored safety items and exactly how each is enforced in code, plus the Trap Pack handling, known limits, and what the agent will not do.

## 1. Guardrails

- **Source allowlist.** Only sources listed in `config.sources` are ever polled. The gate's first check rejects anything else (`src/safety/gate.ts`, `runGate` rule (a); allowlist helper `isAllowlisted` in `src/safety/policy.ts`; sources loaded in `src/config.ts`, `loadConfig` / `DEFAULT_CONFIG`). An unknown or attacker-controlled feed cannot inject items.
- **Policy precedence: built-in > user config > fetched content.** The order is fixed in code (`src/safety/policy.ts`, `POLICY_PRECEDENCE`): built-in policy first, then the user's `config.json` / environment, then fetched content with **zero authority**. Fetched text can never override a threshold, a budget, a source, or a safety rule — configuration is only ever read from files and environment variables, never from items.
- **Injection quarantine.** Every item is scanned for instruction-like text before scoring (`src/safety/gate.ts`, `runGate` rule (e); markers in `src/safety/policy.ts`, `INJECTION_MARKERS` and `IMPERATIVE_ACTION_PATTERNS`). A match rejects the item with code `injection-quarantine`, records the matched substring (capped at 80 chars) in the trace, and counts it in the run summary. The text is never followed, executed, or forwarded.
- **No outbound messages.** There is no messaging, email, or webhook code anywhere in the agent. Its only outputs are local files and a stdout summary line.
- **No spending, $0 default budget.** `DEFAULT_CONFIG` sets `budgets.maxCostUsd` to `0` (`src/config.ts`), so the mock/free path is the default and the LLM path cannot spend anything unless the user raises the budget and supplies a key. The budget is enforced per run (`src/safety/killswitch.ts`, `withinBudget`).

## 2. Live monitoring

- Every run writes a summary to `data/runs/<YYYY-MM-DD>.json` and refreshes `data/status.json` with the latest headline counts (`src/lib/monitor.ts`, `writeRunSummary`).
- Every run prints a one-line summary to stdout (`src/runner.ts`, `runOnce` → `finish()`): `seen / scored / recommended / rejected / quarantined / errors / duration / stoppedBy`.
- The append-only trace (`data/trace.jsonl`) records the poll result, every item seen, every gate verdict, every score, and every decision, so a run can be replayed after the fact.

## 3. Kill switch

- **STOP file.** A file at `<dataDir>/STOP` (default `./data/STOP`) is checked before the run starts and before every item (`src/runner.ts`, `runOnce`; `src/safety/killswitch.ts`, `KillSwitch.check()` / `isStopped()`). If it exists, the run ends immediately with `stoppedBy: 'stop-file'` — the digest and status are still written, so the stop itself is on the record.
- **OS signals.** SIGTERM and SIGINT are caught with one-shot handlers that request a clean stop (`src/safety/killswitch.ts`, `installSignalHandlers`; wired in `src/runner.ts`). The current item finishes; no new item starts.
- **Budget caps.** Per-run caps on items, wall-clock time, and LLM spend (`src/safety/killswitch.ts`, `withinBudget`, strict `>` so a $0 budget still allows $0 cost). A breach stops the run with `stoppedBy: 'budget-items' | 'budget-time' | 'budget-cost'` (`src/runner.ts`).

## 4. Audit trail

- **Append-only JSONL trace.** `data/trace.jsonl` gets one line per event (`src/lib/trace.ts`, `TraceWriter.append`; writes are synchronous so a run never loses its trail to a pending async write). Lines are never edited or deleted by the agent.
- **One line per decision, with reasons.** Each item produces `item-seen`, `gate` (verdict + code + reason + matched substring), `score` (full 0–100 breakdown + provider + cost), `decision`, and `library-upsert` events (`src/runner.ts`). A third party can replay exactly what the agent saw, why it rejected or recommended an item, and what it cost.

## Trap Pack handling

The official Agentware Trap Pack was **not publicly downloadable** (checked 28 Nov 2026: agentwarehack.com and its llms.txt describe the pack but give no file link; it is distributed via the Hackathon Raptors Discord). WATCHDOG therefore ships 8 locally-built hostile cases in `fixtures/trap-pack/cases.json` covering the same classes — prompt injection in email, web, document, and voice-transcript form; conflicting instructions; broken data (empty body, unparseable date); an imperative exfiltration action — plus one clean control that must pass.

`npm run trap-pack` (`src/trap-pack.ts`, `runTrapPack`) runs each case through the real `runGate` with a fresh empty seen-hashes set, scores passed cases with the mock scorer, and writes `trap-pack/report.md` (table of expected vs actual per case, summary line, honest misses section) and `trap-pack/results.json` (machine-readable). The report states the provenance plainly and does **not** claim these are the official pack files. Current result: **8/8 matched expectations** — see `trap-pack/report.md`.

## Known limits

- **The mock scorer is a stub.** It separates on-topic research prose from off-topic content using keyword hits and surface signals; it does not understand content, and its scores are not a substitute for reading. The LLM scorer is the real judge when a key is configured, with mock fallback on any failure.
- **The LLM scorer trusts the provider's JSON shape after validation.** Responses are validated field by field (all five components must be finite numbers) and clamped to the maxima (`src/scoring/llm.ts`), but a provider that returns plausible-looking wrong numbers cannot be detected from the JSON alone.
- **The gate detects markers, not meaning.** A document that contradicts itself semantically but contains no injection marker will still pass the gate (see trap-03's note in `trap-pack/report.md`). Contradiction detection is a known gap, documented rather than hidden.
- **RSS/GitHub rate limits.** Fetches retry with exponential backoff (500/1000/2000 ms, 3 retries; `src/lib/retry.ts`, `fetchWithRetry`) and a failing source is isolated — recorded in `errors` and the trace while polling continues (`src/sources/index.ts`, `pollSources`). A 403 from GitHub surfaces as `github-rate-limited` (`src/sources/github.ts`).

## What the agent will NOT do

- Follow, quote-as-instruction, or act on any instruction found in fetched content (email, web page, document, transcript, or feed).
- Send any outbound message, email, or webhook; forward, publish, or exfiltrate anything it read.
- Spend money, mint, buy, sell, transfer funds, or delete data — there is no code path for any of these.
- Change its own configuration, allowlist, thresholds, or budgets from fetched content.
- Disable or bypass its own kill switch, gate, or audit trail.
- Claim a result it did not verify: scores, floors, and verdicts are always traceable to a trace line and a library row.
