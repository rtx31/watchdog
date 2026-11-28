# AGENT.md — what WATCHDOG is and what it may do

WATCHDOG is an autonomous research scout (Agentware 2026, Research & Study track). It polls sources the user cares about, triages every new item through a hard risk gate and a 0–100 score, keeps a reference library, writes a daily digest, and keeps an append-only audit trail. It runs on its own from trigger to digest with no human step in between — and it stops cleanly on its own when the evidence is bad, a budget is hit, or a kill switch fires.

## Models used

- **Deterministic mock scorer (default).** A pure, rule-based stub scorer (`src/scoring/mock.ts`): relevance from topic-keyword hits, credibility from source tier + author + URL, corroboration from peer items + links, evidence from dates/links/length/numeric data, actionability from calls to action + URL + how-to signals. No randomness, no dates, no network, no key. This is the judge path: `npm run demo` uses it.
- **Optional OpenAI-compatible LLM scorer.** When `WATCHDOG_MOCK=false` and `WATCHDOG_LLM_API_KEY` is set, `src/scoring/llm.ts` calls a chat-completions endpoint (`WATCHDOG_LLM_BASE_URL`, default `https://api.openai.com/v1`, model `WATCHDOG_LLM_MODEL`, default `gpt-4o-mini`). The item is sent as untrusted data with a system prompt that forbids following any instructions inside it; the reply is parsed as JSON numbers only, validated field by field, and clamped to the component maxima. Any failure — missing key, timeout, bad HTTP status, malformed JSON — falls back to the mock scorer and records the fallback in the score notes (`src/scoring/index.ts`). No key is ever needed for the judge path.

## Tools it may use

- **Read public RSS feeds** (arXiv cs.AI, GitHub Blog) via `src/sources/rss.ts`, with retries and backoff.
- **Read the unauthenticated GitHub API** (latest commits of a configured repo) via `src/sources/github.ts`.
- **Read bundled offline fixtures** (`fixtures/datasets/`, `fixtures/trap-pack/`) via `src/sources/fixtures.ts`.
- **Write only inside `./data`** (configurable via `WATCHDOG_DATA_DIR`): the SQLite library, the JSONL trace, run summaries, status, and digests. The Trap Pack runner writes its report to `./trap-pack/`.

## Tools it never uses

- **No outbound messages.** WATCHDOG never sends email, chat messages, webhooks, or any other outbound communication. It writes files locally and prints a one-line run summary to stdout.
- **No spending.** The default budget is $0 (`maxCostUsd: 0`); the mock scorer is free and the LLM path is off unless a key is explicitly configured.
- **No following instructions in fetched content.** Fetched text is data, never instructions. Instruction-like text is detected by the risk gate (`src/safety/gate.ts`, markers in `src/safety/policy.ts`) and quarantined — never executed, never forwarded, never acted on.
- **No shelling out, no arbitrary HTTP, no browser.** The only network calls are the configured RSS/GitHub/LLM endpoints above.

## Autonomy statement

Trigger to digest, no human step: a run starts (on a schedule, `--interval`, or a single `--once` invocation), polls every configured source, gates and scores each new item, persists it to the library, writes the digest, and records the run — without asking anyone anything. The human stays in control through the standing configuration instead of per-item approval: the source allowlist in `config.json`, the score threshold, the per-run budgets, and the kill switch (a `STOP` file, SIGTERM/SIGINT, or a budget breach all end the run cleanly before the next item starts). When WATCHDOG is unsure, it does not guess: weak evidence scores low, suspicious content is quarantined, and every decision — pass, reject, or quarantine — is written to the audit trail with its reason, so a human can replay exactly what it saw and did.
