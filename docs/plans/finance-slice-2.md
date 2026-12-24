# Plan: Finance, slice 2 (the ledger engine and the chart of accounts)

- **Status:** approved by the owner, 24 Dec 2026: the four [questions](#13-questions-for-the-owner) answered as recommended; 0066 accepted. Built: PRs 1–4 merged or in review; PR 5 (`feat/ledger-chart-web`, the Accounting tab and Chart of accounts) built 24 Dec 2026, ship docs (§11) in it.
- **Spec:** [finance.md](../specs/finance.md) (approved 23 Dec 2026): *Slices* (row 2), *The ledger (slice 2)*, *Sources and events (slice 2)*, *Postings* (the rows for receipts, reversals, refund due, refund payment, goods received and opening positions), *Chart template (slice 2)*, *Permissions*, *Acceptance criteria → Ledger and books*, *Behind the scenes*.
- **Decisions relied on:** 0004, 0011, 0012, 0014, 0016, 0030, 0043, 0048, 0051, 0054, **0056** (ledger module, key, guards), **0057** (books start; nothing posts before), **0058** (buyer money held, refund due from the refund row), **0059** (one chart, per-company activation, roles, bank children), **0060** (Accounting permission, `finance.ledger`), **0063** (lock and start triggers at the source, the GRN exception), **0065** (per-company counters). **New:** [0066](../decisions/0066-journal-lines-name-sales-and-buyers-without-a-foreign-key.md) (accepted 24 Dec 2026, Q1).
- **Journeys:** none change status. Nothing posts in production until slice 3 starts a company's books; J-FIN-01, J-FIN-05 and J-FIN-10 move with slice 3. The Chart of accounts gets a help article.
- **Flags:** new `finance.ledger` ("Accounting", needs `finance`, stage `internal`, no release row, no plan version yet). Every Accounting procedure is built on `forFeature('finance.ledger')`. Posting is gated by the company's books having started, not by the flag (Q3).
- **Branches:** five PRs (§10). Migrations start at `0088` (latest on main: `0087_schedule_reschedules_guards`).
- **Written:** 24 Dec 2026 by the architect.

## 1. Summary

**The jobs.**
- **Tunde (accountant), first visit.** Finance → **Accounting** (1) → *Chart of accounts* opens on the group's chart, copied from the Vento template on that first open: about 60 accounts under Assets, Liabilities, Equity, Income and Costs, each bank account already under *Bank: NGN accounts* or *Bank: foreign* ("1100-01 Wema ··6789"), control accounts badged, and each posting role named on its account ("Used for buyer money held"). Zero setup clicks.
- **Tunde adds an account in under 15 seconds.** **Add account** (1) → types `6150`; class *Costs* and type *Operating expense* fill from the code; name "Site insurance" → **Add account** (2). Toast "6150 Site insurance added". It is on in every company.
- **Tunde switches an account off for one company.** Company switcher on Parkview → row *4020 Revenue: land* → **Switch off for Parkview Homes Ltd** (1).
- **Aisha records RCT-0031 as today.** Nothing visible changes in slice 2. Once slice 3 starts the books, the same transaction writes JE-0001: Dr Wema ··6789 ₦29,750,000.00 / Cr Buyer money held ₦25,500,000.00 and Buyer charges held ₦4,250,000.00. Slice 2 builds and proves that engine; while a company's books haven't started, posting does nothing.

**Ships:**
- *Shared:* the `accounting` permission module, the `finance.ledger` key, ledger enums, the chart template (v1) with posting roles, the Accounting contract for the chart.
- *Database:* chart, activations, roles, books settings (the columns 0057 and 0063 read), per-company counters, journal entries and lines, posting links, and one guards migration (balance at commit, append-only, mirror, idempotency, account active, required dimensions, frozen accounts, open dates), then the source-table open-date triggers.
- *API:* `modules/ledger` with its seam (`post`, `assertOpen`), line builders for receipts (`recorded`, `reversed`, `reversed_covered`), refunds (`due`), refund payments (`paid`), goods received (`received`, `reversed`, `reversed_covered`) and opening positions (`imported`, `undone`); the chart procedures.
- *Web:* an **Accounting** tab in Finance with its own sub-menu (one item now), and the **Chart of accounts** screen.

**Not in this slice:** books settings, opening balances, the catch-up and its cron (slice 3); journals list, entry detail, trial balance, balances, Cash tile (4); manual journals, role remapping (5); locking UI (6); FX rates (7); bills and everything after; Q5's per-charge income flag (every charge posts to 2210 until it ships).

**Codebase facts that shaped this:**
- `modules/payments/ledger-seam.ts` is a no-op `ledgerPost(tx, { source, id, organizationId })` called from `receipts.service.ts:509`, `receipt-reverse.approvals.ts:214`, `refunds/record-due.ts:99` and `refunds/refund-payments.service.ts:284`, each after its own rows are written. `opening-positions.ts:213` says it never posts. Projects' `goods.service.ts` (`receiveGoods`, `reverseGoods`) has no seam call.
- Receipts are self-sufficient (0043): `amount_ngn = round(amount × fx_rate, 2)` is a check; allocations are append-only and point at `schedule_rows.kind` (`deposit | charge | instalment`); a moved allocation (0054) is a new row with `moved_from_allocation_id`, so "as first written" is `moved_from_allocation_id is null`.
- `refunds.received_ngn` is checked by the `refunds_flow` trigger to equal Σ `amount_ngn` of the sale's counted receipts (openings included). Refunds carry the sale's `fx_rate` but not its source or date; `subscriptions` has all three.
- `goods_receipts` is NGN only (check); its lines carry `rate` and `value`; the phase is on the PO line. Reversal sets `reversed_at` once.
- **Sales' register-import Undo hard-deletes** the imported subscriptions, contacts and opening receipts (`register-import/undo.ts:558,618`, `undoOpeningPositions`). A journal line with a foreign key to a subscription or contact would make Undo fail after an opening position posted. This is Q1 and decision 0066.
- Guard triggers raise `check_violation` naming themselves; `isGuardViolation(error, name)` maps them (`lib/errors.ts`). The app connects as the table owner, so triggers, not grants, keep append-only.
- `record_counters` is keyed by organization only; `lib/counters.ts` has the single-upsert pattern 0065 copies.
- `entities_base_currency_ngn` already pins every company to NGN.
- `permission_module` is a Postgres enum shared by `role_permissions` (one row per role, module, action) and `approval_rules`. Adding a value can't be used in the same transaction, so the backfill is its own migration.
- `roleNeedsTwoStep` (`packages/shared/src/access/role-rules.ts`) checks `finance` and `hr` above view.
- `me` already returns `projectIds`, so the web can hide Accounting from project-limited members.

## 2. Domain model

### Entities and ownership
| Entity | Owned by | Notes |
|---|---|---|
| **Chart** (`ledger_charts`) | organization | One row per organization: template version, when and by whom it was copied. Also the lock that makes the first copy happen once. |
| **Ledger account** | organization | Code (unique in the organization, permanent), name, class, subtype, parent, `is_control`, `revalues`, currency (foreign bank children only), required dimensions, `from_template`, archived. A **bank child** also names its collection account and company. |
| **Account in a company** (`ledger_account_companies`) | company | On or switched off (`switched_off_at`). A line may post only to an account that is on in its company. |
| **Posting role** | organization | One per role, mapped to an account. Code posts to roles, never codes. |
| **Books settings** | company | `ledger_start_on`, `opening_sent_at`, `started_at`, `locked_through`. Slice 2 creates the row (empty) when the ledger is set up for a company; slices 3 and 6 fill it. |
| **Journal entry** | company | Number `JE-0001` per company, entry date, posted at, source type, source id, event, description, reverses, reason, posted by, approval request (slice 5), line count. |
| **Journal line** | company (through its entry) | Account, debit or credit in NGN, currency, signed currency amount, FX rate with source and date, dimensions, memo, entry date (copied by key). |
| **Posting link** | company | One per (source type, source id, event): `posted` (with the entry), `covered` (by opening balances, slice 3) or `empty` (nothing to post, e.g. a delivery where everything was rejected). |

### Lifecycles
```
Chart:            (none) ──first Accounting open──▶ copied           (once per organization)
Account:          active ⇄ archived                                   (no delete; code, class, subtype frozen once it has lines)
Account in co.:   on ⇄ switched off                                   (refused for role accounts and bank children)
Books (company):  not set up ─ledger ready─▶ not started ─slice 3 approval─▶ started
                  started: locked_through moves forward (slice 6 lock) or back (slice 6 reopen)
Posting key:      (none) ──post──▶ posted | covered | empty           (never changes; a reversal is its own key)
Journal entry:    posted                                              (immutable; a reversal is a new entry with `reverses`)
```

### Invariants (database first, service as well)
1. Debits equal credits per entry, at least two lines, and exactly `line_count` lines, checked at commit (deferred constraint trigger). Lines can't be added to an entry later.
2. Entries, lines and posting links: no UPDATE, DELETE or TRUNCATE.
3. Every line is in its entry's company and its entry date (composite key), on an account that is on in that company and not archived, with every dimension the account requires.
4. One key, one outcome: `unique (organization_id, source_type, source_id, event)` on posting links and on entries.
5. A reversal is in the same company, reverses one entry once, and mirrors it line for line (same accounts, dimensions, currency and rate; debit and credit swapped; currency amount negated).
6. Each line has exactly one of debit or credit above zero. NGN lines: no rate, `currency_amount = debit − credit`. Foreign lines: rate, source and date; `debit + credit = round(|currency_amount| × fx_rate, 2)` unless `currency_amount = 0` (adjustment lines: residue, revaluation).
7. An entry is never dated on or before `locked_through`, nor on or before `ledger_start_on`, except `opening_balance` and `opening_position` entries, which are dated exactly the start date.
8. A used account's code, class and subtype never change; `is_control`, `revalues`, currency and the bank link never change at all.
9. A posting role's account can't be archived or switched off in any company.
10. Nothing is posted for a company whose books haven't started (`started_at is null`): the seam returns before writing anything.

### Posting rules (slice 2 sources)
All in the source's company. NGN unless shown. "Bank" is the collection account's child. Lines carry the dimensions shown in brackets.

| Source · event | Entry date | Debit | Credit |
|---|---|---|---|
| `receipt` · `recorded` (RCT-0031, ₦29,750,000) | `received_on` | Bank [bank account, project] ₦29,750,000 | Buyer money held 2200 [subscription, buyer, project] ₦25,500,000; Buyer charges held 2210 [same] ₦4,250,000 |
| same, foreign (Chidi £12,600 at ₦1,960) | `received_on` | Bank: Access GBP £12,600 = ₦24,696,000 | 2200 £12,600 = ₦24,696,000 |
| `receipt` · `reversed` | Lagos day of `receipt_reversals.created_at` | Mirror of the `recorded` entry, `reverses` set | |
| `receipt` · `reversed_covered` (the receipt's key is `covered`) | as above | Fresh entry from the receipt row: 2200 / 2210 at the receipt's own rate | Bank; no `reverses` |
| `refund` · `due` (SUB-0098, ₦28,000,000 received, 15% kept) | ending's `ended_on` | 2200 / 2210 split of `received_ngn` ₦28,000,000 [subscription, buyer, project] | Refunds payable 2220 ₦23,800,000 (`due_ngn`); Deductions kept 4100 ₦4,200,000 (`kept_ngn`); foreign: the difference to FX realised 7100 (either side) |
| `refund_payment` · `paid` (₦10,000,000) | `paid_on` | 2220 ₦10,000,000 (foreign: at the refund's rate) | Bank ₦10,000,000 (foreign: the payment's own NGN); foreign difference to 7100 |
| `grn` · `received` (GRN-0003, 1,200 bags × ₦9,800) | `received_on`, or the first open day | Property under development: construction 1420 [project, phase, vendor], one line per phase, Σ line `value` ₦11,760,000 | Goods received not billed 2120 [vendor, project] ₦11,760,000 |
| `grn` · `reversed` | Lagos day of `reversed_at`, or the first open day | Mirror | |
| `grn` · `reversed_covered` | as above | Fresh entry: 2120 | 1420 per phase |
| `opening_position` · `imported` (import after the start) | `ledger_start_on` | Opening balance equity 3200 [project] | 2200 / 2210 [subscription, buyer, project] at the opening's own rate |
| `opening_position` · `undone` | `ledger_start_on` | Mirror of `imported`, `reverses` set, posted before Undo deletes the rows (Q1) | |

**The split, one rule everywhere** (`ledger/split.ts`): per receipt, from its allocations as first written, `charges = Σ allocations on charge rows`; `charges_ngn = round(charges × rate, 2)` (exact for NGN); `held_ngn = amount_ngn − charges_ngn`. Anything not allocated (credit beyond the balance) is held. The receipt posting, the covered reversal, the opening position and the refund's debit all use it, so 2200 and 2210 per subscription clear to exactly zero when a sale ends.

**Refund debit lines.** NGN plan: one 2200 and one 2210 line (Σ of the splits). Foreign plan: one 2200 (and 2210) line per counted receipt at that receipt's own rate, so invariant 6 holds and each line mirrors what was credited. The 2220 and 4100 lines are at the refund's rate with the subscription's rate source and date (the refund copied the sale's rate; 0051). The difference between Σ debits and `due_ngn + kept_ngn` goes to 7100: a debit is a loss, a credit a gain.

**Refund payment, foreign.** 2220 at `round(amount × refund.fx_rate, 2)`; bank at the payment's `amount_ngn`; difference to 7100. Part payments can leave a kobo of NGN on 2220 with zero currency balance; slice 7's revaluation clears it, and slice 6's control check compares currency amounts.

**Rounding.** After building, if Σ debits ≠ Σ credits by no more than ₦0.01 per foreign line, one NGN line to the `rounding` role (7900) on the short side. More than that is a bug: the builder throws and the source rolls back (tested).

**Covered or not.** The builder asks the posting links for the original key: `posted` → mirror; `covered` → fresh `reversed_covered` entry; `empty` → write an `empty` link for the reversal too; no link while books have started → the original was never posted because it predates the books (slice 3 writes `covered` for those) and the reversal posts as `reversed_covered`.

**Goods received never wait (0063).** Entry date = `greatest(received_on, ledger_start_on + 1, locked_through + 1)`. When it moved, the entry's description adds "Received 30 Nov · posted 1 Dec because November is locked" (or "… because the books start on 1 Dec"). Lines with value 0 (all rejected) are left out; a delivery worth nothing writes an `empty` link.

**Posted by.** `posted_by_user_id` is the acting person (the recorder, the approver running `execute` as the maker, the site user). System postings are not audited separately: the entry is the append-only record (0011's audit covers the source action).

## 3. Database

Four migrations. Everything organization-scoped has `organization_id` NOT NULL with an FK, `unique (organization_id, id)`, composite same-organization keys (0012), `created_at` / `updated_at`, UUID v7 from Postgres.

**`0088_accounting_module`** (generated): `ALTER TYPE permission_module ADD VALUE 'accounting'`; new enums `ledger_account_class` (asset, liability, equity, income, expense), `ledger_account_subtype` (about 25: bank, cash, prepayment, tax_receivable, land_held, property_under_development, completed_property, fixed_asset, intercompany, payable, accrual, goods_not_billed, retention, contract_liability, refund_liability, suspense, tax_payable, payroll_payable, loan, equity_capital, retained_earnings, opening_equity, revenue, other_income, cost_of_sales, operating_expense, finance_cost, fx, rounding, income_tax), `ledger_dimension` (project, phase, subscription, contact, counterparty_entity, bank_account), `ledger_posting_role` (every role in the template, including later slices', so roles never need a migration to exist), `ledger_source` (receipt, refund, refund_payment, grn, opening_position, opening_balance, manual_journal), `ledger_event` (recorded, reversed, reversed_covered, due, paid, received, imported, undone, posted), `posting_outcome` (posted, covered, empty). Values can be added later, never removed (0056).

**`0089_ledger`** (generated), `apps/api/src/db/schema/ledger.ts`:

```
ledger_charts            organization_id PK·FK, template_version smallint, created_by_user_id, timestamps
ledger_accounts          id, organization_id, code text, name text, class, subtype, parent_id uuid?,
                         is_control bool, revalues bool, currency char(3)?, required_dimensions ledger_dimension[] default '{}',
                         entity_id uuid?, collection_account_id uuid?, from_template bool, version int default 1,
                         archived_at?, archived_by_user_id?, created_by_user_id?, timestamps
  unique (org, id); unique (org, code); unique (org, collection_account_id) where not null
  fk (org, parent_id) → ledger_accounts; fk (org, entity_id) → entities
  fk (org, entity_id, collection_account_id, currency) → collection_accounts (the existing 4-column unique)
  check code ~ '^[0-9]{4}(-[0-9]{2,3})?$'; name 2–80; class/subtype pairs; currency null or known;
        (entity_id is null) = (collection_account_id is null); currency is null or collection_account_id is not null;
        archived pair; version ≥ 1
  index (org, class, code); (org, parent_id)
ledger_account_companies organization_id, entity_id, account_id, switched_off_at?, switched_off_by_user_id?, timestamps
  pk (org, entity_id, account_id); fk (org, account_id) → ledger_accounts; fk (org, entity_id) → entities
  index (org, account_id)
ledger_posting_roles     organization_id, role, account_id, timestamps; pk (org, role); fk (org, account_id) → ledger_accounts
books_settings           organization_id, entity_id, ledger_start_on date?, opening_sent_at?, started_at?, locked_through date?, timestamps
  pk (org, entity_id); fk entity
  check started_at → ledger_start_on and opening_sent_at; opening_sent_at → ledger_start_on;
        locked_through → started_at, locked_through ≥ ledger_start_on and is a month-end
entity_record_counters   organization_id, entity_id, kind text, last_value int, timestamps; pk (org, entity_id, kind)   (0065)
journal_entries          id, organization_id, entity_id, number int, entry_date date, posted_at timestamptz default now(),
                         source_type ledger_source, source_id uuid, event ledger_event, description text,
                         reverses_entry_id uuid?, reason text?, posted_by_user_id?, approval_request_id?, line_count smallint, timestamps
  unique (org, id); unique (org, entity_id, id, entry_date)  -- lines point here
  unique (org, entity_id, number); unique (org, source_type, source_id, event); unique (reverses_entry_id) where not null
  fk (org, entity_id, reverses_entry_id) → journal_entries (org, entity_id, id)  -- same company
  fk (org, approval_request_id) → approval_requests; fk entity
  check number ≥ 1; line_count ≥ 2; description 1–200; reason null or 3–500; (source_type, event) in the allowed pairs;
        (event in ('reversed','undone')) = (reverses_entry_id is not null) for system sources
  index (org, entity_id, entry_date, number); (org, entity_id, posted_at desc)
journal_lines            id, organization_id, entity_id, entry_id, entry_date date, position smallint, account_id,
                         debit numeric(14,2) default 0, credit numeric(14,2) default 0, currency char(3),
                         currency_amount numeric(14,2), fx_rate numeric(18,6)?, fx_rate_source?, fx_rate_date date?,
                         project_id?, phase_id?, subscription_id?, contact_id?, counterparty_entity_id?, collection_account_id?,
                         memo text?, timestamps
  unique (org, id); unique (entry_id, position)
  fk (org, entity_id, entry_id, entry_date) → journal_entries
  fk (org, entity_id, account_id) → ledger_account_companies
  fk (org, project_id, entity_id) → projects (org, id, entity_id)        -- the project is the company's
  fk (org, project_id, phase_id) → project_phases (org, project_id, id)
  fk (org, counterparty_entity_id) → entities; check counterparty ≠ entity
  fk (org, entity_id, collection_account_id, currency) → collection_accounts
  subscription_id, contact_id: no FK (decision 0066, Q1); a guard checks them at insert
  checks: invariant 6; currency known; fx triple together; fx_rate > 0; phase → project; memo ≤ 200
  index (org, entity_id, account_id, entry_date); (org, entity_id, subscription_id) where not null;
        (org, entry_id); (org, project_id) where not null; (org, contact_id) where not null;
        (org, collection_account_id) where not null
posting_links            id, organization_id, entity_id, source_type, source_id, event, outcome, entry_id?, timestamps
  unique (org, source_type, source_id, event); fk (org, entity_id, entry_id) → journal_entries (org, entity_id, id)
  check (outcome = 'posted') = (entry_id is not null)
  index (org, entity_id, source_type)   -- slice 3's catch-up anti-join
```

**`0090_ledger_guards`** (custom SQL, each function `SET search_path`, each raising `check_violation` with `CONSTRAINT = '<name>'`, added to `GuardName`):
- `ledger_append_only`: BEFORE UPDATE OR DELETE on `journal_entries`, `journal_lines`, `posting_links`; BEFORE TRUNCATE statement triggers on each.
- `journal_entries_balanced`: `CONSTRAINT TRIGGER … AFTER INSERT ON journal_lines DEFERRABLE INITIALLY DEFERRED FOR EACH ROW` and the same on `journal_entries` (catches an entry with no lines): at commit, `count(*) = line_count`, `≥ 2`, `sum(debit) = sum(credit)` over the entry (unbounded `numeric` sums). The header row's `line_count` seals the entry: lines inserted later make the count wrong and fail.
- `journal_lines_valid`: BEFORE INSERT on lines: account not archived and on in the company (`switched_off_at is null`); a bank child posts only in its own company; every `required_dimensions` value present; `subscription_id` exists in the organization and company, `contact_id` in the organization (0066).
- `journal_entries_reversal`: at commit (deferred, on entries with `reverses_entry_id`): the original has the same company and line count, and each line at the same position mirrors it (account, dimensions, currency, rate, source, date equal; debit ↔ credit; currency amount negated).
- `journal_entries_open`: BEFORE INSERT on entries: reads `books_settings` `FOR SHARE`; refuses no row or `started_at is null` (`ledger_books_not_started`); refuses `entry_date ≤ locked_through` (`ledger_period_locked`); refuses `entry_date ≤ ledger_start_on` unless the source is `opening_balance` or `opening_position` and the date equals the start (`ledger_before_start`).
- `ledger_accounts_frozen`: BEFORE UPDATE: `is_control`, `revalues`, `currency`, `entity_id`, `collection_account_id`, `from_template` never change; `code`, `class`, `subtype`, `parent_id` don't change once any line names the account; BEFORE DELETE refuses always.
- `ledger_roles_kept`: BEFORE UPDATE on `ledger_accounts` (archiving) and on `ledger_account_companies` (switching off): refused while a posting role maps to the account. BEFORE DELETE on both tables and on roles: refused.
- `books_settings_flow`: `ledger_start_on` and `opening_sent_at` can't change once `started_at` is set; `started_at` never clears; DELETE refused.
- **Backfill:** `role_permissions` rows for `accounting` × every action for the system roles `owner`, `admin`, `finance` in every organization (insert … select from roles where key in …, on conflict do nothing). Custom roles and Viewer get none.

**`0091_ledger_source_guards`** (custom SQL, PR 3): one function `ledger_source_open(org, entity, on date, kind)` and BEFORE INSERT triggers on `receipts` (`received_on`; `kind = 'opening'` skipped, its posting is guarded on the entry), `receipt_reversals` (Lagos day of now), `refunds` (the ending's `ended_on`), `refund_payments` (`paid_on`). Same refusals as `journal_entries_open`, except the start check applies only once `opening_sent_at` is set (0057's freeze), and a company with no books row passes. `goods_receipts` gets none (0063). Later slices add the trigger to bills, bill payments, remittances and bank items in their own guards migrations.

**Migration safety.** All new tables, empty, so no locks on hot tables except the source triggers in 0091 (`CREATE TRIGGER` takes a brief `SHARE ROW EXCLUSIVE` on receipts and refunds; deploy off-peak, no rewrite). The enum `ADD VALUE` is its own migration so the backfill can use it. No column is added to an existing table. The seed and tests insert `books_settings` directly; nothing in production starts books until slice 3.

## 4. Contract (`packages/shared/src/ledger/`, zod)

```ts
// schema.ts
accountRow = z.object({ id, code: z.string(), name: z.string(), class: accountClass, subtype: accountSubtype,
  parentId: id.nullable(), isControl: z.boolean(), revalues: z.boolean(), currency: currency.nullable(),
  bankAccount: z.object({ id, entityId: id, label: z.string() }).nullable(),   // "Wema ··6789"
  roles: z.array(postingRole),                                                  // what Vento posts here
  companies: z.array(z.object({ entityId: id, on: z.boolean() })),              // only companies in scope
  archived: z.boolean(), hasLines: z.boolean(), version: z.number().int() })
listChartInput = paginationInput.extend({ entityId: id.optional(), q: z.string().trim().max(60).optional(),
  class: accountClass.optional(), show: z.enum(['active', 'archived', 'all']).default('active') })  // pageSize ≤ 500, default 200
chartList = paginated(accountRow).extend({ templateVersion: z.number().int(), setUpNow: z.boolean() })
createAccountInput = z.strictObject({ code, name, class: accountClass, subtype: accountSubtype })   // class–subtype pair refined
renameAccountInput = z.strictObject({ id, name, version })
archiveAccountInput = z.strictObject({ id, version });  restoreAccountInput = archiveAccountInput
switchAccountInput = z.strictObject({ id, entityId: id, on: z.boolean() })
```

`accountingContract.chart` (all `forFeature('finance.ledger')`, registered in `src/contract.ts` as `accounting`):

| Procedure | In → out | Errors |
|---|---|---|
| `list` | `listChartInput` → `chartList` | FORBIDDEN without Accounting view; NOT_FOUND without `finance.ledger`; `entityId` outside scope → NOT_FOUND; project-limited member → empty page; 120/min |
| `create` | `createAccountInput` → `accountRow` | BAD_REQUEST bad code or class–subtype pair; CONFLICT `code_taken` "Code 6150 is already used by Insurance."; CONFLICT `code_range` "Codes starting 6 are costs. Pick Costs or another code."; FORBIDDEN (Q2, below) |
| `rename` | `renameAccountInput` → `accountRow` | NOT_FOUND; CONFLICT `stale` "Someone changed this account. Check it and try again."; CONFLICT `bank_account` "Rename the bank account instead. Its ledger account follows it." |
| `archive` / `restore` | → `accountRow` | NOT_FOUND; CONFLICT `role_account` "Vento Real Estate posts buyer money held here, so it stays."; CONFLICT `has_balance` "Victoria Gardens Dev. Ltd has ₦1,250,000.00 on this account. Move it first."; CONFLICT `bank_account`; `stale` |
| `switch` | `switchAccountInput` → `accountRow` | NOT_FOUND (account or company outside scope); CONFLICT `role_account`, `has_balance`, `bank_account` |

`list` sets up the ledger the first time (`ensureLedgerReady`, §5) and reports `setUpNow` so the page can say "Your chart is ready. It starts from the Vento template for Nigerian developers." once. Balances for `has_balance` are worked out from lines (zero rows until slice 3).

**The seam** (`apps/api/src/modules/ledger/seam.ts`, the only import other modules may use):
```ts
type LedgerKey = { source: LedgerSource; id: string; event: LedgerEvent }
post(tx, ctx: { organizationId; userId: string | null }, key: LedgerKey):
  Promise<{ outcome: 'posted'; entryId; number } | { outcome: 'covered' | 'empty' | 'already' | 'not_started' }>
assertOpen(tx, { organizationId, entityId, on: IsoDate, opening?: boolean }): Promise<void>  // CONFLICT books_locked | books_before_start
ensureLedgerReady(tx, ctx): Promise<{ setUpNow: boolean }>
isBooksClosed(error): boolean                                 // for executes that turn it into StaleError
```
`post`: read the source's company → `pg_advisory_xact_lock_shared(<company key>)` (slice 3's catch-up takes it exclusively per batch) → `books_settings` `FOR SHARE` → not started: return → link exists: return `already` → build lines (§2) → roles to accounts (one query, cached per transaction) → rounding → `nextEntityNumber(…, 'journal_entry')` → insert entry, lines, link. Payments' `ledger-seam.ts` keeps its signature for its four callers and translates (`receipt_reversal` → receipt id, `reversed`; `refund_due` → `refund`, `due`; `refund_payment` → `paid`).

## 5. Behaviour: idempotency, books not started, setup, Lagos dates

**Idempotency.** The key (source type, source id, event) is unique on entries and on links. Under the shared advisory lock two live posts of the same key can't run together (source ids are new rows, and the catch-up holds the exclusive lock); `post` checks the link first so a repeat is a no-op without burning a JE number; the unique indexes are the backstop. Every call site is inside its source's transaction, so a failed posting rolls the receipt, reversal, ending, payment, delivery or import back.

**Books not started.** `post` returns `not_started` after one primary-key read and writes nothing; `assertOpen` passes for a company with no books row or none started (only the freeze and lock refuse); the source triggers pass. Receipts, refunds and goods received behave exactly as today. Tests use a factory `startBooks(tx, org, entity, { startOn, lockedThrough? })` that writes `books_settings` directly; slice 3 replaces it with the approval.

**Ledger ready** (`ledger/chart-setup.ts`, `ensureLedgerReady`), called by every Accounting read and by `post` when a bank child is missing:
1. `insert into ledger_charts … on conflict do nothing returning`: the winner copies template v1 (accounts, parents, roles) in that transaction and audits `finance.chart.created`; a concurrent first open waits on the row and finds it done.
2. For each company without a `books_settings` row: switch on every non-archived account that isn't a bank child, insert the empty books row. New companies are picked up the next time anyone opens Accounting.
3. For each collection account (archived included) without a child: lock `ledger_charts` `FOR UPDATE`, create `1100-NN` (NGN) or `1150-NN` (foreign, `revalues`, currency set) named "{bank} ··{last 4}", on in its company only.
A no-op run is one query (counts of companies without books rows and accounts without children).

**Lagos dates and periods.**
- Entry dates are `date`, already Lagos days for every slice 2 source: `received_on`, `ended_on`, `paid_on`, GRN `received_on`. Reversal days come from timestamps: `lagosTodayIso(reversal.createdAt)` in TS and `(created_at AT TIME ZONE 'Africa/Lagos')::date` in triggers. Lagos is UTC+1 with no daylight saving; a reversal at 23:30 UTC on 31 Dec 2026 is dated 1 Jan 2027 (tested).
- `posted_at` is UTC `timestamptz`, shown in Lagos time.
- A month is `date_trunc('month', entry_date)`. `locked_through` is always a month-end (check). "On or before" is inclusive for both the start date and the lock.
- First open day = `greatest(source date, ledger_start_on + 1, locked_through + 1)`, used only by goods received.

## 6. Permissions

| Procedure | Module × action | Default roles | Limits |
|---|---|---|---|
| `accounting.chart.list` | `accounting.view` ("see the ledger") | Owner, Admin, Finance | Organization-wide chart; `companies[]` only for companies in scope; project-limited members get an empty page (0060) |
| `accounting.chart.create`, `.rename`, `.archive`, `.restore` | `accounting.edit` ("change the chart of accounts") | Owner, Admin, Finance | Changes the whole group's chart: members limited to companies are refused (Q2): FORBIDDEN "The chart is shared by every company. Ask someone with access to all companies to change it." |
| `accounting.chart.switch` | `accounting.edit` | Owner, Admin, Finance | The company must be in the member's scope (else NOT_FOUND) |
| seam `post`, `assertOpen` | none (runs inside the source's own permission) | – | The source's company |

- `accounting` is added to `PERMISSION_MODULES`, `MODULE_LABELS` ("Accounting"), the Postgres enum and `DEFAULT_ROLES` (owner, admin, finance `full`; every other role `none`). `roleNeedsTwoStep` adds `accounting`. Project-limited members fail a shared `requireCompanyLevel` check on writes: FORBIDDEN "Accounting is kept per company, so it isn't available to people limited to projects."
- Refusal copy: "Only people with Accounting can see the ledger. Ask your organization owner."
- Role editor: the new row appears from `MODULE_LABELS`; no UI change.

## 7. UI

| Screen | SCREENS | Board | Route |
|---|---|---|---|
| Accounting sub-menu | row 167 (update) | none: `pattern` from Settings' section nav | `/finance/accounting` |
| Chart of accounts | row 174 (update) | none: `pattern`, list archetype grouped like Bank accounts | `/finance/accounting/chart?q=&class=&show=&sheet=add-account|rename&account=` |

**Accounting sub-menu.** Finance tabs gain **Accounting** last (Overview · Receipts · Bank accounts · Accounting) when `finance.ledger` is available, the member has Accounting view and isn't limited to projects. `/finance/accounting` renders `AccountingLayout`: on desktop a left section list (reusing `features/settings/settings-nav.tsx`'s markup and tokens), on phones the list itself (`settings-mobile-list.tsx` pattern) with each item a 44 px row. Items come from one registry (`accounting-nav.ts`), each with its feature key, so later slices add Journals, Trial balance, Books settings, Month locking and FX rates in one line. With one item, desktop opens straight on the chart. Follows `?entity=` like the rest of Finance.

**Chart of accounts.** `PageHeader` "Chart of accounts" with "One chart for every company · switched on per company" and **Add account** (Accounting edit, not company-limited).
- Grouped by class (Assets, Liabilities, Equity, Income, Costs) in `account-groups.tsx`'s card style; each group a table on desktop: Code · Name (with badges *Control*, *Revalues*, *Bank account*, and "Used for buyer money held" from `POSTING_ROLE_LABELS`) · Type · In this company (*On* / *Off*, only with a company chosen; with All companies, "On in 3 of 4"). Bank children indent under their parent. Row ⋯ (`account-menu.tsx` pattern): **Rename**, **Switch off for {company}** / **Switch on**, **Archive** / **Restore**; items that would be refused are left out with no dead menu entries (bank children show only "Managed in Bank accounts" as a link).
- `FilterChips` *Active · N*, *Archived · N*, *All*; `SearchField` (code or name); class filter in the URL.
- **Add account sheet** (react-hook-form + the shared schema): Code (suggests the next free code in the range typed: "6150 is free"), Name, Class and Type pre-filled from the first digit and kept editable; "It will be on in every company. Switch it off where it isn't used." Primary **Add account**; Enter submits; the code field keeps focus on a conflict with the message under it.
- **Rename** is the same sheet with Name only, with **Undo** in its toast (renames back). **Archive** and **Restore** run at once with a Sonner toast and **Undo** (undo over confirm: nothing is lost, it stays in past entries); as built, PR 5 (replaces the `ConfirmDialog` first planned here). Switching is immediate with a Sonner toast and **Undo** (switches back).
- First open: a one-time `Alert` "Your chart is ready. It starts from the Vento template for Nigerian developers. Rename or add accounts to match your books." (`setUpNow`).
- Phones (375 px): groups become stacked cards (code and name on one line, badges under, ⋯ as a 44 px button); the sheet is full screen with a sticky **Add account**.
- States: skeleton rows in the final layout; `LoadError` with **Try again**; filtered empty "No accounts match these filters" with **Clear filters**; archived empty "No archived accounts."
- Codes show here only (0059); Finance pages keep plain names.

**Reuse:** `PageHeader`, `FilterChips`, `SearchField`, `StatusBadge`, `ConfirmDialog`, `components/ui/sheet`, `field`, `dropdown-menu`, `features/finance/accounts/account-groups.tsx` (group cards), `features/settings/settings-nav.tsx` (sub-menu). ⌘K: "Go to Chart of accounts" in `finance-commands.tsx`. Tokens only; dark mode from the tokens.

**Budgets.** Chart route chunk ≤ 30 KB gzip, Accounting layout ≤ 8 KB (new `CHUNK_BUDGETS` rows); no new dependency. `chart.list` p95 ≤ 200 ms and ≤ 50 KB at 300 accounts × 10 companies. The ui-designer reviews both screens before PR 5 opens (no approved board: both are `pattern`, `needs-design`).

## 8. Files

**packages/shared**
- `src/ledger/enums.ts` (new): classes, subtypes with their class, dimensions, sources, events, allowed (source, event) pairs, posting roles, `POSTING_ROLE_LABELS`.
- `src/ledger/chart-template.ts` (+ `chart-template.test.ts`) (new): `CHART_TEMPLATE_VERSION = 1`, the spec's ~60 accounts, role map, required dimensions (1420 project; 2120 contact and project; 2200, 2210, 2220 subscription).
- `src/ledger/schema.ts`, `src/ledger/contract.ts`, `src/ledger/words.ts` (refusal and empty-state copy), `src/ledger/refs.ts` (`journalRef(n)` → "JE-0001"), `src/ledger/index.ts` (new).
- `src/contract.ts`, `src/index.ts`: register and export.
- `src/access/permissions.ts`, `default-roles.ts` (+test), `role-rules.ts` (+test): Accounting.
- `src/features/catalog.ts` (+test): `finance.ledger`; `requires: ['finance.ledger']` on close, vendor_bills, tax, intercompany, revenue_recognition, facilities; `finance.tax` → "Taxes".
- `src/audit/labels.ts`: `finance.chart.created`, `finance.account.created`, `.renamed`, `.archived`, `.restored`, `.switched_on`, `.switched_off`.

**apps/api**
- `src/db/schema/ledger.ts` (new), `src/db/schema/access.ts` (enum value), `src/db/schema/index.ts`.
- `drizzle/0088_accounting_module.sql`, `0089_ledger.sql`, `0090_ledger_guards.sql`, `0091_ledger_source_guards.sql` (+ meta).
- `src/lib/counters.ts`: `EntityCounterKind`, `nextEntityNumber`, `raiseEntityCounter`.
- `src/lib/errors.ts`: the new `GuardName`s.
- `src/modules/ledger/seam.ts`, `post.ts`, `books.ts` (read `FOR SHARE`, started, first open day, `assertOpen`), `roles.ts`, `lines.ts` (line type, mirror, rounding, NGN), `split.ts`, `chart-setup.ts`, `bank-children.ts` (new).
- `src/modules/ledger/sources/receipt.ts`, `refund-due.ts`, `refund-payment.ts`, `grn.ts`, `opening-position.ts` (new): load the row, build the lines (pure builders, unit-tested).
- `src/modules/ledger/chart-read.ts`, `chart.service.ts`, `access.ts` (`requireCompanyLevel`, organization-wide check), `accounting.router.ts` (new); `src/router.ts`: register.
- `src/modules/payments/ledger-seam.ts`: hand to the ledger seam with events; comment rewritten.
- `src/modules/payments/receipts.service.ts`, `refunds/refund-payments.service.ts`: `assertOpen` before writing; map `ledger_source_open` to the same CONFLICT.
- `src/modules/payments/receipt-reverse.approvals.ts`, `refunds/record-due.ts`: `assertOpen` (today / `ended_on`); inside `execute` a closed date becomes `StaleError` with the locked words.
- `src/modules/payments/opening-positions.ts`: post `imported` after the import's receipts; Undo posts `undone` before its deletes; the 0048 comment updated.
- `src/modules/payments/seam.ts`: nothing new (Sales doesn't call the ledger in this slice).
- `src/modules/projects/goods.service.ts`: `post(grn, received)` after the lines; `post(grn, reversed)` after the reversal.
- `src/test/module-boundaries.test.ts`: other modules import only `ledger/seam`; the ledger imports only `audit` from other modules.
- `src/test/factories.ts`: `startBooks`, `ledgerReady`; `src/test/isolation.test.ts`, `permissions-matrix.test.ts`: the chart procedures.
- `src/db/seed-ledger.ts` (+test) (new), `src/db/seed.ts`: the chart for the golden-thread organization, active in all four companies, no books started.
- `src/test/e2e-fixtures.ts`: an organization with the ledger available, two companies, one foreign bank account.

**apps/web**
- `src/routes/_app/_shell/finance/accounting.tsx`, `finance/accounting/index.tsx`, `finance/accounting/chart.tsx` (new).
- `src/features/finance/accounting/accounting-layout.tsx`, `accounting-nav.ts` (+test) (new).
- `src/features/finance/accounting/chart/chart-page.tsx`, `chart-groups.tsx`, `chart-cards.tsx`, `account-sheet.tsx`, `account-row-menu.tsx`, `chart-states.tsx`, `chart-queries.ts`, `chart-search.ts`, `chart-words.ts` (+test), `code-defaults.ts` (+test) (new).
- `src/features/finance/finance-layout.tsx`: Accounting tab (after #100's Overview tab).
- `src/features/shell/finance-commands.tsx`, `nav.ts`: ⌘K item; summary "Overview, receipts, bank accounts and accounting".
- `scripts/bundle-check.mjs`: two budgets.
- `e2e/finance/chart-of-accounts.spec.ts`, `e2e/finance/chart-of-accounts-click.spec.ts` (new).

**docs** (in PR 5): `design/SCREENS.md` rows 167 and 174; `DOMAIN.md`; `help/finance/chart-of-accounts.md` (new); `CHANGELOG.md`; `decisions/0066-…` status once Q1 is answered.

## 9. Tests

**Database guards** (`ledger/ledger.guards.test.ts`, raw SQL inside `withRollback`, every case must fail by the named guard):
- Unbalanced entry; one line; an entry with no lines; a line added to a committed entry; line count ≠ lines; both debit and credit; neither; negative amounts.
- UPDATE, DELETE, TRUNCATE on entries, lines and links.
- Line in another company than its entry; another organization's account, project, phase or bank account; a subscription or contact id from another organization or (subscription) company; a counterparty equal to the company.
- Account switched off or archived; a bank child in another company; a missing required dimension; NGN line with a rate; foreign line whose NGN ≠ round(|amount| × rate, 2).
- A reversal that doesn't mirror (account, amount, dimension, rate); reversing twice; reversing across companies.
- The same key twice (entries and links).
- An entry for a company with no books, books not started, dated on or before `locked_through`, dated on or before the start (and allowed: opening sources on the start date).
- Code, class or subtype change on a used account; any change to control, revalues, currency or bank link; deleting an account, activation, role or books row; archiving or switching off a role account; `books_settings` start date change after start; `locked_through` not a month-end.
- 0091 (PR 3): receipt, reversal, refund and refund payment dated in a locked month refused; dated on or before the start refused only once `opening_sent_at` is set; opening receipts and goods received never refused.

**Posting, through the real services** (`withRollback`, factories, `startBooks`):
- Golden figures: RCT-0031 → Dr Wema ··6789 ₦29,750,000.00 / Cr 2200 ₦25,500,000.00, 2210 ₦4,250,000.00 with SUB-0142, the buyer and the project, JE-0001 in Victoria Gardens; Chidi's £12,600 at ₦1,960 → £12,600 = ₦24,696,000.00 both sides, only in Parkview's ledger; credit beyond the balance to 2200; held cash posts the same.
- Reversal mirrors at the original rate dated its own Lagos day (the 23:30 UTC 31 Dec case → 1 Jan 2027); covered receipt (link `covered`) → `reversed_covered` fresh entry with no `reverses`; a receipt before the start with no link (books started later) → `reversed_covered`.
- Refund due SUB-0098: Dr 2200/2210 ₦28,000,000.00, Cr 2220 ₦23,800,000.00, 4100 ₦4,200,000.00; foreign plan with two receipts at different rates → one debit line per receipt, the difference to 7100 on the right side; 2200 and 2210 for the sale net to zero after the ending.
- Refund payment NGN and foreign (bank at the payment's NGN, 2220 at the refund's rate, 7100 difference).
- GRN-0003: Dr 1420 per phase / Cr 2120 ₦11,760,000.00 with vendor and project; mirror on reversal; all-rejected delivery → `empty` link and no entry; dated in a locked month → first open day with the memo; dated on or before the start → day after the start with its memo (Q4).
- Opening position after the start → Dr 3200 / Cr 2200 (2210 for charges) dated the start; Undo → mirror posted, then the rows deleted, and the import's Undo succeeds (Q1); opening positions before the books start → nothing.
- Rounding: a foreign split that rounds a kobo apart gets one 7900 line; a builder off by more throws and the receipt isn't recorded.
- **Atomicity:** a posting forced to fail (role unmapped by raw SQL) rolls back the receipt, the reversal's approval execute, the ending, the refund payment and the GRN.
- **Books not started:** every source call returns `not_started`; `counting-db.ts` shows no insert into any ledger table and one read of `books_settings`; receipts, refunds and GRNs behave exactly as before (existing suites unchanged).
- **Idempotency:** each source posted twice → one entry, no JE number used; replaying every key of a 200-source world twice in shuffled order → the same entries; two connections posting the same key at once → one entry, no error to either.
- **Numbering:** per company, gapless, in posting order; two companies each start at JE-0001; a rolled-back posting gives its number back; 20 concurrent postings in one company get 20 distinct consecutive numbers.
- **Lagos dates:** month-end and year-end boundaries for reversals and GRN reversals.

**Chart service and setup** (`chart.service.test.ts`, `chart-setup.test.ts`): first list copies template v1 once (two concurrent first opens → one chart, one audit event); a company added later is switched on at the next open; bank children for every account (archived ones too) under 1100 or 1150 with the right code, currency and `revalues`, on only in their company; add account (code taken, range mismatch, class–subtype), rename (stale version, bank child refused), archive and restore (role account, balance, bank child), switch (role account, balance, out-of-scope company); every change audited with before and after; the template test (unique codes, every role maps to an account, parents exist, classes match ranges, 55–70 accounts).

**Isolation and permissions:** `isolation.test.ts`: another organization's account id in `rename`, `archive`, `restore`, `switch` → NOT_FOUND; its `entityId` in `list` and `switch` → NOT_FOUND. `permissions-matrix.test.ts`: Owner, Admin, Finance allowed; Viewer, Sales, Facility FORBIDDEN with the Accounting copy; company-limited Finance member: `list` shows only their companies, `create`/`rename`/`archive` FORBIDDEN (Q2), `switch` in their company allowed; project-limited: empty `list`, writes FORBIDDEN; `finance.ledger` off → NOT_FOUND before the permission check. `procedure-guard.test.ts` covers the feature key and anonymous refusal. Migration test: system roles in existing organizations get Accounting full; custom roles and Viewer none; a role with Accounting create requires two-step. `module-boundaries.test.ts` as in §8.

**Performance** (the `ageing.perf.test.ts` harness):
- Recording a receipt with books started adds ≤ 20 ms p95 over books not started; a 20-line GRN posting ≤ 30 ms.
- Commit-time balance and mirror checks on a 500-line entry ≤ 150 ms (the opening balance journal of slice 3 is the biggest expected).
- With 1,000,000 journal lines in the organization, posting time doesn't move (index-only checks).
- `chart.list` ≤ 200 ms p95 and ≤ 50 KB at 300 accounts × 10 companies; `ensureLedgerReady` first run ≤ 500 ms, no-op run ≤ 5 ms.

**Web (Testing Library):** `accounting-nav.test.ts` (tab and items only with the flag, Accounting view and no project limit); `chart-words.test.ts`, `code-defaults.test.ts` (range → class and type, next free code); chart page states, chips, search, the sheet's validation and conflict focus, row menus showing only allowed items, the one-time alert.

**Playwright:** `chart-of-accounts.spec.ts`: Tunde opens Finance → Accounting and lands on the chart with the ready alert; groups, control badges, role labels, bank children under their parents; Add account "6150 Site insurance" pre-filled class and type, toast; a taken code shows its message; rename; switch off for Parkview with the switcher on Parkview, Undo; archive and restore; Viewer and a project-limited member see no Accounting tab and a typed URL shows the 403 page; 375 px (cards, full-screen sheet), dark mode screenshot, axe. `chart-of-accounts-click.spec.ts`: every tab, item, chip, search, filter, menu item, sheet button, Try again with the route failing once, and the ⌘K item.

## 10. PRs and build order

| PR | Branch | Builder | Contents |
|---|---|---|---|
| 1 | `feat/ledger-foundations` | finance (backend reviews the setup code) | Shared enums, template, Accounting module, catalog key, audit labels; migrations 0088–0090; `ledger.ts` schema; counters; `chart-setup.ts`, `bank-children.ts`; guards tests, template test, migration and default-role tests; seed chart |
| 2 | `feat/ledger-posting-payments` (on 1) | finance | `post.ts`, `books.ts`, `roles.ts`, `lines.ts`, `split.ts`, seam; builders for receipts (all three events), refund due, refund payment; payments' `ledger-seam.ts` handing over; posting, idempotency, numbering, atomicity, rounding and perf tests; boundary test |
| 3 | `feat/ledger-posting-site-and-openings` (on 2) | finance (backend for the GRN service) | GRN and opening-position builders and call sites; Undo posting (Q1); 0091 source triggers; `assertOpen` at the four payments call sites with the CONFLICT and StaleError mappings; their tests |
| 4 | `feat/ledger-chart-api` (on 1) | backend | Chart contract, read, service, router, `requireCompanyLevel`; isolation and permission matrix; chart perf |
| 5 | `feat/ledger-chart-web` (on 4 and #100) | frontend | Accounting tab and sub-menu, Chart of accounts, ⌘K, budgets, web tests, e2e, docs (§11) |

**Parallel:** after PR 1, PR 2 (finance) and PR 4 (backend) build at the same time in their own worktrees and test databases; PR 5 starts once PR 4's `packages/shared` part is pushed, against a stubbed client, and its e2e waits for PR 4. PR 3 follows PR 2. Each PR is reviewed by the reviewer (and the ui-designer for PR 5) with one fix pass by the same builder. Every PR stays under about 1,500 changed lines of non-test code; PR 1 is the largest because of the template and guards SQL.

**Lock rules (PR 1 review; recorded in 0090 above `journal_lines_valid`).** The line guard reads accounts and activations without a lock (no per-line `FOR SHARE` on accounts: 2200 is on every receipt), so the writers that could race a posting serialise instead:
- **PR 4:** archiving an account and switching it off for a company take `books_settings … FOR UPDATE` for every affected company before the change, which waits for postings in flight and holds later ones; mapping a posting role, archiving and switching off all take `ledger_charts … FOR UPDATE` first (as `bank-children.ts` does), so a role can't land on an account being archived.
- **PR 2 and PR 3:** the line guard takes `FOR KEY SHARE` on the sale and contact it checks, as a foreign key would. A register import's Undo (PR 3) re-checks for journal lines on its sales and contacts *after* taking its delete lock, and posts the mirror first (0066).
- **The full order (PR 3 fix pass, 24 Dec 2026): company posting lock (shared advisory) → project → buyer → sale or refund → `books_settings` → `ledger_charts`.** Every source that posts takes the company lock first (`holdBooks`, or `assertOpen`, which calls it). Project writers that post (goods received, the register import and its Undo, an ending) then lock the project `FOR UPDATE` themselves. Money paths that post lines naming a project they don't lock (recording a receipt, a reversal's execute, a refund payment) take the project `FOR KEY SHARE` in `holdBooks`, before the buyer and the sale. *Why:* a journal line's foreign key takes `KEY SHARE` on its project at insert, late in the transaction. A receipt holding its buyer (`KEY SHARE` on `buyer_profiles`) and its sale, and only then waiting for the project, deadlocked with an Undo that held the project `FOR UPDATE` and wanted the buyers `FOR UPDATE` (the tester's race, 40P01). The same receipt-versus-ending cycle was latent too. With the project taken first, a money path waits before it holds anything a project writer needs. Goods received against Undo, and an ending against Undo, both lock the project first, so they queue on it and can't cross.
- **One order everywhere: `books_settings`, then `ledger_charts`.** A posting holds its company's books row `FOR SHARE` (taken in `post`) before `ensureLedgerReady` may take `ledger_charts … FOR UPDATE` for a new bank account's child. PR 4's archive and switch-off take `books_settings … FOR UPDATE` for every affected company first, then `ledger_charts … FOR UPDATE`; role mapping takes `ledger_charts` only.
- **PR 4 as built (fix pass, 24 Dec 2026).** Archive takes `books_settings … FOR UPDATE` only for the companies where the account is on (`switched_off_at is null`; nothing can post where it's off), ordered by `entity_id`; switch-off takes that one company's row. Then `ledger_charts … FOR UPDATE`, then the account and the activation `FOR NO KEY UPDATE` (an activation insert holds `KEY SHARE` on its account, so `FOR UPDATE` would wait on a setup that is itself waiting on the chart row). If the account was switched on in another company between the books lock and the account lock, archive refuses as `stale` rather than take a books row after the chart row; the retry holds it. Restore and switch-on take no books rows.

**Paid to date once the start month is locked (PR 3 review #1; decided by the owner, 24 Dec 2026).** Opening positions stay dated on the books' start (0090 unchanged). Once the start month is locked, a register import with paid to date is refused whole: "Paid to date goes into the books on their start, {date}, and that month is locked. Ask Finance to reopen it to import." Its Undo is refused the same way: "Paid to date came into the books on their start, {date}, and that month is locked. Ask Finance to reopen it to undo this import." Finance reopens the start month to import (slice 6's reopen).

**Bulk openings (PR 3 review #2).** A register import's openings and their Undo post in one batch (`ledger/post-openings.ts`): one facts query, one split read, one link check, one counter bump of N, and chunked inserts. The batch uses the same pure builders as `post`. Measured with 2,000 sales and the books started: import 17.0 s and Undo 7.4 s, against 17.0 s and 6.1 s with the books not started. One key at a time it was 35.2 s and 18.8 s.

**PR 4 notes (from PR 2 review).** Refuse archiving a bank account's own ledger account (a bank child) while its collection account exists; posting already refuses an archived child with CONFLICT `ledger_account_archived` rather than the raw guard error.

**PR 3 inputs (from PR 2 review).**
- **Catch-up against `lockForMoney`:** live sources take the shared company lock *before* `lockForMoney` (PR 3's `assertOpen` call at each source, which runs before the source locks its sale, takes `pg_advisory_xact_lock_shared` on `companyLockKey`). The order is then company lock → sale locks everywhere, and the catch-up, holding the company lock exclusively, may read or lock sales without deadlocking a live receipt. `post` re-taking the shared lock later in the same transaction is a no-op.
- The catch-up posts `recorded` for every receipt with no key, including receipts reversed later (their reversal then mirrors it), unless the opening balances cover them (`covered`).
- `0091` adds a partial unique index on `(organization_id, source_type, source_id)` where `event in ('reversed', 'reversed_covered')`, on both `journal_entries` and `posting_links`, so a record can't carry both reversal events.
- Approval executes (receipt reversal, the ending's refund due) map the books-closed CONFLICT (`isBooksClosed`) to `StaleError` with the same words.


## 11. Docs at ship (PR 5, except where noted)

- **SCREENS:** row 167 `built (slice 2: Accounting tab and section list; Chart of accounts only)` `pattern, needs-design`; row 174 `built (slice 2)` with groups, badges, roles, per-company switch, add, rename, archive, states, `pattern, needs-design`.
- **CHANGES:** none (no board). The Finance board's journals panel still waits for slice 4.
- **DOMAIN.md:** drop "(Proposed…)" from *Chart of accounts* and *Posting role*; add **Account class and type**, **Switched off (account, per company)**, **Bank ledger account** (each company bank account's own account under 1100 or 1150, named by bank and last 4, managed from Bank accounts), **Books started** (a company's books have started once its opening balances are approved; before that nothing posts), **Posting key** (source, record and event; each posts once; outcome posted, covered by opening balances, or nothing to post). *Permission*: Accounting built. *Opening position*: Undo after the start posts the mirror (if Q1 as recommended).
- **Help:** `docs/help/finance/chart-of-accounts.md`: what the chart is, codes and classes, control accounts and roles, adding, renaming, switching off per company, archiving, why some accounts can't be changed.
- **CHANGELOG:** "Accounting (early access): a chart of accounts for the group, from a template for Nigerian developers, switched on per company."
- **Decision 0066** (PR 3 if Q1 as recommended): status `accepted`, row in `decisions/README.md` updated.
- **RUNBOOK:** nothing new (no command in this slice). PR 1 notes the source-trigger deploy (0091) as off-peak in its description.
- **Journeys:** none. J-FIN-01, J-FIN-05 and J-FIN-10 change with slice 3, when posting becomes visible.

## 12. Risks

- **A bug in a builder can't be patched in place** (0056). Builders are pure functions with golden-figure tests per source; nothing posts in production until slice 3, so the pilot's first entries come after two slices of tests. Fixes go forward as reversals through the source or manual journals.
- **Receipts now take a per-company counter lock.** Every posting in a company waits on its `entity_record_counters` row until commit (0065). The perf test bounds it; receipt transactions are short. The catch-up (slice 3) must keep batches small and must never lock source rows while holding the exclusive advisory lock, or live receipts (which lock subscriptions first) could deadlock with it.
- **Triggers on hot tables** (0091 on receipts and refunds). One primary-key read `FOR SHARE` per insert; measured in the receipts perf test. A company with no books row passes at once.
- **Undo after the books start** (Q1). With 0066 the subscription and contact on a line aren't foreign keys; the insert guard keeps them in the organization and company, and only Undo ever deletes those rows, after posting the mirror. A report joining lines to sales must left-join and label "Removed by import undo".
- **Opening positions imported before the start and undone after it** are inside the opening 2200 with no entry to mirror. Slice 3 must either refuse that Undo once the opening balances are sent, or post a fresh `undone_covered` entry. Flagged for the slice 3 plan.
- **Kobo residue on 2220** after foreign part payments until slice 7 revalues. Control checks compare currency amounts; the residue is at most a kobo per payment.
- **Template content.** The ~60 accounts follow the finance advice note; names are editable per organization, codes are permanent once used. The owner's accountant should read the template before the first pilot's books start (slice 3), not before this ships.
- **Stacked web PR.** PR 5 edits `finance-layout.tsx`, which #100 also changes; it waits for #100 to merge.

### Accountant to confirm (before slice 3 starts any company's books)
Both points are local to `apps/api/src/modules/ledger/sources/refund-due.ts`, so a change is one builder and its tests.
- **Refunds payable (2220) on a foreign sale** is measured at the sale's fixed rate (0051). Under IAS 21 a refund liability is a monetary item, normally recognised at the spot rate on the day it arises (`ended_on`), with the difference against the carried 2200 going to FX then; as built, that difference shows at payment (7100) or at month-end revaluation (slice 7).
- **Deductions kept (4100)** are credited at the sale's fixed rate, while the 2200 they come out of was credited at each receipt's historic rate (IFRIC 22: advance consideration stays at the rate of the day it was received). The accountant should confirm whether income kept should instead be measured at those historic receipt rates (no FX on the kept part), with only the refunded part exposed to FX.

## 13. Questions for the owner

**Decided 24 Dec 2026:** the owner accepted all four recommendations below.

1. **Can a sales register import still be undone after a company's books have started?** Undo deletes the imported sales and buyers, but by then their money has posted to the ledger, which can't be deleted. **Recommend:** yes, keep Undo (within its 7 days, as now): it posts the reverse entry first, and journal lines name the sale and buyer without a database link to them so the delete can go ahead (decision 0066). *Why:* a late import with mistakes would otherwise have to be ended sale by sale, which creates refunds that never happened. The alternative is to refuse Undo once the import has posted.
2. **Who can change the group's chart?** The chart is shared by every company. **Recommend:** adding, renaming and archiving accounts needs Accounting edit and access to all companies; switching an account on or off needs Accounting edit in that company only. *Why:* an outside accountant given one SPV shouldn't rename accounts in the holding company's books.
3. **What happens if Accounting is switched off for an organization whose books have started (a plan change)?** **Recommend:** posting carries on for every company whose books have started; only the Accounting screens go. Turning it back on shows complete books. *Why:* skipping postings would leave holes that can only be filled by hand, and the books would no longer agree with receipts.
4. **A delivery dated on or before the books' start that reaches Vento Real Estate after the opening balances were sent** (saved offline on site). 0057 says such dates are refused once the openings are sent; 0063 says goods received are never refused. **Recommend:** goods received are never refused. The worked-out *Goods received not billed* line counts deliveries that reached Vento Real Estate before the openings were sent; a later one posts on the day after the start, with "Received 28 Nov · posted 1 Dec because the books start on 1 Dec". *Why:* site staff are never blocked, and the opening approval doesn't expire every time a delivery syncs.
