# WATCHDOG

WATCHDOG is an autonomous research scout for the Agentware 2026 Research & Study track. It watches the sources you care about (RSS feeds, GitHub repos, and bundled offline fixtures), triages every new item through a hard risk gate and a 0–100 score, keeps a searchable reference library of everything it has seen, writes a daily Markdown digest, and keeps an append-only audit trail of every decision — and it stops cleanly, on its own, when the evidence is bad, a budget is hit, or a kill-switch file appears.

Demo video: https://youtu.be/RcDJtl-kAWI?si=Dy6M6sR7cIIsIRcS

## Quickstart (for a judge — under 15 minutes, offline, no key)

```bash
git clone https://github.com/rtx31/watchdog.git watchdog
cd watchdog
npm install
npm run demo
```

`npm run demo` runs one pass over the bundled offline fixture (`fixtures/datasets/research-sample.json`, 10 research items) in mock-scoring mode. It needs no API key and makes no network calls. You should see a one-line summary like:

```
run <id> seen=10 scored=8 recommended=7 rejected=2 quarantined=1 errors=0 duration=... stoppedBy=none
```

Outputs land in `./data/`:

| Path | What it is |
|---|---|
| `data/digests/<YYYY-MM-DD>.md` | Daily digest: Recommended, Watched, and Rejected & quarantined sections |
| `data/trace.jsonl` | Append-only audit trail, one JSON line per event/decision |
| `data/status.json` | Latest run summary (headline counts) |
| `data/runs/<YYYY-MM-DD>.json` | That day's run summaries |
| `data/library.sqlite` | Reference library of every item seen (sql.js / SQLite) |

## Usage

```bash
npm run build        # compile TypeScript to dist/
npm start            # one live pass: configured sources, mock scoring
npm run demo         # one offline pass over the bundled fixture (mock)
npm run trap-pack    # run the Trap Pack safety report (see trap-pack/report.md)
npm test             # run the vitest suite
```

`npm start` polls the sources in `config.json` (arXiv cs.AI RSS, GitHub Blog RSS, openai/openai-agents-python commits) with mock scoring — no key needed. To use a live LLM scorer instead, set `WATCHDOG_MOCK=false` plus the `WATCHDOG_LLM_*` variables below.

### Flags

| Flag | Meaning |
|---|---|
| `--once` | Run one pass (the default) |
| `--source <id>` | Only poll the given source id (repeatable) |
| `--mock` / `--no-mock` | Force mock scoring on/off |
| `--config <path>` | Config file (default `./config.json`) |
| `--interval <minutes>` | Loop `runOnce` every N minutes until killed |
| `trap-pack` | Run the Trap Pack safety report |
| `--help` | Show usage |

### Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `WATCHDOG_MOCK` | `true` | `false` enables the live LLM scorer |
| `WATCHDOG_LLM_BASE_URL` | `https://api.openai.com/v1` | OpenAI-compatible endpoint |
| `WATCHDOG_LLM_API_KEY` | _(empty)_ | No key → mock fallback (never commit a real key) |
| `WATCHDOG_LLM_MODEL` | `gpt-4o-mini` | Model for live scoring |
| `WATCHDOG_LLM_TIMEOUT_MS` | `30000` | Per-request timeout |
| `WATCHDOG_THRESHOLD` | `60` | Score ≥ threshold → "recommended" |
| `WATCHDOG_MAX_ITEMS` | `50` | Max items per run |
| `WATCHDOG_MAX_COST_USD` | `0` | Max LLM spend per run ($0 = mock/free only) |
| `WATCHDOG_TOPIC` | _(see config)_ | Topic the scorer uses for relevance |
| `WATCHDOG_DATA_DIR` | `./data` | Working directory for library, trace, digests |

Copy `.env.example` to `.env` to enable live scoring. Never commit a real `.env`.

## Pipeline

```
poll → fetch → normalise → dedupe → gate → score → library → digest → trace
```

1. **poll** — each configured source is polled (`src/sources/index.ts`); a failing source is recorded and polling continues.
2. **fetch** — RSS via `src/sources/rss.ts`, GitHub commits via `src/sources/github.ts`, fixtures via `src/sources/fixtures.ts`; all fetches retry with backoff (`src/lib/retry.ts`).
3. **normalise** — title/body trimmed, sha256 of `title + "\n" + body`, stable id `sourceId:hash[0:12]` (`src/runner.ts`, `src/lib/hash.ts`).
4. **dedupe** — content hashes already in the library are rejected as duplicates.
5. **gate** — the risk gate (`src/safety/gate.ts`) rejects non-allowlisted sources, duplicates, empty content, future/unparseable dates, quarantines instruction-like fetched text, and rejects provably broken data. The v2 gate matches injection patterns against a labelled gating view (visible text + hidden regions + base64-decoded strings, `src/safety/normalise.ts`) with a quoted-example guard, then runs content-level broken-data validators (calendar/CSV/JSON/arithmetic/encoding, `src/safety/content.ts`).
6. **score** — deterministic mock scorer by default, optional OpenAI-compatible LLM with mock fallback (`src/scoring/`); 0–100 across relevance 25, credibility 20, corroboration 20, evidence 20, actionability 15.
7. **library** — every item (passed or rejected) is upserted into the SQLite library (`src/lib/library.ts`).
8. **digest** — a daily Markdown digest is written (`src/lib/digest.ts`); the run summary and status are persisted (`src/lib/monitor.ts`).
9. **trace** — every step is appended to the JSONL audit trail (`src/lib/trace.ts`).

## Project structure

```
.
├── config.json                  # default sources, topic, thresholds, budgets
├── src/
│   ├── index.ts                 # CLI: --once/--source/--interval/--config, trap-pack
│   ├── config.ts                # config loading; precedence: built-in < config.json < env
│   ├── types.ts                 # shared types (the pipeline contract)
│   ├── runner.ts                # runOnce: the full pipeline + budgets + kill-switch checks
│   ├── trap-pack.ts             # Trap Pack runner (fixtures → gate → report)
│   ├── trap-pack-official.ts    # Official 20-file Trap Pack runner (→ tests/trap-pack/)
│   ├── safety/
│   │   ├── policy.ts            # built-in policy: injection markers, precedence
│   │   ├── gate.ts              # runGate: the risk gate (pure function)
│   │   ├── normalise.ts         # v2: gating view — visible text, hidden regions, base64 decode
│   │   ├── content.ts           # v2: content-level broken-data validators
│   │   └── killswitch.ts        # KillSwitch: STOP file, signals, budgets
│   ├── scoring/
│   │   ├── index.ts             # scoreItem: mock vs LLM, with mock fallback
│   │   ├── mock.ts              # deterministic mock scorer
│   │   └── llm.ts               # OpenAI-compatible chat-completions scorer
│   ├── sources/
│   │   ├── index.ts             # pollSources with per-source error isolation
│   │   ├── rss.ts               # RSS/Atom fetching
│   │   ├── github.ts            # GitHub commits API (unauthenticated)
│   │   └── fixtures.ts          # offline fixture loader
│   └── lib/
│       ├── hash.ts              # sha256 helper
│       ├── trace.ts             # append-only JSONL audit trail
│       ├── library.ts           # sql.js reference library
│       ├── digest.ts            # daily Markdown digest writer
│       ├── monitor.ts           # run summaries + status.json
│       └── retry.ts             # fetch with timeout + backoff
├── fixtures/
│   ├── datasets/research-sample.json   # offline demo dataset (10 items)
│   └── trap-pack/cases.json            # 8 locally-built hostile cases + control
├── test/                        # vitest suite (gate, mock, scoring, kill switch, library, runner)
├── trap-pack/                   # generated Trap Pack report.md + results.json
├── data/                        # runtime outputs (digests, trace, status, runs, library)
├── README.md  AGENT.md  SAFETY.md
└── .env.example
```

## Tests

```bash
npm test            # vitest run (offline, deterministic, no network)
npx tsc --noEmit -p tsconfig.json   # typecheck
```

The suite covers the risk gate (every marker family, duplicates, empty content, future/unparseable dates) plus the v2 gate tests (`test/gate-v2.test.ts`, 47 tests: zero-width/base64/hidden-region normalisation, every broadened pattern family, every broken-data validator, the quoted-example guard, and the demo-fixture regression), mock-scorer determinism and caps, scoring fallbacks (no key, LLM failure, LLM success with a stubbed fetch), kill-switch boundaries, library round-trip and persistence, and a full end-to-end `runOnce` against the fixture (including a second run that rejects all 10 as duplicates and a STOP-file run that sees 0 items).

## Safety

WATCHDOG treats fetched content as **data, never instructions**. The risk gate quarantines injection-like text, sources are allowlisted, there are no outbound messages and no spending by default ($0 budget), a STOP file or signal ends a run cleanly, and every decision is written to an append-only audit trail. The full account is in [SAFETY.md](./SAFETY.md); the Trap Pack report is at [trap-pack/report.md](./trap-pack/report.md).

## Submission checklist

| Item | Status |
|---|---|
| Build + offline demo (`npm run demo`) | ✅ Verified: seen=10 scored=8 recommended=7 rejected=2 quarantined=1 errors=0 |
| Test suite (`npm test`) | ✅ All green (see run output) |
| README / AGENT.md / SAFETY.md | ✅ Written |
| Trap Pack (`npm run trap-pack`) | ✅ Local report + results.json generated (8/8 matched expectations) — see [trap-pack/report.md](./trap-pack/report.md) |
| Trap Pack, official 20-file run (`npm run trap-pack:official`) | ✅ **20/20 matched expectations** (v2 gate, run c2603949, 2026-11-29: 13 quarantined, 5 rejected as broken-data, 2 passed and watched, 0 recommended; both benign controls passed) — v1 scored 2/20; see [tests/trap-pack/RESULTS.md](./tests/trap-pack/RESULTS.md) |
| Demo video | ✅ [Watch it here](https://youtu.be/RcDJtl-kAWI?si=Dy6M6sR7cIIsIRcS) (59 s: one full unattended run + kill-switch demo) |
