# traces/

Real execution traces from WATCHDOG runs — the receipts judges can replay.

- `demo-run-2026-11-28.jsonl` — append-only JSONL trace of a full `npm run demo`
  (fixture source, mock mode): run `dd3b9ac6-c7ad-4153-b269-6ce56e21b58a`,
  seen=10 scored=8 recommended=7 rejected=2 quarantined=1 errors=0.
  Every decision is one line: gate verdict + reason, score breakdown, decision.
- `digest-2026-11-28.md` — the Markdown digest that run produced.

Fresh traces land in `./data/` on every run (`trace.jsonl`, `runs/<date>.json`,
`status.json`); this folder holds committed samples.
