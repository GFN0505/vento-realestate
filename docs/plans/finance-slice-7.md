# Plan: Finance, slice 7 (FX rates and month-end revaluation)

- **Status:** accepted, 28 Dec 2026. The owner accepted every recommendation in [§13](#13-questions-for-the-owner-all-answered-28-dec-2026-every-recommendation-accepted) and decisions 0077 and 0078. The seed adds one fictional demo GBP rate copied from the seeded sale; Q1 (which CBN figure is official) needs the accountant's confirmation before real rates are entered, not for demo data.
- **Spec:** [finance.md](../specs/finance.md), approved 23 Dec 2026. The parts this plan uses:
  - *Slices*, row 7 (`finance.ledger`; SCREENS "FX rates · Revaluation run · Record receipt")
  - *FX rates and revaluation (slice 7, Q9)*
  - *The ledger (slice 2)*: foreign lines, "Revaluation lines carry currency amount 0", the lock and start triggers on source tables
  - *Sources and events*: `fx_revaluation` · `posted` · `fx_revaluations` + inputs · month-end
  - *Postings*: "Revaluation · 31 Dec, £12,600 at ₦1,975 → Dr 1150-01 ₦189,000 (currency amount 0) / Cr 7110"; the refund rows (realised FX to 7100)
  - *Chart template*: 1150 children and 2220 *revalue*; 7100 realised; 7110 unrealised
  - *Month locking*: checklist item (7) "revaluation run at month-end"
  - *Permissions* ("run revaluation, add FX rates": `accounting.create`) and *Approvals* ("a revaluation is not an approval")
  - *Acceptance criteria → FX (slice 7)*; *UI copy* (FX rates); *Behind the scenes* (`fx_rates`, `fx_revaluations` + inputs; audit `finance.fx_rate.added`, `.corrected`, `finance.revaluation.posted`)
  - *User flows → Close the month*; owner question 9
- **Also promised to this slice:**
  - [Payments spec](../specs/payments-and-collections.md) §"Foreign currency" and acceptance: Record receipt uses Finance's CBN rate for the received-on date (the last published before it, labelled); an edited rate shows "Edited" and "differs from CBN by 2.1%".
  - [Finance slice 2](finance-slice-2.md) §2 and §12: the kobo left on 2220 after foreign part refund payments is cleared by revaluation.
  - [Finance slice 3](finance-slice-3.md) §12: revalue the opening 2220 at the start's closing rate.
  - [Finance slice 4](finance-slice-4.md) §12: bank balances and Cash say "at booked rates" until revaluation.
  - [Finance slice 6](finance-slice-6.md) §5: the checklist's revaluation item lands with this slice as one registered check.
- **Decisions relied on:** 0004, 0012, 0056 (adjust-to-closing revaluation, inputs stored, currency amount 0 lines), 0057 (opening sources dated the start), 0059 (posting roles), 0060 (Accounting is company-level), 0063 and 0075 (locks refused at the source), 0064 (no jobs), 0066 (lines name sales without a foreign key), 0068, 0072 and 0073 (balances from lines), 0076 (registered checks).
- **New decisions (accepted 28 Dec 2026):**
  - [0077](../decisions/0077-exchange-rates-are-organization-data-and-a-used-rate-is-withdrawn-never-changed.md) Exchange rates are organization data, and a used rate is withdrawn, never changed.
  - [0078](../decisions/0078-revaluation-is-worked-out-from-the-ledger-per-foreign-balance-and-corrected-by-running-again.md) Revaluation is worked out from the ledger per foreign balance, and corrected by running again. Refines 0056.
- **Built on (main at 12fadc1a):**
  - `modules/ledger/post.ts` (`SOURCES`, `post`, `lockCompany`, `closedFor` with the opening flag), `lines.ts` (`DraftLine`, `atRate`, `ngnLine`, `signedAmount`), `write.ts`, `roles.ts` (`fx_unrealised`, `fx_realised`, `opening_balance_equity` are mapped in template v1), `books.ts` (`readBooks`, `holdBooks`, `assertOpen`, `booksClosedError`, `closedFor`).
  - `sources/refund-due.ts` and `sources/refund-payment.ts`: 2220 at the refund's rate, realised FX to 7100 on each side.
  - `close/checklist/registry.ts`, `checks.ts`, `sums.ts` (`heldBy` with its `more` filter), `run.ts`; `packages/shared/src/ledger/month-lock.ts` (`CLOSE_CHECK_KEYS`, `checkLink`; `seenOpenItems` caps at the key count).
  - `openings/round.ts` (`companyInScope`, `companyInScopeForRead`), `views/balances.ts` (`bankBalances`, `readCashTile`, `AT_BOOKED_RATES`).
  - Payments: `receipts-read.ts` (`lastRate` on the receipt draft: the last receipt's rate in that currency, else the sale's), `receipts.service.ts`, `packages/shared/src/payments/receipts-schema.ts` (`receiptFx`), `schedule-schema.ts` (`fxRate`, `numeric(18,6)` text), `sales/catalog.ts` (`FX_RATE_SOURCES`, `FX_RATE_SOURCE_LABELS`).
  - Web: `features/finance/record/fx-fields.tsx` (collapsed "Last rate used" line, **Edit**, Why? into the note), `features/finance/accounting/*` (`company-pick.tsx`, `books-notice.tsx`, `accounting-nav.ts`, `close/*`), `features/shell/finance-commands.tsx`.
- **Design boards:** [FXRates](../design/claude-design/FXRates.dc.html) (+ Dark, Mobile, MobileDark), SCREENS row 183 ("FX rates", todo); [RecordReceipt](../design/claude-design/RecordReceipt.dc.html), row 168 (built). There is no board for the revaluation run; it follows the FX rates and Month locking boards' patterns (§7).
- **Journeys:** J-FIN-04 (the CBN pre-fill, "Edited", "differs from CBN") and J-FIN-08 step 2 (revaluation) become built. J-ALL-00 step 12 reads the seeded rate. Small notes in §11.
- **Flag:** every new Accounting procedure rides `forFeature('finance.ledger')`, which the spec gives this slice. The checklist item rides the checklist (`finance.close`). Record receipt's rate lookup rides the receipts procedures' own feature and answers "no rate" when `finance.ledger` isn't available to the organization.
- **Branches:** four PRs (§10). Migrations `0104` (generated) and `0105` (custom).
- **Written:** 28 Dec 2026 by the architect.

## 1. Summary

**The jobs.**
- **Tunde (accountant) types the day's rates in seconds.** Accounting → **FX rates** → **Add rate**: GBP, 31 Dec 2026, ₦1,975.00, CBN official. The strip at the top reads "GBP ₦1,975.00 · CBN · 31 Dec 2026 · +0.8% on a week ago". A rate nobody has used yet can be corrected or removed. A used one can only be **withdrawn**, with a reason, and then added again correctly.
- **Grace records Chidi's next £2,450 and never types a rate.** Record receipt dated Saturday 2 Jan 2027 opens on "₦1,975/£ · CBN · Thu 31 Dec 2026 · Edit". If she edits it to the bank's ₦2,016.50, the line reads "Edited · differs from CBN by 2.1%", and the Why? she types goes into the note, as today.
- **Aisha closes December in three clicks** (J-FIN-08). On Month locking, the checklist's new item reads "Foreign balances aren't at the 31 Dec 2026 rate · ₦189,000.00 → Revalue at 31 Dec 2026" (1). The run page lists each foreign balance: "Bank: Access GBP ··4410 · £12,600.00 · carrying ₦24,696,000.00 · ₦1,975.00 CBN 31 Dec 2026 · new ₦24,885,000.00 · +₦189,000.00". Under it: "Buyer money held is never revalued. It's money received in advance, kept at the rate on the day it came in." **Post revaluation** (2) posts JE-0231: Dr ₦189,000.00 to the GBP account, Cr 7110. The item turns done, and **Lock December** (3).
- **A late receipt or a corrected rate is one more run.** Running 31 Dec again posts only what changed, or says "Nothing to revalue. Every foreign balance is already at the 31 Dec 2026 rate."

**Ships:**
- `fx_rates`: one list per organization (0077), with add, correct, remove and withdraw, audited.
- The offered-rate rule: the latest live rate on or before a day, within 7 days, CBN first, labelled with its source and date.
- Record receipt pre-fills the CBN rate for the received-on date and shows "Edited" and "differs from CBN by X%". The server writes the same comparison to the receipt's audit event.
- Month-end revaluation per company (0078): one unit per foreign bank account and per sale on 2220; inputs stored; one entry per run to 7110; runs again post only the change; balances settled to zero are cleared (the slice 2 kobo).
- The start revaluation: the opening foreign balances at the start's closing rate, against 3200 (the slice 3 promise, Q5).
- A database guard that each run's entry is exactly its stored inputs.
- The close checklist's ninth item, `revaluation`; the *Refunds payable* check ignores revaluation lines.
- Bank accounts, Cash and the ledger exports say when a foreign balance was revalued instead of "at booked rates".
- FX rates page, revaluation run page, nav, ⌘K, help article, seed rate.

**Not in this slice:**
- A CBN rate feed or any fetching (Q9: rates are typed in R1). The board's "Fetched automatically" and per-bank columns are departures (§7).
- The board's *Overrides* panel (receipts whose rate differs, with approval). No approval exists for an edited rate (Q9). A read-only "Receipts at an edited rate" list is a follow-up if pilots ask.
- Pre-filling the CBN rate on **New subscription** (Sales' `lastRates` and FX tolerance) and on **Record refund payment** (Q10).
- Revaluing every company at once from All companies (Q9 below). Each company is revalued on its own.
- Cross-currency receipts, foreign bills and their realised FX (R2). Realised FX in R1 stays where slice 2 built it: refund due and refund payment.
- Reversing a revaluation (0078: corrected by running again).
- Revaluing anything that isn't flagged *revalues*: 2200, 2210, inventory, advances, prepayments, equity (spec; IAS 21.23).

**Codebase facts that shaped this:**
- Only 1150's bank children and 2220 are *revalues* in template v1. Manual journals put foreign amounts only on foreign bank children (slice 5 Q4), so no other account holds a foreign balance.
- `journal_lines_amounts` already allows a foreign line with currency amount 0 and any naira (adjustment lines), as long as it carries a rate, source and date. `line()` drops a zero amount, so revaluation needs its own line helper.
- 2220 lines carry the sale (`subscription_id`, required) and the project and buyer. The *Refunds payable* control check (`checks.ts`) sums 2220 per sale in naira against each refund's naira at the refund's rate. A revaluation line would read as drift, so that check must ignore revaluation entries.
- `post()` takes a source's company from its table, reads books FOR SHARE, and treats `OPENING_SOURCES` as dated exactly on the start date. A builder that reads stored inputs fits it as is.
- `journal_entries_open` (0090) refuses any entry dated on or before the start unless its source is an opening one. `journal_entries_source_event` lists the allowed (source, event) pairs; 0093 showed how to rewrite it NOT VALID and validate it after adding an enum value in the previous migration.
- Record receipt's rate today is the last receipt's rate for that currency in the organization (or the sale's), whatever its date (`receipts-read.ts`). The sheet never knows the received-on date's rate.
- Today is 28 Dec 2026. Seeded books start 30 Nov 2026, so 31 Dec 2026 is the seed's first revaluable month-end, from 31 Dec. Rates can't be dated in the future, so the e2e needs its own world (§9).

## 2. Domain model

| Entity | Owned by | Notes |
|---|---|---|
| **FX rate** (`fx_rates`, new) | organization (0077) | Currency, rate date, naira per unit, source, note, entered by. Live or withdrawn. One live rate per currency, day and source. |
| **Offered rate** | read model | For a currency and day D: the latest live rate dated D − 7 … D, CBN, then bank, then manual. What Record receipt pre-fills and a run pre-selects. |
| **Revaluation run** (`fx_revaluations`, new) | company | Kind `month_end` or `start`, the date, who. Posts one entry (source `fx_revaluation` or `opening_revaluation`, event `posted`). Append-only. |
| **Revaluation input** (`fx_revaluation_lines`, new) | company (through its run) | One per unit examined: account, currency, sale dimensions or bank account, currency balance, carrying naira, the rate (key and copied value, source, date), new naira, difference. Append-only. |
| **Revaluation unit** | read model | A revalues account × currency (× sale on 2220), as at a day, from lines (0078). |

### Lifecycle
```
FX rate:   added ──(no record cites it)──▶ corrected (version + 1) · removed
             │
             └──(a receipt, sale, refund payment, opening or draft line, or a run cites it)──▶ used
                                                                                     │
                                                                  Withdraw (reason) ─▶ withdrawn (kept, struck)

Run:       preview (worked out, nothing stored) ──Post revaluation──▶ posted (run + inputs + entry, one transaction)
                                                 └─ nothing changed ─▶ nothing stored, "Nothing to revalue"
```

### Rules
1. **Rates.** Currency USD, GBP or EUR. Date on or before today in Lagos. Rate above 0, up to 6 decimals. One live rate per (currency, date, source). A rate more than 10% from the previous live rate for that currency asks to confirm ("₦19,750.00 is 900% above the last GBP rate, ₦1,975.00 on 31 Dec 2026. Add it anyway?"). That is a typo guard, not a refusal.
2. **Used** (0077): a receipt, refund payment, sale, opening balance line or journal draft line in the organization with the same currency, date, source and value, or a revaluation input pointing at it. A used rate can't be corrected or removed, only withdrawn.
3. **Offered rate:** latest live rate on or before D, within 7 days, source order CBN official, bank, manual. None in the window = no rate.
4. **Revaluable dates for a company:**
   - month-ends after the books' start and after `locked_through`, on or before today in Lagos (the month-end day itself counts, Q8), the latest 24;
   - plus the start date, kind `start`, while nothing is locked and the openings hold a foreign amount on a revalues account (Q5).
   Books started, catch-up finished and not stopped.
5. **Units and figures** as 0078: per unit as at D, currency balance and carrying naira from lines; new = round half up (balance × rate, 2); difference = new − carrying. A currency with any unit whose balance or carrying is not zero needs a rate.
6. **Entry:** one line per unit whose difference isn't 0, on that unit's account, in its currency, currency amount 0, the rate copied, debit when the difference is positive. Then one naira line per currency, the net of that currency's differences, to `fx_unrealised` (7110), or to `opening_balance_equity` (3200) for a start run. Debits equal credits exactly; no rounding line.
7. **Running again** posts only remaining differences. Nothing left: nothing stored, notice only.
8. **Settled units** (currency 0, carrying not 0) revalue to 0, to 7110 (Q6).
9. **Optimistic.** The post carries the preview's digest (rates chosen plus each unit's key and difference). If anything changed, the post is refused with "The balances changed since you looked. Check the figures and post again." and the page refreshes in place.
10. **Not an approval** (spec, Approvals). Revaluation and rates are audited. The entry names who posted it.

## 3. Database

**`0104_fx_rates_and_revaluation`** (generated):
- **Enums:**
  - `ledger_source` gains `fx_revaluation` and `opening_revaluation` (ADD VALUE IF NOT EXISTS, as 0092 did);
  - new `fx_revaluation_kind` (`month_end`, `start`).
- **`fx_rates`:**
  - **Columns:**
    - `id`, `organization_id`;
    - `currency char(3) not null`;
    - `rate_date date not null`;
    - `rate numeric(18,6) not null`;
    - `source fx_rate_source not null` (the existing enum);
    - `note text`;
    - `entered_by_user_id` (FK users, restrict);
    - `version integer not null default 1`;
    - `withdrawn_at timestamptz`, `withdrawn_by_user_id`, `withdraw_reason text`;
    - timestamps.
  - **Keys:** `unique (org, id)`; partial unique `(org, currency, rate_date, source) where withdrawn_at is null`.
  - **Checks:**
    - currency in ('USD','GBP','EUR');
    - `rate > 0` and not NaN;
    - the three withdraw fields all set or all null;
    - `withdraw_reason` 3–300 characters;
    - note null or 1–200 characters;
    - `version >= 1`.
  - **Indexes:** `(org, currency, rate_date desc)` (the offered rate and the list); `(entered_by_user_id)`; `(withdrawn_by_user_id)`.
- **`fx_revaluations`:**
  - **Columns:** `id`, `organization_id`, `entity_id`, `kind fx_revaluation_kind not null`, `revalued_on date not null`, `posted_by_user_id` (FK users), timestamps.
  - **Keys:** `unique (org, id)`; FK `(org, entity)` → `books_settings (organization_id, entity_id)`.
  - **Checks:** `kind <> 'month_end' or revalued_on = (date_trunc('month', revalued_on) + interval '1 month - 1 day')::date`.
  - **Indexes:** `(org, entity, revalued_on desc, created_at desc)`; `(posted_by_user_id)`.
- **`fx_revaluation_lines`:**
  - **Columns:**
    - `id`, `organization_id`, `entity_id`, `revaluation_id`;
    - `position smallint not null`;
    - `account_id`;
    - `currency char(3) not null`;
    - `subscription_id uuid`, `contact_id uuid`, `project_id uuid` (2220 units; no foreign key on sale and buyer, as 0066 for lines);
    - `collection_account_id uuid` (bank units);
    - `currency_balance numeric(14,2) not null` (signed, debit positive);
    - `carrying_ngn numeric(14,2) not null` (signed);
    - `fx_rate_id uuid not null`, `fx_rate numeric(18,6) not null`, `fx_rate_source fx_rate_source not null`, `fx_rate_date date not null`;
    - `new_ngn numeric(14,2) not null`, `difference_ngn numeric(14,2) not null`;
    - timestamps.
  - **Keys:**
    - `unique (org, id)`;
    - `unique (org, revaluation_id, position)`;
    - FK `(org, entity, revaluation_id)` → `fx_revaluations` (add `unique (org, entity, id)` there);
    - FK `(org, account_id)` → `ledger_accounts`;
    - FK `(org, fx_rate_id)` → `fx_rates (org, id)` **on delete restrict**;
    - FK `(org, collection_account_id)` → `collection_accounts`;
    - FK `(org, project_id)` → `projects`.
  - **Checks:**
    - `currency <> 'NGN'` and known;
    - `new_ngn = round(currency_balance * fx_rate, 2)` (Postgres rounds numeric half away from zero, as decimal.js `ROUND_HALF_UP` does);
    - `difference_ngn = new_ngn - carrying_ngn`;
    - NaN refused in every numeric column;
    - `position between 1 and 5000`;
    - a sale unit has `subscription_id` and no `collection_account_id`, or the other way round.
  - **Indexes:** `(org, revaluation_id)`; `(org, fx_rate_id)` (the used check and the guard); `(org, account_id)`.
- **Usage lookups** (0077's "used"): partial indexes `(organization_id, currency, fx_rate_date) where fx_rate is not null` on `receipts`, `refund_payments` and `subscriptions`. Pilot tables are small, so a plain index, written `CREATE INDEX IF NOT EXISTS`; each build holds SHARE on its table (writes wait, reads don't) until the migrator commits. The PR description gives devops the row counts query and the `CONCURRENTLY` fallback (same names, built by hand first) if any is over 1M rows. `opening_balance_lines` and `journal_draft_lines` are read by `(org, currency, fx_rate_date)` with no new index (hundreds of rows).
- **Schema checks moved by hand:** if drizzle-kit writes the rewritten `journal_entries_source_event` into 0104, move it to 0105. A new enum value can't be used in the transaction that adds it, which is why 0092 and 0093 split.

**`0105_fx_revaluation_guards`** (custom SQL, as 0093, 0100 and 0103):
1. **`journal_entries_source_event`** dropped and re-added NOT VALID with `('fx_revaluation','posted')` and `('opening_revaluation','posted')`, then validated (one scan of `journal_entries`). The DROP and ADD take ACCESS EXCLUSIVE, and the migrator runs every pending migration in one transaction, so `journal_entries` can't be read or written until it commits, the scan included; the NOT VALID split only helps if 0105 ever runs on its own. `LEDGER_SOURCE_EVENTS` gains both pairs; `OPENING_SOURCES` gains `opening_revaluation`.
2. **`journal_entries_open`**, `CREATE OR REPLACE`: `opening_revaluation` joins `opening_balance` and `opening_position` as dated exactly the start date. The lock check stays first, so a start run is refused once any month after the start is locked.
3. **`fx_rates_guard`** (before update, delete; truncate refused):
   - `organization_id`, `currency`, `rate_date`, `source`, `entered_by_user_id` and `created_at` never change;
   - `rate`, `note` and `version` change only while not withdrawn and no `fx_revaluation_lines` row names the rate;
   - the withdraw fields go from null to set once, never back (withdrawing doesn't bump the version: nothing can change after it);
   - delete refused once withdrawn or named by a revaluation input (the FK restricts too).
   The copied uses (receipts and the rest) are checked in the service, under the row lock (§5). The database can't see them without a key, and 0077 keeps receipts untouched.
4. **`fx_revaluations_append_only`**, **`fx_revaluation_lines_append_only`**: no update, delete or truncate.
5. **`fx_revaluations_open`** (before insert):
   - `month_end`: `PERFORM ledger_source_open(org, entity, revalued_on, 'a revaluation')`, so locks and the start refuse it with 0103's hint;
   - `start`: books started, `revalued_on = ledger_start_on`, `locked_through is null`, else `check_violation` `fx_revaluation_start`.
6. **`fx_revaluation_lines_check`** (before insert):
   - the account is in the run's organization and `revalues = true`; when the difference isn't 0, it is also live and on in the run's company (an archived account with nothing to move can still be listed);
   - the account's currency, when it has one (bank children), equals the line's;
   - the rate row is live, its currency equals the line's, and its rate, source and date equal the copies;
   - `fx_rate_date <= revalued_on`.
7. **`fx_revaluations_posted`** (deferred constraint trigger on `fx_revaluations`, at commit):
   - a `posting_links` row (source `fx_revaluation` for `month_end`, `opening_revaluation` for `start`; event `posted`; outcome `posted`) exists;
   - its entry is in the run's company and dated `revalued_on`;
   - the entry's lines are exactly the inputs with a difference other than 0 (same account, currency, currency amount 0, rate copies, dimensions, naira = |difference| on the side of its sign), plus at most one naira line per currency on the `fx_unrealised` account (`opening_balance_equity` for `start`) equal to that currency's net, and nothing else.

   So a run can't commit without its entry, and the entry can't say anything its inputs don't.

**Migration safety:**
- 0104 adds enum values, three empty tables and three small partial indexes.
- 0105 adds triggers to the new tables, replaces one function atomically, and re-adds one check on `journal_entries`, holding ACCESS EXCLUSIVE on it (no reads or writes) until the migration commits.
- 0104's three index builds hold SHARE on `receipts`, `subscriptions` and `refund_payments` (writes wait) until the migrator commits.
- No existing row changes and no backfill.
- Pre-deploy queries for the PR description: `select count(*)` from `journal_entries` (the validate's scan), `receipts`, `subscriptions` and `refund_payments` (the index builds; over 1M rows, build that index `CONCURRENTLY` by hand first under the same name).

## 4. Contract (`packages/shared/src/ledger/fx.ts` and `fx-words.ts`, zod)

Pure helpers beside the schemas, used by the API and the web:
- `offeredRate(rates, currency, on)`: rule 3; `RATE_LOOKBACK_DAYS = 7`.
- `revalueUnit(balance, carrying, rate)` → `{ newNgn, difference }`: half up once, decimal.js.
- `rateDifferencePercent(rate, cbn)` → "2.1": |rate − cbn| / cbn × 100, one decimal, half up.
- `rateJump(rate, previous)` → percent, or null under `RATE_JUMP_CONFIRM_PERCENT = 10`.
- `rateLabel(rate)` → "CBN · Fri 8 Jan 2027" (the weekday only when the rate's date isn't the day asked for, otherwise "CBN · 8 Jan 2027").
- `revaluationDigest(preview)`.

These are product rules, not statutory values (CLAUDE.md non-negotiable 11 is about tax and payroll law). They live in one place, named, tested.

```ts
fxCurrency = z.enum(['USD','GBP','EUR'])
fxRateRow = z.object({ id, currency: fxCurrency, date: isoDate, rate: z.string(), source: fxRateSource,
  note: z.string().nullable(), enteredBy: z.string(), enteredAt: at, version: z.number().int(),
  used: z.boolean(), usedBy: z.string().nullable(),          // "RCT-0031" or "Revaluation 31 Dec 2026 · Parkview…"
  withdrawn: z.object({ at, by: z.string(), reason: z.string() }).nullable() })
listFxRatesInput = paginationInput.extend({ currency: fxCurrency.optional(), source: fxRateSource.optional(),
  from: isoDate.optional(), to: isoDate.optional(), withdrawn: z.boolean().default(false) })
latestRates = z.object({ today: isoDate, currencies: z.array(z.object({ currency: fxCurrency,
  offered: z.object({ id, rate: z.string(), source: fxRateSource, date: isoDate, label: z.string() }).nullable(),
  weekAgo: z.string().nullable(), changePercent: z.string().nullable() })) })
addFxRateInput = z.strictObject({ currency: fxCurrency, date: isoDate, rate: fxRate, source: fxRateSource,
  note: z.string().trim().min(1).max(200).optional(), confirmJump: z.boolean().default(false) })
correctFxRateInput = z.strictObject({ id, version: z.number().int().min(1), rate: fxRate,
  note: z.string().trim().min(1).max(200).nullish(), confirmJump: z.boolean().default(false) })
removeFxRateInput = z.strictObject({ id, version: z.number().int().min(1) })
withdrawFxRateInput = z.strictObject({ id, version: z.number().int().min(1),
  reason: z.string().trim().min(3).max(300) })

revaluationKind = z.enum(['month_end','start'])
rateRef = z.object({ id, rate: z.string(), source: fxRateSource, date: isoDate, label: z.string() })
revaluationUnit = z.object({ key: z.string(), accountId: id, accountLabel: z.string(),   // "1150-01 Bank: Access GBP ··4410"
  currency: fxCurrency, sale: z.string().nullable(),                                   // "SUB-0098" on 2220
  balance: signedMoney, carryingNgn: signedMoney, rate: rateRef.nullable(), newNgn: signedMoney.nullable(),
  difference: signedMoney.nullable(), settled: z.boolean() })                          // currency 0, naira left
revaluationPreview = z.object({ entityId: id, companyName: z.string(), on: isoDate, kind: revaluationKind,
  label: z.string(),                                                                    // "31 Dec 2026" / "the start, 30 Nov 2026"
  rates: z.array(z.object({ currency: fxCurrency, chosen: rateRef.nullable(), options: z.array(rateRef).max(10),
    missing: z.boolean(), usedByLastRun: z.boolean() })),
  units: z.array(revaluationUnit).max(5000), changed: count,
  totals: z.array(z.object({ currency: fxCurrency, net: signedMoney })), net: signedMoney,
  offsetAccount: z.string(),                                                            // "7110 FX gains and losses: unrealised"
  blocked: revaluationBlock.nullable(), digest: z.string(), runs: z.array(runSummary).max(20),
  neverRevalued: z.array(z.string()) })                                                 // "Buyer money held", …
revaluationBlock = z.enum(['not_started','posting','stopped','locked','before_books','not_reached',
  'start_locked','rate_missing','account_unusable','nothing'])
revaluationInput = z.strictObject({ entityId: id, on: isoDate,
  rates: z.array(z.strictObject({ currency: fxCurrency, rateId: id })).max(3).default([]) })
postRevaluationInput = revaluationInput.extend({ digest: z.string().min(1).max(200) })
runSummary = z.object({ id, kind: revaluationKind, on: isoDate, entryId: id, number: z.string(),
  postedAt: at, by: z.string(), changed: count, net: signedMoney, rates: z.array(rateRef) })
revaluationCompany = z.object({ entityId: id, companyName: z.string(), state: booksViewState,
  startOn: isoDate.nullable(), lockedThrough: isoDate.nullable(),
  dates: z.array(z.object({ on: isoDate, kind: revaluationKind, label: z.string(),
    lastRun: runSummary.nullable() })).max(25),
  history: z.array(runSummary).max(24), canRun: z.boolean() })
receiptRateInput = z.strictObject({ subscriptionId: id, on: isoDate })
receiptRate = z.object({ cbn: rateRef.nullable() })
```

**Procedures.** `accountingContract.fx` on `forFeature('finance.ledger')`:

| Procedure | In → out | Errors |
|---|---|---|
| `fx.rates.list` | `listFxRatesInput` → `paginated(fxRateRow)`, newest date first | – |
| `fx.rates.latest` | `{}` → `latestRates` | – |
| `fx.rates.add` | `addFxRateInput` → `fxRateRow` | CONFLICT `rate_exists` ("There's already a CBN GBP rate for 31 Dec 2026: ₦1,975.00. Correct it instead."; data `{ id }`); `rate_jump` (data `{ previous, percent }`, until `confirmJump`). BAD_REQUEST `date_in_future` ("Rates can't be dated after today."). |
| `fx.rates.correct` | `correctFxRateInput` → `fxRateRow` | NOT_FOUND. CONFLICT `stale`; `rate_used` ("RCT-0031 used this rate, so it can't be changed. Withdraw it and add the right one."); `rate_withdrawn`; `rate_jump`. |
| `fx.rates.remove` | `removeFxRateInput` → `void` | NOT_FOUND. CONFLICT `stale`, `rate_used`, `rate_withdrawn`. |
| `fx.rates.withdraw` | `withdrawFxRateInput` → `fxRateRow` | NOT_FOUND. CONFLICT `stale`, `rate_withdrawn`, `rate_not_used` ("Nobody has used this rate yet. Correct or remove it instead."). |
| `fx.revaluation.company` | `{ entityId }` → `revaluationCompany` | NOT_FOUND (another organization's or an out-of-scope company). FORBIDDEN `company_level_required`. |
| `fx.revaluation.preview` | `revaluationInput` → `revaluationPreview` (blocked states come back inside, not as errors, so the page can say why) | NOT_FOUND; BAD_REQUEST `not_revaluable_date` (not a month-end or the start); `rate_not_offered` (a picked rate outside the window, withdrawn, or another currency) |
| `fx.revaluation.post` | `postRevaluationInput` → `{ run: runSummary, notice }` | NOT_FOUND. BAD_REQUEST `not_revaluable_date`, `rate_not_offered`. CONFLICT: `books_not_started`; `catching_up` and `catch_up_stopped` (slice 6's words); `books_locked` ("December 2026 is locked for Victoria Gardens Dev. Ltd. Ask for December to be reopened to revalue it."); `before_books`; `not_reached` ("31 Jan 2027 hasn't come yet. Revalue on or after that day."); `start_locked` ("Victoria Gardens Dev. Ltd's books are locked through 31 Dec 2026, so the start can't be revalued. Ask for December to be reopened."); `rate_missing` ("Add the GBP closing rate for 31 Dec 2026 first."); `account_unusable` ("Bank: Access GBP ··4410 is archived but still holds £120.00. Restore it to revalue it."); `revaluation_changed`; `nothing_to_revalue` ("Nothing to revalue. Every foreign balance is already at the 31 Dec 2026 rate."). |
| `fx.revaluation.run` | `{ id }` → `runSummary` + `units` (the stored inputs, for history and audit) | NOT_FOUND |

**Payments** (`receipts` contract, its own feature): `receipts.rate` `receiptRateInput` → `receiptRate`. The CBN rate offered for the day in the sale's currency (CBN only: the pre-fill names CBN). `null` for a naira sale or with `finance.ledger` unavailable. NOT_FOUND for another organization's or an out-of-scope sale. `receipts.draft` gains `cbnRate: rateRef.nullable()` for today, so the sheet opens with it and only asks again when the date changes.

**Changes to existing schemas and words:**
- `ledger/enums.ts`: `LEDGER_SOURCES` + `fx_revaluation`, `opening_revaluation`; `LEDGER_SOURCE_EVENTS` + both with `['posted']`; `OPENING_SOURCES` + `opening_revaluation`.
- `ledger/month-lock.ts`: `CLOSE_CHECK_KEYS` + `revaluation` (appended, so stored snapshots keep their meaning); `checkLink` + `{ kind: 'revaluation', entityId, on }`.
- `ledger/words.ts`: `AT_BOOKED_RATES` stays for accounts never revalued; new `revaluedWords(on, laterBooked)` → "at the 31 Dec 2026 rate" / "revalued 31 Dec 2026, later money at booked rates".
- `ledger/views.ts`: bank balance rows gain `revaluedOn: isoDate.nullable()` and `laterBooked: z.boolean()`.
- `common/errors.ts`: conflicts `rate_exists`, `rate_jump`, `rate_used`, `rate_withdrawn`, `rate_not_used`, `not_reached`, `start_locked`, `rate_missing`, `account_unusable`, `revaluation_changed`, `nothing_to_revalue`; bad requests `date_in_future` (exists), `not_revaluable_date`, `rate_not_offered`.
- `audit/labels.ts`: `finance.fx_rate.added`, `.corrected`, `.removed`, `.withdrawn`, `finance.revaluation.posted`.

## 5. Services

**Rates (`apps/api/src/modules/ledger/fx/rates.ts`, `rates-used.ts`).**
- **List** filters by `organization_id` from context, paginated with `pageOffset` / `toPage`. `used` and `usedBy` are worked out for the page's rows in one query per kind (receipts, refund payments, sales, opening lines, draft lines, revaluation inputs), matching currency, date, source and value.
- **Add** inside a transaction:
  - `pg_advisory_xact_lock` on (org, currency, date, source), so two adds of the same rate queue and the second gets `rate_exists`;
  - the jump check against the previous live rate for the currency;
  - insert;
  - audit `finance.fx_rate.added` (currency, date, rate, source).
- **Correct / remove / withdraw**:
  - `select … for update` on the rate;
  - version check;
  - the used check (rule 2) run under that lock. Record receipt reads the offered rate FOR SHARE (below), so a correction can't land between a receipt reading the rate and committing with it.
  - write;
  - audit with before and after.
  - Correct and withdraw keep the row; remove deletes it (allowed only unused, so no history is lost; the audit keeps what it was).
- **Scope:** add needs Accounting create in at least one company; correct, remove and withdraw need Accounting edit for every company (a member limited to companies gets FORBIDDEN "Only people with Accounting for every company can change a rate. Ask your organization owner."). Rates aren't entity-scoped data, so there is no `entityScope` filter. Isolation is the organization.
- **Offered rate** (`fx/offered.ts`): `offeredRate(tx, org, currency, on, { lock })` reads the live rates `on − 7 … on` by the `(org, currency, rate_date desc)` index and applies the shared rule. `lock: 'share'` takes the chosen row FOR SHARE.

**Record receipt (`payments/receipts-read.ts`, `receipts.service.ts`, through `modules/ledger/seam.ts`).**
- The seam exports `offeredRate`. Payments imports it from the seam only (`module-boundaries.test.ts`).
- `draft` returns `cbnRate` for Lagos today. `receipts.rate` returns it for any day, after the usual receipt access (`receipt-access.ts`: the sale's company in scope, Finance create).
- **On record**, for a foreign receipt:
  - read the CBN rate offered for `receivedOn` FOR SHARE;
  - when there is one, add to the `payments.receipt.recorded` audit metadata `{ cbnRate, cbnDate, edited: rate ≠ cbnRate, offPercent }`;
  - nothing is refused for differing (Q9). The receipt row, its PDF and its posting are unchanged.

**Revaluation units (`fx/units.ts`).** One query per company and day:
```sql
select l.account_id, l.currency, l.subscription_id, min(l.contact_id), min(l.project_id),
       a.collection_account_id, sum(l.currency_amount) as balance, sum(l.debit - l.credit) as carrying
from journal_lines l join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
where l.organization_id = $org and l.entity_id = $entity and a.revalues and l.currency <> 'NGN'
  and l.entry_date <= $on
group by l.account_id, l.currency, case when a.collection_account_id is null then l.subscription_id end,
         a.collection_account_id
having sum(l.currency_amount) <> 0 or sum(l.debit - l.credit) <> 0
```
- It runs on the account-and-date index (0098 covers `debit`, `credit`, `currency_amount`; the few revalues accounts bound it).
- Bank children are one unit per account. 2220 is one unit per sale and currency.
- The result is sorted: bank accounts by code, then 2220 by sale number.
- Labels come from `ledger_accounts` and sale numbers through `saleLabels` (the checklist's helper).

**Preview (`fx/preview.ts`).**
1. `companyInScopeForRead`.
2. Classify the date:
   - a month-end after the start → `month_end`;
   - the start date with foreign openings → `start`;
   - else `not_revaluable_date`.
3. Read the books: `blocked` from not started, catch-up, lock, not reached.
4. Read the units as at the date.
5. For each currency that has units:
   - the rate is the picked one if given and offered, else the one the latest run on that date used (so a second run keeps the first's rate unless changed), else the offered rate;
   - `options` are every live rate in the window.
6. Work out each unit with `revalueUnit`.
7. Totals, `changed`, `digest`; the runs already posted on that date; the never-revalued list (accounts with `contract_liability` and `buyer_charges_held` roles, plus "prepayments, advances, land and buildings"; worded in `fx-words.ts`).
8. An archived or switched-off account with a difference → `account_unusable`. Nothing changed → `nothing`.

It runs in one read (`consistentRead`), never holds a lock, and stays under 200 ms (§9 perf).

**Post (`fx/post-run.ts`), `postRevaluation(ctx, input)`:**
1. `companyInScope` (refuses archived companies); validate the date's kind.
2. One write transaction: `holdBooks` (company lock, shared), then `books_settings … for update`. In-flight postings finish first and new ones wait the few milliseconds the run takes. This is slice 6's lock order.
3. Re-check under the lock:
   - started;
   - catch-up finished and not stopped;
   - `month_end`: not locked (`closedFor`), after the start, on or before Lagos today;
   - `start`: the start date with nothing locked.
4. Each chosen rate: `select … for share` and still offered (`rate_not_offered`, `rate_missing`).
5. Work out the units and figures again in this transaction (the same functions as the preview). Digest differs → `revaluation_changed`. Nothing changed → `nothing_to_revalue`, and nothing is written.
6. Insert the run, then its inputs (every unit examined, `position` in the preview's order).
7. `post(tx, ctx, { source: kind === 'start' ? 'opening_revaluation' : 'fx_revaluation', id: run.id, event: 'posted' })`.
8. Audit `finance.revaluation.posted`: company, date, kind, entry number, per-currency rate (value, source, date) and net, changed count.
9. Notice "Revaluation at 31 Dec 2026 posted · JE-0231 · ₦189,000.00 gain" ("… · ₦52,400.00 loss", "… · net ₦0.00" when gains and losses cancel).

**The source (`sources/fx-revaluation.ts`)**, registered in `post.ts`'s `SOURCES` for both source types, table `fx_revaluations`:
- `build` reads the run and its inputs only.
- Lines: per input with `difference ≠ 0`, `revaluationLine({ accountId }, side, currency, |difference|, fx copies, dims)` (a new helper in `lines.ts`: foreign currency, amount `'0'`, the rate). Then per currency, `ngnLine({ role }, …, net, {}, 'GBP at ₦1,975.00 · 31 Dec 2026')` with role `fx_unrealised`, or `opening_balance_equity` for a start run.
- `assertBalanced` (exact; throws `LedgerBuildError` otherwise, which rolls the run back).
- Description "Revaluation at 31 Dec 2026", or "Revaluation at the start, 30 Nov 2026". Entry date `revalued_on`. `fresh` header.
- `accountsFor` works with it unchanged.

**Company (`fx/company.ts`).** `booksStatuses` (exists) plus the revaluable dates (rule 4) with each date's last run, plus the last 24 runs. `canRun` from Accounting create in the company.

**Close checklist (`close/checklist/revaluation.ts`)**, registered after `suspense` (the spec's item 7 comes before the control accounts):
- `feature: null`.
- `run(tx, scope)`: units as at `scope.span.through`; per currency the rate the latest run on that day used, else the offered rate.
- Answers:
  - **Done** "Foreign balances are at the 31 Dec 2026 rate" (or "No foreign balances", done).
  - **Open** "3 foreign balances aren't at the 31 Dec 2026 rate · ₦189,000.00" (amount = Σ |difference|, rows up to 5 "Bank: Access GBP ··4410 · +₦189,000.00").
  - **Open** "Add the GBP closing rate for 31 Dec 2026 first." (count = currencies missing).
- `link: { kind: 'revaluation', entityId, on: through }`.
- A span checks its last day only (0078).

**Refunds payable check (`close/checklist/checks.ts`):** the 2220 `sums` call gains `more: sql\`e.source_type not in ('fx_revaluation','opening_revaluation')\``. Nothing else in the control checks changes. 2200 and 2210 are never revalued, and their sums are untouched.

**Bank balances (`views/balances.ts`).** Per foreign bank account:
- `revaluedOn` = the date of the latest run, on or before the day read, that stored the account as a unit (its `fx_revaluation_lines` by `collection_account_id`). A run that found the account already at the rate counts, though it posted no line on it;
- `laterBooked` = any line on it with a currency amount other than 0 dated after that day, or posted after that run's entry (a later entry number in the company), so a receipt dated on the run's day but recorded after the run counts.
- Cash per currency ignores an account holding nothing in its currency or in naira. Otherwise `revaluedOn` is null if any account in the currency was never revalued, and `laterBooked` is set if any account was booked after its run or the accounts' run dates differ.

One extra grouped query over the same index, still inside slice 4's 200 ms budget. Exports' "Naira at booked rates" becomes "Naira at booked rates, adjusted at each revaluation".

**Router (`accounting.router.ts`, `fx` branch):**
- view: `requirePermission('accounting', 'view', 'see FX rates')`;
- add rate and run revaluation: `requirePermission('accounting', 'create', 'add FX rates and revalue')`;
- correct, remove, withdraw: `requirePermission('accounting', 'edit', 'change FX rates')`, plus the every-company check in the service;
- `companyLevel` on the revaluation procedures; two-step for Accounting above view (built);
- rate limits: reads 120 a minute; add, correct, remove, withdraw 30; post 10.

`receipts.rate` sits in `payments.router.ts` with Record receipt's permission (`finance.create`, "record receipts") and its 120-a-minute read limit.

## 6. Permissions

| Procedure | Module × action | Default roles | Limits |
|---|---|---|---|
| `fx.rates.list`, `.latest` | `accounting.view` | Owner, Admin, Finance | Organization data; a member limited to projects is refused (`companyLevel`) |
| `fx.rates.add` | `accounting.create` | Owner, Admin, Finance | Accounting create in at least one company; two-step |
| `fx.rates.correct`, `.remove`, `.withdraw` | `accounting.edit` | Owner, Admin, Finance | Accounting edit with every company (no entity limit), Q7; two-step |
| `fx.revaluation.company`, `.preview`, `.run` | `accounting.view` | Owner, Admin, Finance | Company-level; company in scope, else NOT_FOUND |
| `fx.revaluation.post` | `accounting.create` | Owner, Admin, Finance | Company in the member's create scope; archived company refused; two-step |
| `receipts.rate` | `finance.create` | Owner, Admin, Finance | The sale's company in scope (as Record receipt) |

- Missing Accounting answers FORBIDDEN in the helper's words ("Only owners, admins and finance staff can add FX rates and revalue. Ask your organization owner.").
- The procedure-guard, isolation and permissions-matrix walks gain the eleven procedures.

## 7. UI

| Screen | SCREENS | Board | Route |
|---|---|---|---|
| **FX rates** | row 183 | [FXRates](../design/claude-design/FXRates.dc.html) + Dark, Mobile, MobileDark | `/finance/accounting/fx-rates?currency=&from=&to=&withdrawn=&page=` |
| Add rate, Correct rate, Withdraw rate sheets | row 183 | FXRates "Override rate" dialog (pattern only) | sheets over the page |
| **Revaluation** (one company) | new row "Revaluation run" | none: FXRates table style, PeriodClose card and footer | `/finance/accounting/revaluation?entity=&on=` |
| Record receipt: CBN pre-fill, Edited, differs | row 168 | [RecordReceipt](../design/claude-design/RecordReceipt.dc.html) | the existing sheet |
| Month locking: the ninth item | row 188 | PeriodClose | existing |
| Bank accounts, Cash tile: revalued wording | rows 177, 163 | Finance | existing |

**Reuse.**
- `PageHeader`, `DataTable` with the shared pagination (add-list-page recipe), `SheetFrame`, `LoadError`, `EmptyState`, `@vento/ui` Badge and tokens.
- `company-pick.tsx`, `books-notice.tsx`, `close/check-row.tsx` (the new link kind), `period-picker.tsx`'s month labels.
- `features/finance/record/fx-fields.tsx` (extended, not replaced), `components/money-input.tsx` patterns for the rate field.

**FX rates page.**
- `PageHeader` "FX rates" · "Rates you add here are offered on receipts and used to revalue foreign balances at month-end. They aren't fetched." · primary **Add rate** (Accounting create).
- **Latest strip** (the board's "Today" table, one card per currency on phones): "GBP · ₦1,975.00 · CBN · 31 Dec 2026 · +0.8% on a week ago", "USD · No rate in the last 7 days" (amber, with **Add USD rate**), "EUR …". It reads what Vento offers today.
- **Rates list**: Date · Currency · Rate (₦ per 1) · Source · Note · Entered by · Status ("Used by RCT-0031", "Not used yet", "Withdrawn 2 Jan by Tunde Ola: 'Typed 1,975 for 1,957'" struck through). Chips *All*, *GBP*, *USD*, *EUR*; date range; **Show withdrawn** switch. Row ⋯: **Correct** and **Remove** (unused, Accounting edit with every company), **Withdraw** (used). Items that would be refused are left out, not disabled.
- **Revalue** card at the foot, under the switcher's company: "Victoria Gardens Dev. Ltd · last revalued 30 Nov 2026" · **Revalue at 31 Dec 2026** (the oldest date with something to move, or the latest month-end). Under All companies: "Pick a company to revalue its balances." with the company picker.
- **Empty:** "No rates yet. Add the CBN rate for each currency you receive, and Vento Real Estate offers it on receipts." · **Add rate**.

**Add rate sheet.**
- Fields: "Currency" (GBP, USD, EUR), "Date" (today, max today), "Rate (₦ per 1)", "Source" ("CBN official", "Bank", "Manual"), "Note (optional)".
- Help under Source (Q1): "CBN official: for US dollars the NFEM rate the CBN publishes for the day; for pounds and euros its central rate."
- A jump shows in amber with **Add anyway**; `rate_exists` shows the existing rate with **Correct it**.
- **Add rate** → toast "GBP rate for 31 Dec 2026 added".
- **Correct** is the same sheet with the date, currency and source fixed.
- **Withdraw**: "Withdraw the CBN GBP rate for 31 Dec 2026?" / "RCT-0031 and 2 others used it. They keep ₦1,975.00. Receipts and revaluation stop offering it, and you can add the right rate after." · **Reason** (required) · **Withdraw rate** → **Add the right rate** in the toast.

**Revaluation page (one company).**
- `PageHeader` "Revaluation" · company · **Date** select (rule 4's dates: "31 Dec 2026", "30 Nov 2026 · revalued", "At the start, 30 Nov 2026") · status "Last revalued 30 Nov 2026 · JE-0204 by Tunde Ola".
- **Rates bar**, one row per currency: "GBP · ₦1,975.00 · CBN · 31 Dec 2026" with **Change** (a select of the window's live rates, each labelled). Missing: "No GBP rate for 31 Dec 2026 or the 7 days before." · **Add GBP rate** (opens the Add rate sheet with currency and date filled; on save the page refreshes).
- **Balances table** (spec copy): Account · Balance · Carrying ₦ · Closing rate · New ₦ · Difference. Bank accounts first, then *Refunds payable* per sale ("SUB-0098 · Refunds payable"). Settled rows read "Paid in full · clears ₦0.01". Differences in success (gain) and danger (loss) tokens with a sign and words, never colour alone. Unchanged rows fold under "4 balances already at this rate".
- **Totals:** "Gain ₦189,000.00 to FX gains and losses: unrealised" (or "to Opening balance equity" for the start). Per currency when more than one.
- Note: "Never revalued: buyer money held and buyer charges held (money received in advance stays at the rate on the day it came in), prepayments, advances, land and buildings."
- Footer: **Post revaluation** (Accounting create), sticky on phones. Blocked: off, with the reason linked by `aria-describedby` ("December 2026 is locked for …", "Vento Real Estate is still posting …" with **Open Books settings**, "Add the GBP closing rate for 31 Dec 2026 first.", "Nothing to revalue …"). `revaluation_changed` refreshes the table in place with "The balances changed since you looked." and keeps the picked rates.
- After posting: toast with the notice and **Open JE-0231**. The page shows the run under **Posted on this date** (time, who, entry, rates, net), each opening its stored inputs read-only.
- **States:** skeleton in the final layout; **Try again**; `BooksNotice` when not started; `no-company-card.tsx` without a company in scope; All companies → the company picker.

**Record receipt (row 168).**
- Foreign sale, CBN rate offered for the date: collapsed line "₦1,975/£ · CBN · Thu 31 Dec 2026 · Edit" (the weekday shows when the rate's date isn't the received-on date). Changing *Received on* asks again (debounced, cached per day) and updates the line with a polite live region ("Rate updated to CBN · Mon 4 Jan 2027").
- **Edit** opens rate, source and date as now. Once the rate differs from the offered one: the badge **Edited** and, when a CBN rate was offered, "differs from CBN by 2.1%" (muted, not a warning). Why? stays optional and goes into the note.
- No CBN rate in the window: today's behaviour (the last rate used, "Last rate used, 7 Dec").
- Without `finance.ledger`: today's behaviour.

**Month locking.** The ninth row uses `check-row.tsx`; its link reads **Revalue at 31 Dec 2026**, opening the revaluation page for the company and date; coming back refreshes the checklist. Counts read "of 9".

**Bank accounts and Cash.** "£12,600.00" over "₦24,885,000.00 at the 31 Dec 2026 rate", or "… revalued 31 Dec 2026, later money at booked rates"; "at booked rates" stays only for accounts never revalued.

**Elsewhere.**
- `accounting-nav.ts` gains `fx-rates` ("FX rates", "Rates for receipts and month-end revaluation") after Month locking. Revaluation is reached from FX rates, the checklist and ⌘K, not as its own section.
- ⌘K: "Go to FX rates", "Add FX rate" (Accounting create), "Revalue foreign balances" (the picked company or Pick a company).

**Phones (375 px).** The latest strip as cards; the rates list as cards (date and currency, rate large, source and status beneath, ⋯); sheets full screen with a sticky primary; the revaluation table as one card per balance with the difference on top; 44 px targets.

**Departures from the boards (CHANGES):**
- FXRates:
  - rates typed, not fetched (no "Fetched automatically at 09:00 and 15:00");
  - one row per rate with its source in place of the CBN / GTBank / Access columns;
  - no *Overrides* panel and no "Send for approval" on a rate (Q9);
  - the *Rules* panel becomes help text;
  - a list of all rates with Correct and Withdraw, which the board doesn't show;
  - "Vento uses" is the latest strip.
- RecordReceipt: "Edited" and "differs from CBN by 2.1%" now ship, closing the 13 Dec 2026 departure. Why? stays optional in the note (spec).
- Revaluation run: no board; built from the FXRates and PeriodClose patterns, reviewed by the ui-designer before PR 4.
- PeriodClose: 9 items, not the board's 10, with revaluation added.

**Budgets.** FX rates and Revaluation routes ≤ 25 KB gzip each; sheets lazy; Record receipt's chunk grows by under 2 KB. No new dependency. The ui-designer reviews the FX rates page and sheets before PR 3 opens and the revaluation page before PR 4.

## 8. Files

**packages/shared**
- `src/ledger/fx.ts` (+test): §4 schemas and the pure helpers (`offeredRate`, `revalueUnit`, `rateDifferencePercent`, `rateJump`, `rateLabel`, `revaluationDigest`, `RATE_LOOKBACK_DAYS`, `RATE_JUMP_CONFIRM_PERCENT`).
- `src/ledger/fx-words.ts` (+test): page, sheet, refusal, notice and never-revalued words.
- `src/ledger/enums.ts`, `month-lock.ts`, `words.ts`, `views.ts`: the changes in §4.
- `src/ledger/contract.ts`: `fxContract` on `forFeature('finance.ledger')` in `accountingContract`.
- `src/payments/receipts-schema.ts`, `contract.ts`: `cbnRate` on the draft; `receipts.rate`.
- `src/common/errors.ts`; `src/audit/labels.ts`.

**apps/api**
- `drizzle/0104_fx_rates_and_revaluation.sql` (generated), `drizzle/0105_fx_revaluation_guards.sql` (custom), meta.
- `src/db/schema/fx.ts` (new: `fxRates`, `fxRevaluationKind`, `fxRevaluations`, `fxRevaluationLines`); `ledger.ts` (the source enum, the source–event check); `receipts.ts`, `refunds.ts`, `subscriptions.ts` (the partial usage indexes).
- `src/modules/ledger/fx/rates.ts`, `rates-used.ts`, `offered.ts`, `units.ts`, `preview.ts`, `post-run.ts`, `company.ts`, `runs-read.ts` (new).
- `src/modules/ledger/sources/fx-revaluation.ts` (new); `lines.ts` (`revaluationLine`, `assertBalanced`); `post.ts` (`SOURCES`).
- `src/modules/ledger/close/checklist/revaluation.ts` (new), `registry.ts`, `checks.ts` (the 2220 filter).
- `src/modules/ledger/views/balances.ts`, `views/exports.ts`; `seam.ts` (`offeredRate`).
- `src/modules/ledger/accounting.router.ts`.
- `src/modules/payments/receipts-read.ts`, `receipts.service.ts`, `payments.router.ts`.
- `src/db/seed-fx.ts` (new, idempotent) and the seed runner; `src/ai/ask/help/catalog.ts` (`finance/fx-rates-and-revaluation.md` under `finance.ledger`).
- `src/test/factories.ts` (`createFxRate`); `src/test/e2e-fx.ts` (new fixture world, §9); `isolation.test.ts`, `permissions-matrix.test.ts`, `module-boundaries.test.ts`.

**apps/web**
- `src/features/finance/accounting/fx/fx-page.tsx`, `latest-strip.tsx`, `rates-table.tsx`, `rate-row-menu.tsx`, `rate-sheet.tsx`, `withdraw-sheet.tsx`, `revalue-card.tsx`, `fx-queries.ts`, `fx-search.ts` (+test), `fx-words.ts` (+test) (new).
- `src/features/finance/accounting/revaluation/revaluation-page.tsx`, `rates-bar.tsx`, `balances-table.tsx`, `balance-card.tsx`, `revaluation-footer.tsx`, `posted-runs.tsx`, `run-inputs-sheet.tsx`, `revaluation-queries.ts`, `revaluation-search.ts` (+test), `revaluation-skeleton.tsx` (new).
- `src/routes/_app/_shell/finance/accounting/fx-rates.tsx`, `revaluation.tsx` (new).
- `src/features/finance/record/fx-fields.tsx`, `record-form.tsx`, `use-record.ts` (+tests): the offered rate, Edited, differs.
- `src/features/finance/accounting/accounting-nav.ts` (+test); `close/check-row.tsx`, `close/check-words.ts`; `features/finance/accounts/account-balances.ts`, `account-groups.tsx`; `overview/overview-words.ts`; `features/shell/finance-commands.tsx`.
- `scripts/bundle-check.mjs`: both routes' budgets.
- `e2e/finance/fx-revaluation.spec.ts`, `fx-revaluation-click.spec.ts`, `record-receipt.spec.ts` (the GBP case updated).

## 9. Tests

**Shared (Vitest):**
- `offeredRate`: same day; a Saturday falls back to Friday with the weekday label; 8 days back is none; CBN beats bank and manual on the same day; a newer bank rate beats an older CBN rate (latest date first, then source); withdrawn rows ignored.
- `revalueUnit` at band edges: £12,600 × 1,975 = ₦24,885,000.00 (+189,000.00); half-up at exactly half a kobo, positive and negative (−0.005 → −0.01); currency 0 with carrying ₦0.01 → −0.01; large balances near `numeric(14,2)`'s limit.
- `rateDifferencePercent`: 2,016.50 vs 1,975 → "2.1"; 1,975.99 vs 1,975 → "0.1"; equal → "0.0"; rounding at .05.
- `rateJump` at 10% exactly (no confirm) and 10.01% (confirm).
- No floats (`no-floats.test.ts` covers the new files).

**Service (real Postgres, `withRollback`):**
- **Rates:**
  - add, list, latest;
  - `rate_exists` (and two concurrent adds: one wins);
  - `date_in_future` on the Lagos clock (23:30 UTC on 31 Dec is 1 Jan in Lagos);
  - the jump confirm;
  - correct and remove unused (audited before and after);
  - `rate_used` for each kind of use (a receipt, a refund payment, a sale, an opening line, a draft line, a run);
  - "same day and source, different value" doesn't count as used;
  - withdraw (and `rate_not_used`); add again after a withdraw; `stale`.
- **Every-company rule:** a member limited to one company can add but not correct, remove or withdraw.
- **Record receipt:**
  - `draft.cbnRate` and `receipts.rate` for a weekday, a Saturday (Friday's rate), none in the window, a naira sale (null), `finance.ledger` off (null);
  - the audit metadata on a receipt at the CBN rate (`edited: false`) and at 2,016.50 (`edited: true, offPercent: "2.1"`), worked out from the list even if the request claims otherwise;
  - a rate corrected while a receipt is being recorded waits for it (FOR SHARE) and is then refused as used.
- **Revaluation, golden figures:**
  - £12,600 carried at ₦24,696,000 and ₦1,975 on 31 Dec 2026 → one entry, Dr 1150-01 ₦189,000.00 (currency amount 0, rate 1,975.000000, CBN, 31 Dec 2026), Cr 7110 ₦189,000.00; inputs stored (balance, carrying, rate, new, difference);
  - debits equal credits;
  - the entry rebuilt from the inputs alone equals what posted;
  - 2200 has no unit.
- **No rate:** "Add the GBP closing rate for 31 Dec 2026 first." and nothing written; a rate 8 days old is the same.
- **Second run for the same date:**
  - after a receipt dated 31 Dec into the GBP account (recorded after the first run), only its difference posts;
  - with nothing changed, `nothing_to_revalue` and no row;
  - with a withdrawn-and-re-added rate picked, the difference between the two rates posts and both runs are kept.
- **Next month:** January's run moves only January's change (carrying includes December's line).
- **2220 per sale**, two currencies (a GBP refund and a USD refund): one unit each, one 7110 line per currency.
- **Realised and unrealised together** (the life of a refund):
  - £1,000 due at ₦1,960 (Cr 2220 ₦1,960,000);
  - December revalues at ₦1,975 (Cr 2220 / Dr 7110 ₦15,000);
  - paid in January at ₦1,980 (Dr 2220 ₦1,960,000, Cr bank ₦1,980,000, Dr 7100 ₦20,000);
  - January's run clears the settled unit (Dr 2220 / Cr 7110 ₦15,000).
  - End: 2220 nil in currency and naira, 7110 nil, 7100 ₦20,000 debit, which equals what was paid less what was owed.
- **Kobo residue (slice 2):**
  - a GBP refund paid in three parts leaving ₦0.01 on 2220 with £0 → the next run posts ₦0.01 to 7110, and 2220 is nil;
  - the *Refunds payable* check is done before and after (it ignores revaluation lines), and the revaluation check opens on the residue and closes after the run.
- **Start revaluation (slice 3):**
  - an opening 2220 at the refund's rate and a GBP bank opening at the start's closing rate → a start run moves only 2220, against 3200, dated the start;
  - refused once December is locked (the openings' words);
  - the database refuses an `opening_revaluation` entry dated any other day and a `fx_revaluation` entry dated the start.
- **Locks and books:**
  - a month-end in a locked month → `books_locked` (service), and the raw insert into `fx_revaluations` refused (trigger);
  - before the start → `before_books`;
  - 31 Jan before 31 Jan in Lagos → `not_reached`, and on 31 Jan allowed;
  - not started, catching up, catch-up stopped;
  - an archived GBP account with a balance → `account_unusable`.
- **Checklist:**
  - `revaluation` done with no foreign balances; open with a difference (count, Σ |difference|, rows); open with no rate; done after the run;
  - done when the run used a picked rate (the check reads the run's rate);
  - a span Oct–Nov checks 30 Nov only;
  - the item sits after suspense in order;
  - lock snapshots store the new key;
  - golden thread as at 31 Dec 2026: Parkview's item open until the seed's 31 Dec rate exists (§9 Seed).
- **Bank balances:** `revaluedOn` and `laterBooked` on the GBP account; Cash's foreign line wording.

**Database (`fx/fx.guards.test.ts`, raw SQL):**
- `fx_rates`:
  - update of currency, date or source refused;
  - rate update refused once a revaluation input names it;
  - withdraw fields set once, never cleared;
  - delete refused when used by a run or withdrawn;
  - a second live rate for the same currency, day and source refused; a withdrawn one plus a live one allowed;
  - NaN, zero and negative rates refused.
- `fx_revaluations` and lines: update, delete, truncate refused; `new_ngn` and `difference_ngn` checks; an input on a non-revalues account (2200), on another company's bank child, or with a withdrawn rate refused.
- At commit:
  - a run with no entry refused;
  - an entry with a line that isn't in the inputs refused, or with an offset on the wrong account (7100 for a month-end, 7110 for a start) refused;
  - a missing changed unit refused.
- `journal_entries_source_event` accepts the two new pairs and still refuses odd pairs.

**Races (`fx/fx.races.test.ts`, the committed world as `close.races.test.ts`):**
- A receipt dated 31 Dec into the GBP account in flight (holding books FOR SHARE) while a run posts: the run waits and includes it. In the other order the receipt posts after and the checklist opens.
- Two runs for the same company and date at once: serialised on the books row; the second gets `revaluation_changed` or `nothing_to_revalue`, never a double posting.
- A lock of December during a run: serialised; the loser is `lock_changed` (lock) or `books_locked` (run).
- A rate correction during a run that chose it: the run holds it FOR SHARE, so the correction waits and is then refused as used.

**Isolation and permissions:**
- Another organization's rate id on correct, remove and withdraw → NOT_FOUND. Its company on `revaluation.*` → NOT_FOUND. Its sale on `receipts.rate` → NOT_FOUND.
- Rates list only this organization's.
- A member limited to Victoria Gardens: previews and posts Victoria Gardens only, Parkview NOT_FOUND; sees the organization's rates.
- Viewer, Sales, Facility: FORBIDDEN with the Accounting words. Finance without Accounting create can read, not add or post. A project-limited member gets `company_level_required`.
- Two-step required for add, correct, remove, withdraw and post.
- `finance.ledger` off: NOT_FOUND on every `fx.*`; `receipts.rate` answers null; Record receipt works as before.

**Perf (`fx/fx.perf.test.ts`, `PERF=1`):** 1,000,000 lines in one company with 6 foreign bank accounts and 300 foreign refunds: `fx.revaluation.preview` p95 ≤ 200 ms and post ≤ 400 ms (it holds the books row, so this is the time postings wait; recorded as a departure from 200 ms in §12 if over), with `EXPLAIN` on the units query using `journal_lines_account_date_idx`; the checklist with the ninth item stays inside slice 6's 400 ms.

**Web (Testing Library):**
- Rate sheet: jump confirm, `rate_exists` with **Correct it**, the CBN help text.
- Row menu items per state; the withdraw sheet's words.
- Latest strip states.
- Revaluation table: gain and loss words, settled rows, unchanged fold; rate **Change**; missing rate with **Add GBP rate** round trip; blocked footers; `revaluation_changed` refresh keeps the picked rates.
- `fx-fields`: CBN line with weekday, a date change updates it, Edited and differs appear only after an edit, falls back to the last rate used.
- `check-row` revaluation link.
- 375 px layouts.

**Playwright `e2e/finance/fx-revaluation.spec.ts`** (J-FIN-04 and J-FIN-08 step 2) on the `e2e-fx` world:
- **The world:** organization "Harbour Close Homes", company A with books from 30 Sep 2026; a GBP account with £12,600 received 12 Oct at ₦1,960; a USD sale ended in October with $10,000 due at ₦1,500, $4,000 paid; CBN rates GBP ₦1,975.00 and USD ₦1,397.25 on Fri 30 Oct, none for November; Tunde, Grace and Aisha equivalents. All figures fictional.
- **Steps:**
  1. Aisha opens Month locking for October: "Foreign balances aren't at the 31 Oct 2026 rate". **Revalue at 31 Oct 2026** opens the page: the GBP account (+₦189,000.00) and SUB-… on Refunds payable ($6,000 carried ₦9,000,000 → ₦8,383,500, +₦616,500.00), rates labelled "CBN · Fri 30 Oct 2026", buyer money held listed as never revalued.
  2. **Post revaluation**: the toast names the entry, and the entry shows Dr GBP account / Dr 2220 / Cr 7110 per currency.
  3. Back on Month locking the item is done. **Lock October**.
  4. Revaluation at 31 Oct is now refused with the lock words.
  5. Revalue at 30 Nov: "Add the GBP closing rate for 30 Nov 2026 first." → **Add GBP rate** → ₦1,990.00 CBN → the table fills.
  6. Grace records £2,450 dated Sun 1 Nov on the GBP sale: "₦1,975/£ · CBN · Fri 30 Oct 2026"; she edits it to 2,016.50: **Edited** · "differs from CBN by 2.1%"; the receipt records with the note.
  7. Tunde tries to correct the 30 Oct GBP rate: only **Withdraw** is offered; he withdraws it with a reason, and the list shows it struck through.
  8. 375 px, dark mode, axe on both pages.

`fx-revaluation-click.spec.ts` clicks every button: Add rate (each source, jump confirm, exists → Correct it), row menu (Correct, Remove, Withdraw, Cancel), chips, date range, Show withdrawn, pagination, latest strip's **Add USD rate**, the Revalue card and company picker, Date select, **Change** rate, **Add GBP rate**, Post, posted run's inputs sheet, **Open JE-…**, Try again with the route failing once, both ⌘K items, the checklist link, the Bank accounts wording.

`record-receipt.spec.ts` (GBP case) changes to expect the CBN line from the seeded rate.

**Seed.** `seed-fx.ts` (idempotent upsert): GBP ₦1,960.000000, `cbn_official`, dated Chidi's sale rate date (the spec's seed line); USD and EUR none. Nothing revalued: 31 Dec 2026 can't have a rate until that day, so the seed's December item stays open, as slice 6's held cash does. `seed-fx.test.ts`: the rate exists once after two seeds and shows as used by Chidi's sale and receipt.

## 10. PRs and build order

| PR | Branch | Builder | Contents | Size (non-test) |
|---|---|---|---|---|
| 1 | `feat/fx-rates-api` | finance | All shared schemas, helpers, words, contract, error reasons and labels (shared commit pushed first); 0104 and 0105; `fx/rates*`, `offered.ts`; router `fx.rates.*`; `receipts.rate`, `draft.cbnRate`, the receipt audit metadata; the seed rate; rate, receipt, guard (rates part), isolation and permissions tests | ~800 |
| 2 | `feat/revaluation-api` (on 1) | finance | `fx/units`, `preview`, `post-run`, `company`, `runs-read`; `sources/fx-revaluation.ts`, `revaluationLine`; the checklist check and the 2220 filter; bank balance `revaluedOn`; exports wording; router `fx.revaluation.*`; golden, residue, start, lock, guard (revaluation part), race and perf tests | ~950 |
| 3 | `feat/fx-rates-web` (on PR 1's shared commit) | frontend | FX rates route, latest strip, rates list, Add / Correct / Withdraw sheets, row menu, nav, ⌘K "Go to FX rates" and "Add FX rate"; Record receipt's CBN line, Edited and differs; web tests; budgets | ~900 |
| 4 | `feat/revaluation-web` (on 3, after 2) | frontend | Revaluation route and page, the Revalue card, the checklist link, Bank accounts and Cash wording, ⌘K "Revalue foreign balances", the e2e world and both e2e specs, the updated GBP receipt spec, docs (§11) | ~1,000 |

**Parallel:**
- PR 1 pushes `packages/shared` first. PR 3 builds against it while PR 1 is reviewed.
- PR 2 starts in its own worktree and test database once PR 1's schema commit lands.
- PR 4's e2e waits for PR 2.
- One fix pass per PR by the same builder. The ui-designer reviews before PRs 3 and 4 open.

## 11. Docs at ship (PR 4)

- **SCREENS:**
  - row 183 "FX rates" built (FXRates desktop, dark, mobile), with the route, the strip, list, sheets and states;
  - a new row "Revaluation run" (no board, built);
  - row 168: the CBN pre-fill, Edited and differs (departure closed);
  - row 188: nine items;
  - rows 163 and 177: the revalued wording.
- **CHANGES:** the board departures in §7; the 13 Dec 2026 RecordReceipt row marked superseded.
- **DOMAIN.md:**
  - *FX rate*: per organization, source, live or withdrawn, used;
  - *Offered rate*: the 7-day lookback, CBN first;
  - *Closing rate*;
  - *Revaluation*: units, adjust to closing, unrealised to 7110, a second run posts only what changed, settled balances cleared, never 2200;
  - *Start revaluation*: against opening balance equity;
  - *Realised FX*: on settlement, foreign refunds in R1;
  - *Close checklist*: nine items.
- **Journeys:**
  - J-FIN-04 built (the CBN line, the Saturday fallback, Edited and differs; the "no Edited tag" note removed);
  - J-FIN-08 step 2 built, with the status line updated and the test `e2e/finance/fx-revaluation.spec.ts`;
  - J-ALL-00 step 12: "Tunde records it at the CBN rate of the day, offered from FX rates"; step 17: "revalue Parkview's GBP account at 31 Dec 2026 before locking".
- **Help:**
  - `docs/help/finance/fx-rates-and-revaluation.md`: adding the day's rate and which CBN figure to copy; weekends; correcting and withdrawing; what Record receipt offers and what "Edited" means; running a revaluation; what is never revalued and why; running again; the start revaluation; how 2220 reads after a revaluation; realised against unrealised.
  - `month-locking.md` updated for the ninth item.
  - Both added to `docs/help/README.md` and the Ask help catalog.
- **CHANGELOG:** "Accounting (early access): FX rates you add are offered on receipts, with an edited rate marked; revalue foreign bank balances and refunds payable at month-end in two clicks."
- **Decisions:** 0077 and 0078 accepted, README rows; 0056 gains "Refined by 0078 (revaluation units, settled balances, the start)".

## 12. Risks

- **The run holds the books row.** Postings in the company wait while a run works out and posts (expected tens of milliseconds; measured in PR 2). If the 1M-line case is over 400 ms, the remedy is narrowing the units query (it already reads only revalues accounts), not releasing the lock: without it, a receipt could land between reading balances and posting.
  - *Measured in PR 2* (`fx/revaluation.perf.test.ts`, 1,000,000 GBP lines on one bank account, a laptop shared with other test runs). The units query has two branches. A bank account's lines are all in its currency (0101's `journal_lines_valid` makes every line on it name the bank account, and `journal_lines_bank_fk` ties the line's currency to the bank account's), so its sums read 0098's covering index alone (an index-only scan). 2220 is grouped by currency and sale, so it reads the matching rows. Before the split, preview p95 was 176–309 ms (a bitmap heap scan over every bank line). After it, preview p95 is 66 ms and post 146–156 ms. With 100,000 more GBP lines on 2220: preview p95 147 ms.
  - *Remedy if one account passes about 100,000 foreign lines* (2220 in a large refund book): a partial covering index `journal_lines (organization_id, entity_id, account_id, entry_date) INCLUDE (currency, subscription_id, debit, credit, currency_amount) WHERE collection_account_id IS NULL AND currency <> 'NGN'`, built `CONCURRENTLY` in its own migration, so the 2220 branch is index-only too.
- **The run's lock order** (PR 2). A 2220 unit's input and line name its project (foreign keys take KEY SHARE), and its buyer and sale (`journal_lines_valid` takes KEY SHARE). Taken after the books row, those deadlocked with a goods receipt, an ending or a register Undo (project FOR UPDATE → sale → books) and with a money path (sale FOR UPDATE → books). The run therefore reads its units unlocked, takes their projects, buyers and sales FOR KEY SHARE in id order, then the books row. A re-read naming a row it didn't take refuses with `revaluation_changed`. 0106 reads the sale plainly. `fx/revaluation.races.test.ts` deadlocks without this.
- **2220 no longer equals each refund in naira** after a revaluation. The *Refunds payable* check ignores revaluation entries (0078), and the help article explains it. An accountant reading 2220's ledger sees revaluation lines per sale, each named.
- **A rate correction is refused by the service, not the database, for copied uses.** A raw SQL update of a rate a receipt used would go through (only revaluation inputs are keyed). Postings keep their copies, so nothing posted changes. The audit trail names who corrected what.
- **The 7-day window** can offer a stale rate after a long holiday (a Friday rate on the following Wednesday). The label always shows the date. A rate older than 7 days is none.
- **Weekend month-ends.** 31 Jan 2027 is a Sunday: the offered closing rate is Friday 29 Jan's, labelled. Postings on Saturday and Sunday are still dated in January and are revalued at that rate.
- **Revaluing a span at its last day.** If October is never revalued and November is, October's movement lands in November. The October checklist shows the item open, so a lock with it open needs a reason.
- **The deferred entry-equals-inputs trigger** is new SQL on the posting path for revaluations only. Its tests try each way an entry could differ.
- **Seed can't show a revaluation before 31 Dec 2026.** The e2e and demos use the `e2e-fx` world until then.
- **Usage indexes on receipts.** Small at pilot. The PR description gives devops the counts and the `CONCURRENTLY` fallback.
- **`revalueUnit` past numeric(14,2)** (PR 2). The shared helper throws `RangeError` when balance × rate (or the difference) is past ₦999,999,999,999.99. PR 2's preview must catch it per unit and refuse with words (or block the run), never a server error.
- **Sale inputs' currency, buyer and project** (PR 2). 0105's input check doesn't yet tie a sale input to the sale's currency, contact and project; PR 2 adds it with the post service's tests (TODO in 0105).

### For the accountant to confirm
- Which CBN figure is "CBN official": for USD, the NFEM rate the CBN calls the official rate for the day (volume-weighted average) or the NFEM closing rate it publishes beside it; for GBP and EUR, the central rate in its rates by currency (Q1). IAS 21.26 asks for the rate the balance could be settled at. The CBN official rate is the usual choice in Nigeria, and the accountant may prefer the bank's rate for a domiciliary account.
- Settled balances cleared to 7110 (unrealised), with realised FX only as posted at payment (Q6).
- The start revaluation against 3200 Opening balance equity (Q5). Consequence for PR 4's help article: a start revaluation leaves a balance on 3200, so the close checklist's *Opening balance equity* item opens until the accountant journals 3200 out to retained earnings, as with any opening difference.
- Carried over from slices 2 and 3: refunds payable (2220) is recognised at the sale's fixed rate, not the spot rate on the ending day (IAS 21.21). Revaluation now brings it to closing each month-end, so the difference shows in 7110 instead of waiting for payment. Deductions kept (4100) stay at the sale's rate. Buyer money held (2200, 2210) is non-monetary (IFRIC 22) and never revalued.
- Whether revaluing only at the last month-end of a locked span is acceptable for monthly reporting.

## 13. Questions for the owner (all answered 28 Dec 2026: every recommendation accepted)

1. **Which CBN figure to type as "CBN official".**
   - **Recommend:** for US dollars, the NFEM rate the CBN publishes as the official rate for the day; for pounds and euros, the central rate in its exchange rates by currency. The Add rate sheet says so under *Source*. The accountant confirms before the first pilot month-end.
   - **Why:** the CBN's page names the NFEM rate "the official exchange rate for the day", and one figure per day keeps receipts and month-end revaluation on the same rate. The NFEM closing rate sits beside it and differs by under ₦1 most days, so the choice must be written down once, not left to whoever types.
2. **No rate on the day (weekends, holidays).**
   - **Recommend:** use the latest rate in the 7 days before, always labelled with its date ("CBN · Fri 8 Jan 2027"). Older than that counts as no rate: Record receipt falls back to the last rate used, and revaluation asks for the rate.
   - **Why:** the CBN doesn't publish on weekends and public holidays, and the spec and payments spec ask for the last rate before the day, labelled. A cap stops a month-old rate passing as today's.
3. **More than one rate for a day.**
   - **Recommend:** keep one live rate per currency, day and source. Offer the CBN rate first, then bank, then manual. On the revaluation page, the accountant can pick another rate from the window, and the run stores which.
   - **Why:** a domiciliary account's bank rate can be the better settlement rate (IAS 21.26), but the default must be the same for everyone, and the choice must be on the record.
4. **Fixing a wrong rate after something used it.**
   - **Recommend:** the rate can't be changed. **Withdraw** it with a reason (it stays visible, struck through), add the right one, and run that month-end again. The second run posts only the difference, with both runs kept. There is no reverse action for a revaluation.
   - **Why:** what was posted stays explainable: every entry names the rate it used, and the list still shows it. Running again is one click and needs no new lock or checklist rules.
5. **Revaluing the opening balances at the start** (slice 3's promise).
   - **Recommend:** yes. For a company whose opening balances hold foreign refunds payable, offer "Revalue at the start, 30 Nov 2026" until any month is locked. It posts against Opening balance equity (3200), dated the start.
   - **Why:** the opening 2220 sits at each refund's rate, not the start's closing rate. The difference belongs to the old books, so it mustn't land in the first month's profit. The accountant already reconciles 3200 to the old books.
6. **Naira left on a balance that's been paid** (the kobo after part refunds; an earlier revaluation once a refund is paid).
   - **Recommend:** the next run clears it to FX unrealised (7110).
   - **Why:** it reverses unrealised amounts posted earlier. The realised difference was already posted to 7100 at payment against the refund's rate, so over a refund's life 7110 nets to nil and 7100 holds the full realised gain or loss. Sending it to 7100 would leave 7110 wrong forever.
7. **Who can add and change rates.**
   - **Recommend:** anyone with Accounting create in any company can add a rate. Correcting, removing or withdrawing one needs Accounting edit with every company. Revaluing needs Accounting create in that company.
   - **Why:** rates are shared by the whole organization. Adding one changes nothing recorded, so an outside accountant for one SPV can add the rate they need. Changing one changes what everyone is offered.
8. **When a month-end can be revalued.**
   - **Recommend:** from the month-end day itself in Lagos, not only after the month has ended. A receipt dated that day after the run shows on the checklist, and a second run picks it up.
   - **Why:** the CBN publishes that day's rate the same day. Accountants often close on the last afternoon, and the checklist plus "posts only what changed" covers anything later.
9. **Revalue all companies at once.**
   - **Recommend:** not in this slice. Each company is revalued on its own page. From All companies the page asks which company.
   - **Why:** each run is worth a look: a missing rate, an archived account or a large difference is per company. Pilot groups have one or two companies with foreign money. Month locking's **Lock November** for all stays as it is.
10. **The CBN rate on other forms.**
    - **Recommend:** only Record receipt in this slice, as the spec says. New subscription (which has Sales' FX tolerance against the last rate used) and Record refund payment get the same offered rate in a small follow-up once pilots use the list.
    - **Why:** keeps the slice inside the spec. A sale's rate also feeds the Sales tolerance approval (decision A, 9 Dec 2026), which the owner should see change on purpose, not as a side effect.

## Sources and policies relied on

- **CBN exchange rates page** (checked 28 Dec 2026): NFEM table for USD with columns NFEM rate, highest, lowest, closing rate, simple average and turnover. "NFEM rate is derived at Volume Weighted Average and stands as the official exchange rate for the day." https://www.cbn.gov.ng/rates/ExchRateByCurrency.html. GBP and EUR central rates are reported from the CBN's rates by currency (for example Legit.ng, 24 Sep 2026: https://www.legit.ng/business-economy/money/1732849-naira-exchange-rate-cbn-releases-latest-dollar-pound-euro-rates/). The CBN page for those didn't load in the check, so the figure for GBP and EUR **needs confirmation** (Q1).
- **IAS 21** (as issued by the IASB, adopted in Nigeria through the FRC; cited from the standard, not re-fetched): para 16 (monetary items), 21–22 (initial recognition at the spot rate; an average for a period may approximate it), 23 (monetary items at the closing rate; non-monetary at the historical rate), 26 (several rates: the rate the cash flows could be settled at), 28 (exchange differences on settlement or translation in profit or loss). The 2023 *Lack of Exchangeability* amendments (effective 1 Jan 2025) apply only if a currency can't be exchanged; not expected for USD, GBP or EUR in Nigeria.
- **IFRIC 22:** advance consideration (2200 and 2210) stays at the rate on the day it was received.
- **No statutory value** is seeded or changed by this slice. The 7-day lookback and the 10% typo guard are product rules (0077), listed for the owner in Q2.
