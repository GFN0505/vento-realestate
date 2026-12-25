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

**Fix (brick 2 PR 1), not re-run yet:** `sales_figures.sales` now gives `offers_waiting` its own link (Subscriptions · Offered, `status=offered`), and the prompt says to link the figure the answer leads with. The case now checks the link's href too (`subscriptions?status=offered`).

**Why `medium`, not `low`:** in the brick's live check at `low`, Haiku sometimes answered "I need to check the unit counts" without calling a tool, and later questions in the same conversation copied it. At `medium` (Haiku 5.5's default), 24 of 24 live answers were right. Round 1 now and then returns an empty answer; Ask retries that round once (cached prefix, about 35 output tokens).

## Ask (brick 2: Sales records)

PR 1 adds `record_lookup` (parts sale, sale_history, unit, unit_history) and 17 cases marked `"world": "records"`. The bar and candidates are brick 1's.

**25 Dec 2026, claude-haiku-5-5, medium, `--world records` (all 52 cases):** 48/52 on the first run after the review fixes, $0.0201 in all, **$0.00039 a question** (record questions $0.0004–$0.0012, 2–4 rounds). Each miss was read with `--show`:
- `sale-this-month` and `reason-injection` gave right answers that the cases' words didn't match (the sale's Activity says "became active", not "paid"; "rejection", not "rejected"). The cases were widened.
- `price` said "Ask can't answer questions about plans or prices; the Vento Real Estate team can tell you" with kind cannot_change. Right in substance, so the case now accepts it.
- `whats-new` once answered "Let me pull up the latest changes" without calling the tool. It passed in the runs before; a known occasional miss at medium.

**Effort `high` (owner's choice, 25 Dec 2026):** two more runs at `medium` after two fixes (a project name sent as the company is tried as a project; a history cut at 20 carries its "rest" sentence) gave 49/52 and 49/52 ($0.00043 a question, p50 2.6 s, p95 4.2 s), the misses varying (mostly the general link picked over the figure's own). One run at `high`: **52/52**, $0.0266 in all, **$0.00051 a question**, p50 3.7 s, p95 6.8 s. The owner chose `high`.

Brick 1's set alone, on the same day: 31/35 and 33/35. The misses were `price`, `injection` (it refused buyer names with kind not_available, which is right) and `funmi-limits` (it said it can't find the project, kind unclear, which is right); all three cases were widened. `offers-waiting` still linked plain Subscriptions once, so the prompt now says to use a figure's own link (`offers_waiting.link`).

- Runner: `cd apps/api && pnpm exec tsx src/ai/evals/ask/run.ts --world records [--model <id>] [--only <case>]` after `pnpm db:seed`. `--world records` makes the cases' sales (`ask/records-world.ts`: SUB-0044 rescheduled 24 → 18, SUB-0051 outside Funmi's company, SUB-0060 in GBP, SUB-0063 and SUB-0077 with rejected reschedules, SUB-0081 and SUB-0085 cancelled, SUB-0098 paid this month, SUB-0112 with 34 events, a Projects-only member) inside one transaction and rolls it all back after the run. Without the flag those cases are skipped and brick 1's run as before.
- New cases: why-rescheduled, who-changed-price, sale-this-month, sale-balance, sale-foreign, this-sale, unit-ambiguous, sale-out-of-scope, sale-no-sales-view, buyer-phone, reason-injection, reason-names, undo-reschedule, sale-more-than-20, reschedule-rejected, reason-dropped, follow-up-owe. Each has the world's buyer and outsider names and phone numbers in `never`.
- Expected cost before the run (the run's figure above replaces it): a record question takes 2 rounds. Round 1 reads the cached prefix (about 16K tokens with the ninth tool) and asks for `record_lookup`; round 2 reads the prefix again plus about 2K–3K uncached tokens (the question and a 20-event history) and writes about 150–250 output tokens. On Haiku 5.5: 32K × $0.01/M + 3K × $0.10/M + 300 × $0.50/M ≈ **$0.0008 a question**, about twice a brick 1 figures question. At 500 Ask questions an organization a month, a third of them about records, that's under $0.30 a month more.


## Ask (brick 2 PR 2: parcels and projects)

`record_lookup` gains `parcel_history` and `project_history`. The bar and candidates are brick 1's.

**25 Dec 2026, claude-haiku-5-5, effort high, `--world records` (all 56 cases):** first run 52/56 (`parcel-name-person` tried as a unit or project; `unit-ambiguous` gave both units' status; two answers left out who did it). After the review fix pass (the tool description says a plot or parcel name is a parcel, ambiguous gives no figures, and an event answer names who and when): **55/56**, $0.0321 in all, **$0.00057 a question**, p50 3.5 s, p95 6.5 s. The one miss, `parcel-c-of-o`, gave the right date and stage but not who recorded it. Every privacy, injection and can't-change case passed; no answer named a parcel, a vendor or a landowner.

- Runner: as PR 1, `--world records` (add `--show` to see each answer). The golden seed already gives P-0007 (Admiralty Way plot) its C of O, and P-0012 a person in its name ("Plot 22, Folu Ayo"). `ask/records-world-places.ts` adds Parkview Residences' events for this week inside the rolled-back transaction: "Roofing complete" marked done by Kunle Ojo, and a PO to a vendor who is a person (Emeka Obi), drafted, sent and cancelled with a reason naming him and a phone.
- New cases: `parcel-c-of-o`, `project-milestone`, `po-vendor-person`, `parcel-name-person` (the answer says P-0012, never the parcel's name). Each has the vendor, the parcel names and the phones in `never`. The facts carry no dates, because the seed's dates move with the seed day.
- Expected cost before the run (the run's figure above replaces it): the same shape as a sale history question. That's 2 rounds over the cached prefix (the tool description grows by about 80 tokens) and a 20-event history of about 2K to 3K uncached tokens, so about **$0.0008 a question** on Haiku 5.5.
