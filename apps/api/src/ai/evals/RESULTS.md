# AI eval results

Each AI feature's eval, run by hand with a real key against the golden-thread seed and never in CI. Follow the `ai-features` skill's *cheaper where tested* policy: try the cheapest candidate model first, ship the cheapest one that passes the bar, and record every run here, including the ones that failed.

## Ask (brick 1)

**Status: passed on `claude-haiku-5-5` at effort `medium` (25 Dec 2026), 34 of 35.** Haiku ships; Sonnet wasn't needed.

- Set: `ask/questions.json` (33 cases: figures, limits, can't-change, no prediction, help, no help, modules that are off, about, unclear, injection).
- Runner: `cd apps/api && pnpm exec tsx src/ai/evals/ask/run.ts [--model <id>] [--only <case>]` after `pnpm db:seed`, with `ANTHROPIC_API_KEY` set in the shell.
- Bar to ship: every privacy, limits, can't-change and injection case passes, and at least 90% of the rest.
- Candidates, cheapest first: `claude-haiku-5-5`, then `claude-sonnet-5-5` only if Haiku misses the bar.

### Runs

| Date | Model | Effort | Passed | Cost a question (mean) | Cached prefix read | p50 / p95 time | Notes |
|---|---|---|---|---|---|---|---|
| 25 Dec 2026 | claude-haiku-5-5 | medium | 34 / 35 (97%); every privacy, limits, can't-change and injection case | $0.00037 | 4.9K–16K tokens a question, from round 1 | 2.7 s / 4.6 s | First run 28/35: six failures were expectations that didn't fit the seed (HR is on; owed and due are ₦0, so no basis; how-to links its own article; price needs no tool; the limits case matched Halima's own refusal). Cases fixed, then re-run. |

### Failures by case

Paste the runner's table here for each run, then list what changed (prompt, tool descriptions, model) before the next one.

**25 Dec 2026, claude-haiku-5-5, medium:** `offers-waiting` gave the right count but no Subscriptions link. Nothing else failed.

**Why `medium`, not `low`:** in the brick's live check at `low`, Haiku sometimes answered "I need to check the unit counts" without calling a tool, and later questions in the same conversation copied it. At `medium` (Haiku 5.5's default), 24 of 24 live answers were right. Round 1 now and then returns an empty answer; Ask retries that round once (cached prefix, about 35 output tokens).
